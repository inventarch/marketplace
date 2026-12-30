import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
	mkdtempSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pairWorkspace, setup } from '../scripts/workspace-setup.mjs';

test('the browser gets a confirmation code and only the local process sends the matching verifier', async () => {
	const origin = 'https://api.example.invalid';
	let challenge,
		secret,
		polls = 0,
		notice = '';
	const selected = await pairWorkspace({
		origin,
		platform: 'linux',
		organization: 'org_example',
		announce: (message) => {
			notice = message;
		},
		wait: async () => {},
		fetcher: async (url, options) => {
			assert.equal(options.redirect, 'error');
			const body = JSON.parse(options.body);
			if (url.endsWith('/requests')) {
				challenge = body.challenge;
				assert.equal(body.organization, 'org_example');
				return Response.json({
					ticket: 'test-request',
					verificationUrl: origin + '/onboarding?request=test-request',
					userCode: 'ABCD1234',
					expiresAt: Date.now() + 60000,
				});
			}
			assert.equal(url, origin + '/v1/onboarding/result');
			secret = body.verifier;
			assert.equal(
				createHash('sha256').update(secret).digest('base64url'),
				challenge,
			);
			return ++polls === 1
				? Response.json({ status: 'awaiting-confirmation' }, { status: 202 })
				: Response.json({
						organization: 'org_example',
						workspace: null,
						platform: 'linux',
					});
		},
	});
	assert.equal(polls, 2);
	assert.match(notice, /ABCD1234/);
	assert.match(notice, /Server: https:\/\/api\.example\.invalid/);
	assert.equal(notice.includes(secret), false);
	assert.deepEqual(selected, { organization: 'org_example', workspace: null });
});

test('a server in trouble is asked again until the request expires, and every failure names it', async () => {
	const origin = 'https://api.example.invalid';
	const started = (more = {}) =>
		Response.json(
			{
				ticket: 'test-request',
				verificationUrl: origin + '/onboarding?request=test-request',
				userCode: 'ABCD1234',
				expiresAt: Date.now() + 60000,
				...more,
			},
			{ headers: { Date: new Date().toUTCString() } },
		);
	const refused = () => {
		throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
	};
	const done = () =>
		Response.json({ organization: 'org_example', workspace: null, platform: 'linux' });
	const pair = async (...answers) => {
		let clock = 0;
		const said = [];
		const result = await pairWorkspace({
			origin,
			platform: 'linux',
			announce: (message) => said.push(message),
			now: () => clock,
			wait: async (time) => {
				clock += time;
			},
			fetcher: async () => (answers.length > 1 ? answers.shift() : answers[0])(),
		}).then(
			({ organization }) => organization,
			(error) => error.message,
		);
		return { result, said, clock };
	};
	const status = (code) => () => new Response('Busy', { status: code });

	const recovered = await pair(started, status(503), status(429), refused, done);
	assert.equal(recovered.result, 'org_example');
	assert.equal(recovered.said.length, 2, 'the trouble is said once');
	assert.match(recovered.said[1], /api\.example\.invalid answered HTTP 503\. Trying again/);

	const over = await pair(started, status(503));
	assert.match(over.result, /expired.*api\.example\.invalid answered HTTP 503/);
	assert.ok(over.clock >= 59000 && over.clock < 70000, String(over.clock));
	assert.match((await pair(started, status(400), done)).result, /invalid answered HTTP 400/);

	assert.match((await pair(refused)).result, /invalid could not be reached \(ECONNREFUSED\)/);
	assert.match((await pair(() => new Response('<html>'))).result, /invalid did not answer as an InventArch server/);
	for (const wrong of [() => Response.json({}), () => Response.json(null)])
		assert.match((await pair(wrong)).result, /invalid sent an invalid setup response/);

	// A computer whose clock is an hour ahead of the server's, or a server that does not tell the time.
	const past = Date.now() - 3600000;
	const behind = started({ expiresAt: past + 600000 });
	behind.headers.set('Date', new Date(past).toUTCString());
	assert.equal((await pair(() => behind, done)).result, 'org_example');
	const silent = started({ expiresAt: past });
	silent.headers.delete('Date');
	assert.equal((await pair(() => silent, done)).result, 'org_example');
});

