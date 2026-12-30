#!/usr/bin/env node
// Browser-approved tenant binding for a selected project. Only the nonsecret receipt persists.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
	existsSync,
	linkSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { iaHome } from './lib/home.mjs';
import { kitInstallation } from './lib/kit.mjs';
import { chosenServer, SERVERS } from './lib/server.mjs';
import { findWorkspace } from './lib/workspace.mjs';

const scripts = dirname(fileURLToPath(import.meta.url));
const kits = [
	'inventarch/ia-method-kit',
	'inventarch/ia-kb-kit',
	'inventarch/ia-authoring-kit',
];
const orgId = /^org_[A-Za-z0-9_-]{1,124}$/;
const hash = (value, encoding) =>
	createHash('sha256').update(value).digest(encoding);

function invoke(script, args, cwd, preview = false) {
	const result = spawnSync(process.execPath, [join(scripts, script), ...args], {
		cwd,
		stdio: preview ? ['ignore', 'pipe', 'inherit'] : 'inherit',
		encoding: 'utf8',
		windowsHide: true,
	});
	if (result.error || result.status !== 0)
		throw new Error(
			script + ' did not finish. Run workspace setup again to resume.',
		);
	if (preview) return JSON.parse(result.stdout);
}

function receiptFile(directory, root, origin) {
	return join(directory, hash(JSON.stringify([root, origin]), 'hex') + '.json');
}

// Exclusive publication means two processes cannot silently choose different organizations for one checkout.
function retain(path, value) {
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	const tmp = path + '.' + randomUUID();
	writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', {
		mode: 0o600,
		flag: 'wx',
	});
	try {
		try {
			linkSync(tmp, path);
		} catch (error) {
			if (error.code !== 'EEXIST') throw error;
		}
	} finally {
		unlinkSync(tmp);
	}
	return JSON.parse(readFileSync(path, 'utf8'));
}

async function post(origin, path, fields, fetcher) {
	const result = await fetcher(origin + path, {
		method: 'POST',
		redirect: 'error',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(fields),
		signal: AbortSignal.timeout(12000),
	});
	if (!result.ok)
		throw new Error(
			'InventArch workspace setup returned HTTP ' + result.status + '.',
		);
	return result;
}

export async function pairWorkspace({
	origin,
	organization,
	platform,
	fetcher = fetch,
	announce,
	wait = delay,
}) {
	const verifier = randomBytes(32).toString('base64url');
	const input = {
		platform,
		challenge: hash(verifier, 'base64url'),
		...(organization ? { organization } : {}),
	};
	const started = await (
		await post(origin, '/v1/onboarding/requests', input, fetcher)
	).json();
	const url = new URL(started.verificationUrl);
	if (
		url.origin !== origin ||
		url.pathname !== '/onboarding' ||
		url.username ||
		url.password ||
		url.searchParams.get('request') !== started.ticket ||
		typeof started.ticket !== 'string' ||
		!/^[0-9A-F]{8}$/.test(started.userCode) ||
		!Number.isSafeInteger(started.expiresAt)
	)
		throw new Error('Invalid setup response.');
	announce(
		'Open ' +
			url.href +
			'\nMatch code ' +
			started.userCode +
			' and choose your organization in your browser.',
	);
	const end = Math.min(started.expiresAt, Date.now() + 600000);
	while (Date.now() < end) {
		const response = await post(
			origin,
			'/v1/onboarding/result',
			{ ticket: started.ticket, verifier },
			fetcher,
		);
		if (response.status === 200) {
			const receipt = await response.json();
			if (
				!orgId.test(receipt.organization) ||
				(organization && receipt.organization !== organization) ||
				(receipt.workspace !== null &&
					(typeof receipt.workspace !== 'string' ||
						!/^[A-Za-z0-9._:-]{1,160}$/.test(receipt.workspace))) ||
				receipt.platform !== platform
			)
				throw new Error(
					'The server returned a different workspace registration.',
				);
			return {
				organization: receipt.organization,
				workspace: receipt.workspace,
			};
		}
		if (response.status !== 202)
			throw new Error('Unexpected registration status.');
		const seconds = Number(response.headers.get('Retry-After')) || 3;
		await wait(Math.min(10, Math.max(2, seconds)) * 1000);
	}
	throw new Error('Workspace approval expired. Start the command again.');
}

