import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { linkSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { boundary } from '../scripts/lib/workbench-source.mjs';
import { createWorkbench } from '../scripts/lib/workbench.mjs';
import { sandbox, SCRIPTS } from './helpers/fixtures.mjs';

const build = JSON.parse(readFileSync(new URL('../config/workbench/build.json', import.meta.url)));
const base = build.bases.find(entry => entry.version === '3.4.0');
function write(root, name, data) {
  const file = join(root, name);
  mkdirSync(dirname(file), {recursive:true});
  writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
}
function installed(root, version) {
  mkdirSync(join(root, '.ia/src'), {recursive:true});
  write(root, '.ia/distributions.lock.json', {packages:[base]});
  if (version) write(root, 'package.json', {devDependencies:{'@inventarch/cli':version}});
}
function source(root, version = build.door) {
  write(root, 'package.json', {name:'@inventarch/workspace', private:true});
  write(root, '.ia/src/workspace.ia', '#! ia 1.0\n\n@workspace language-workspace\n');
  write(root, '.ia/src/floor/kernel.schema.ia', '#! ia 1.0\n\n@schema kernel-kind\n');
  write(root, 'releases/current.json', {format:'ia.npm-cohort.v1', version});
  for (const app of ['cli', 'mcp-door']) {
    write(root, 'apps/'+app+'/package.json', {name:'@inventarch/'+app, version});
  }
}

test('the nearest language source checkout needs a coherent release and no installed lock', t => {
  const parent = sandbox(t);
  installed(parent, build.door);
  const root = join(parent, 'source');
  source(root);
  const cwd = join(root, 'apps/cli');
  const select = () => boundary(cwd, parent);
  for (const version of ['3.11.1', '3.12.0', '3.12.1', '3.13.0', '3.13.1']) {
    source(root, version);
    assert.deepEqual(select(), {root, kind:'source', version});
  }
  source(root, '3.11.0');
  assert.throws(select, /from 3\.11\.1/);
  source(root);
  write(root, 'apps/mcp-door/package.json', {name:'@inventarch/mcp-door', version:'3.12.1'});
  assert.throws(select);
  source(root);
  write(root, 'releases/current.json', {format:'ia.npm-cohort.v1', version:'3.12.1'});
  assert.throws(select);
  source(root);
  write(root, '.ia/src/workspace.ia', '#! ia 1.0\n@workspace other\n');
  assert.throws(select);
  source(root);
  write(root, '.ia/src/floor/kernel.schema.ia', '');
  assert.throws(select);
  source(root);
  write(root, '.ia/distributions.lock.json', {packages:[{...base,manifest:'wrong'}]});
  assert.throws(select);
});

test('source cards require the native language owner at the selected version', async t => {
  const root = sandbox(t);
  source(root);
  let identity = 'workspace-system/definition/workspace/language-workspace';
  const reader = createWorkbench(root, () => true, async (selection, tool) => {
    assert.deepEqual(selection, {root, kind:'source', version:build.door});
    if (tool === 'ia_scope') return {token:'scope', revision:'revision'};
    return {revision:'revision', records:[{identity, name:'language-workspace', discriminator:'workspace', sections:[], source:{path:'.ia/src/workspace.ia'}}]};
  });
  const open = async () => (await reader.call('ia_open_explorer')).structuredContent;
  assert.equal((await open()).mode, 'local');
  identity = 'workspace-system/definition/workspace/other';
  assert.equal((await open()).mode, 'repair');
});

test('installed projects must agree on one exact version and one verified language archive', t => {
  const root = sandbox(t);
  installed(root);
  const select = () => boundary(root, root);
  assert.deepEqual(select(), {root,kind:'installed',version:build.door});
  for (const pin of ['^3.13.1', 'latest', 'file:./bin', '3.13.1-beta', '4.0.0', '3.0.0', '3.11.0', '', null, 3]) {
    write(root, 'package.json', {dependencies:{'@inventarch/cli':pin}});
    assert.throws(select);
  }
  write(root, 'package.json', {dependencies:{'@inventarch/cli':'3.13.1'}, devDependencies:{'@inventarch/mcp-door':'3.13.2'}});
  assert.throws(select);
  for (const version of ['3.11.1', '3.12.0', '3.12.1', '3.13.0', '3.13.1']) {
    installed(root, version);
    assert.deepEqual(select(), {root,kind:'installed',version});
  }
  write(root, '.ia/distributions.lock.json', {packages:[base, base]});
  assert.throws(select);
  installed(root, '3.13.1');
  linkSync(join(root, 'package.json'), join(root, 'duplicate'));
  assert.throws(select);
});

test('changing a pin invalidates the card even when record identities and revision are stable', async t => {
  const root = sandbox(t);
  installed(root, '3.13.1');
  const reader = createWorkbench(root, () => true, async (selection, tool) => {
    assert.equal(selection.root, root);
    if (tool === 'ia_scope') return {token:'scope',revision:'same'};
    return {revision:'same', records:[{identity:'owner', name:'owner', discriminator:'workspace', sections:[], source:{path:'.ia/src/workspace.ia'}}]};
  });
  const open = async () => (await reader.call('ia_open_explorer')).structuredContent.activeWorkspace;
  const first = await open();
  assert.equal(first.admitted, true);
  installed(root, '3.13.2');
  await assert.rejects(reader.call('ia_explorer_work', {workspaceId:first.workspaceId, pinnedRevision:first.revision}), /Stale/);
  assert.notEqual((await open()).workspaceId, first.workspaceId);
});

test('the adapter runs the selected published door for the card and native tools and verifies its handshake', t => {
  const home = sandbox(t);
  const root = sandbox(t);
  installed(root, '3.13.1');
  const stand = join(home, 'stand.cjs');
  write(home, 'stand.cjs', `
    const [, , flag, spec, arg, root] = process.argv;
    const version = spec.split('@').at(-1);
    require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      const {id, method, params} = JSON.parse(line);
      if (!id) return;
      const scope = {token:'scope', revision:'same', flag, spec, arg, root};
      const records = [{identity:'owner', name:'owner', discriminator:'workspace', sections:[], source:{path:'.ia/src/workspace.ia'}}];
      const result = method === 'initialize'
        ? {serverInfo:{name:'ia-mcp-door',version:process.env.TEST_VERSION || version}}
        : {structuredContent:{ok:true,result:params.name === 'ia_scope' ? scope : {revision:'same',records}}};
      console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
    });
  `);
  const run = version => {
    const calls = [
      {id:1, method:'initialize', params:{protocolVersion:'2025-11-25',clientInfo:{}}},
      {method:'notifications/initialized'},
      {id:2, method:'tools/call', params:{name:'ia_open_explorer'}},
      {id:3, method:'tools/call', params:{name:'ia_scope'}},
      {id:4, method:'tools/list'}
    ];
    const proc = spawnSync(process.execPath, [join(SCRIPTS, 'door.mjs')], {
      cwd:root, encoding:'utf8', timeout:15000, windowsHide:true,
      env:{...process.env, CLAUDE_PROJECT_DIR:root, IA_CORE_NPX_CLI:stand, IA_WORKBENCH_DISABLED:'0', TEST_VERSION:version},
      input:calls.map(c=>JSON.stringify({jsonrpc:'2.0',...c})).join('\n')+'\n'
    });
    assert.equal(proc.status, 0, proc.stderr);
    return proc.stdout.trim().split('\n').map(line => JSON.parse(line).result);
  };
  for (const version of ['3.11.1', '3.12.0', '3.12.1', '3.13.0', '3.13.1']) {
    installed(root, version);
    const [,card,native,catalogue] = run('');
    assert.equal(catalogue.tools.find(t=>t.name==='ia_session').annotations.destructiveHint, true);
    assert.equal(card.structuredContent.mode, 'local');
    assert.deepEqual(native.structuredContent.result, {token:'scope',revision:'same',flag:'-y',spec:'@inventarch/mcp-door@'+version,arg:'--root',root});
  }
  write(root, 'package.json', {});
  const [,defaultCard,defaultNative] = run('');
  assert.equal(defaultCard.structuredContent.mode, 'local');
  assert.equal(defaultNative.structuredContent.result.spec, '@inventarch/mcp-door@3.13.1');
  const [,repair,denied] = run('3.13.0');
  assert.equal(repair.structuredContent.mode, 'repair');
  assert.match(repair.structuredContent.message, /@inventarch\/mcp-door@3\.13\.1/);
  assert.equal(denied.isError, true);
});