test('a failed local kit install resumes the approved account and preserves an existing workspace', async () => {
	const temp = mkdtempSync(join(tmpdir(), 'ia-workspace-setup-')),
		directory = join(temp, 'connections'),
		root = join(temp, 'project');
	mkdirSync(root);
	const commands = [];
	let attempts = 0,
		failed = false;
	const ops = {
		directory,
		env: {},
		announce: () => {},
		pair: async () => {
			attempts++;
			return { organization: 'org_fixture', workspace: 'workspace-private' };
		},
		run(script, args, _cwd, preview) {
			commands.push([script, ...args]);
			if (preview) return { upgraded: [], requests: [] };
			if (args[0] === 'init')
				mkdirSync(join(root, '.ia', 'src'), { recursive: true });
			if (args[1] === 'inventarch/ia-kb-kit' && !failed) {
				failed = true;
				throw new Error('interrupted install');
			}
		},
	};
	try {
		const values = { root, host: 'codex' };
		await assert.rejects(setup(values, ops), /interrupted install/);
		assert.deepEqual(await setup(values, ops), {
			organization: 'org_fixture',
			workspace: 'workspace-private',
		});
		assert.equal(commands.filter((c) => c[1] === 'init').length, 1);
		assert.equal(commands.at(-1)[1], 'doctor');
		assert.equal(attempts, 1);
		const saved = JSON.parse(
			readFileSync(join(directory, readdirSync(directory)[0]), 'utf8'),
		);
		assert.equal(saved.organization, 'org_fixture');
		assert.deepEqual(await setup({ root, status: true }, ops), {
			origin: 'https://api.staging.inventarch.com',
			organization: 'org_fixture',
			workspace: 'workspace-private',
		});
		assert.deepEqual(
			Object.keys(saved).sort(),
			[
				'version',
				'root',
				'origin',
				'organization',
				'workspace',
			].sort(),
		);
		await assert.rejects(
			setup({ root, host: 'codex', organization: 'org_different' }, ops),
			/different/,
		);
		assert.equal(attempts, 1);
	} finally {
		rmSync(temp, { recursive: true, force: true });
	}
});

test('staging environment uses the canonical api.staging.inventarch.com origin', async () => {
	const temp = mkdtempSync(join(tmpdir(), 'ia-workspace-setup-staging-')),
		directory = join(temp, 'connections'),
		root = join(temp, 'project');
	mkdirSync(root);
	const seenOrigins = [];
	const ops = {
		directory,
		env: {},
		announce: () => {},
		pair: async ({ origin }) => {
			seenOrigins.push(origin);
			return { organization: 'org_staging-fixture', workspace: null };
		},
		run(_script, args) {
			if (args[0] === 'init')
				mkdirSync(join(root, '.ia', 'src'), { recursive: true });
			return { upgraded: [], requests: [] };
		},
	};
	try {
		const res = await setup(
			{ root, host: 'codex', environment: 'staging', organization: 'org_staging-fixture' },
			ops,
		);
		assert.deepEqual(seenOrigins, ['https://api.staging.inventarch.com']);
		assert.deepEqual(res, {
			organization: 'org_staging-fixture',
			workspace: null,
		});
		assert.deepEqual(
			await setup({ root, environment: 'staging', status: true }, ops),
			{
				origin: 'https://api.staging.inventarch.com',
				organization: 'org_staging-fixture',
				workspace: null,
			},
		);
	} finally {
		rmSync(temp, { recursive: true, force: true });
	}
});

test('setup follows the Server option, --environment wins for one run, and it starts no organization', async () => {
	const temp = mkdtempSync(join(tmpdir(), 'ia-workspace-setup-server-')),
		root = join(temp, 'project');
	mkdirSync(join(root, '.ia', 'src'), { recursive: true });
	const seen = [];
	const go = (values, option) =>
		setup(
			{ root, host: 'claude', ...values },
			{
				directory: join(temp, 'connections'),
				env: option ? { CLAUDE_PLUGIN_OPTION_SERVER: option } : {},
				announce: () => {},
				pair: async ({ origin }) => {
					seen.push(origin);
					return { organization: 'org_fixture', workspace: null };
				},
				run: () => ({ upgraded: [], requests: [] }),
			},
		);
	try {
		await go({}, 'https://api.staging.inventarch.com');
		await go({ environment: 'local' }, 'https://api.staging.inventarch.com');
		await go({}, 'https://api.inventarch.com');
		assert.deepEqual(seen, [
			'https://api.staging.inventarch.com',
			'https://api.localhost',
			'https://api.inventarch.com',
		]);
		await assert.rejects(go({ environment: 'toString' }), /production, staging or local/);
		await assert.rejects(go({ title: 'New' }), /InventArch starts new ones/);
		await assert.rejects(go({ organization: 'org-old' }), /starts with org_/);
		assert.equal(seen.length, 3);
	} finally {
		rmSync(temp, { recursive: true, force: true });
	}
});