export async function setup(
	values,
	{
		directory = join(iaHome(), 'workspace-connections'),
		pair = pairWorkspace,
		run = invoke,
		announce = console.log,
		env = process.env,
	} = {},
) {
	if (
		typeof values.root !== 'string' ||
		(!values.status && !['codex', 'claude'].includes(values.host))
	)
		throw new Error('Specify --root <project> and --host codex or claude.');
	if (
		values.environment !== undefined &&
		!Object.hasOwn(SERVERS, values.environment)
	)
		throw new Error('Choose --environment production, staging or local.');
	if (values.title !== undefined)
		throw new Error(
			'Setup joins an organization you already belong to. InventArch starts new ones: ask for yours, then run setup again without --title.',
		);
	if (values.organization && !orgId.test(values.organization))
		throw new Error('Use the --organization ID that starts with org_.');
	const root = realpathSync.native(resolve(values.root));
	if (!statSync(root).isDirectory())
		throw new Error('Select a project directory.');
	const containing = findWorkspace(root);
	if (containing && containing !== root)
		throw new Error('Run setup at the existing IA workspace root.');
	// --environment wins for one run; otherwise setup uses the server picked in the plugin's Server option.
	const origin = values.environment
			? SERVERS[values.environment]
			: chosenServer({ env }),
		file = receiptFile(directory, root, origin);
	const cached = existsSync(file)
		? JSON.parse(readFileSync(file, 'utf8'))
		: null;
	if (values.status) {
		const selection =
			cached &&
			cached.origin === origin &&
			cached.root === root &&
			orgId.test(cached.organization)
				? {
						origin,
						organization: cached.organization,
						workspace: cached.workspace,
					}
				: null;
		announce(JSON.stringify(selection));
		return selection;
	}
	if (
		cached &&
		(cached.origin !== origin ||
			cached.root !== root ||
			!orgId.test(cached.organization) ||
			(values.organization && cached.organization !== values.organization))
	)
		throw new Error(
			'This project already has a different local organization selection.',
		);
	let receipt = cached;
	if (!receipt) {
		const selected = await pair({
			origin,
			organization: values.organization,
			platform: ['linux', 'darwin', 'win32'].includes(process.platform)
				? process.platform
				: 'other',
			announce,
		});
		receipt = retain(file, {
			version: 1,
			root,
			origin,
			organization: selected.organization,
			workspace: selected.workspace,
		});
		if (
			receipt.organization !== selected.organization ||
			receipt.workspace !== selected.workspace
		)
			throw new Error(
				'Another setup selected a different connection for this project.',
			);
	}
	if (!containing)
		run(
			'ia.mjs',
			['init', root, '--apply', '--yes', '--host', values.host],
			root,
		);
	for (const kit of kits) {
		if (!kitInstallation(root, kit)) {
			// Install the exact release carried by this plugin, even between a marketplace and npm release.
			const plan = run('kit.mjs', ['add', kit, root], root, true);
			if (
				plan.upgraded.length ||
				(containing &&
					plan.requests.some((request) =>
						request.startsWith('inventarch/language@'),
					))
			)
				throw new Error(
					'This kit requires a change to the current workspace language or another kit. Review the kit installation plan.',
				);
			run('kit.mjs', ['add', kit, root, '--apply'], root);
		}
		run('kit.mjs', ['bind', kit, root, '--apply'], root);
	}
	run('ia.mjs', ['doctor', '--json', '--host', values.host], root);
	announce('Local workspace set up for ' + receipt.organization + '.');
	return { organization: receipt.organization, workspace: receipt.workspace };
}

if (
	process.argv[1] &&
	pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
	try {
		const { values } = parseArgs({
			options: {
				root: { type: 'string' },
				host: { type: 'string' },
				status: { type: 'boolean' },
				environment: { type: 'string' },
				organization: { type: 'string' },
				title: { type: 'string' },
			},
		});
		await setup(values);
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
