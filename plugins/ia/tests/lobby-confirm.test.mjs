import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {confirmRegistry} from '../scripts/lobby-repair.mjs';
import {lobbyFixture} from './helpers/lobby.mjs';
import {SCRIPTS} from './helpers/fixtures.mjs';

test('an unchanged pin is not confirmation when the guard rejects the selected folder',async t=>{
  const {home}=lobbyFixture(t),file=join(home,'ia-guard','lobby.json');
  const before=readFileSync(file,'utf8'),{preferences}=JSON.parse(before);
  writeFileSync(preferences,JSON.stringify({personal_lobby_folder:home}));
  await assert.rejects(confirmRegistry(home,()=>assert.fail('nothing to ask')),/guard.*registry/i);
  assert.equal(readFileSync(file,'utf8'),before);
});

test('only a typed answer pins an edited private registry again',async t=>{
  const {home,ask}=lobbyFixture(t),file=join(home,'ia-guard','lobby.json');
  const pin=()=>readFileSync(file,'utf8'),before=pin(),{folder}=JSON.parse(before);
  const code=async()=>(await ask('exec_command',{command:'dir'})).code;
  const own=await code();
  assert.equal((await confirmRegistry(home,()=>assert.fail('nothing to ask'))).applied,false);
  const workspace=join(folder,'.ia','src','workspace.ia');
  writeFileSync(workspace,readFileSync(workspace,'utf8')+'\n@system another\n');
  assert.equal(await code(),'IA-LOBBY-REGISTRY');
  for(const answer of ['','y','confirm','confirm 5 members'])assert.equal((await confirmRegistry(home,async()=>answer)).applied,false);
  assert.equal(pin(),before);
  // Without a terminal it only shows what changed.
  const run=spawnSync(process.execPath,[join(SCRIPTS,'lobby-repair.mjs'),'--confirm-registry'],{encoding:'utf8',input:'confirm 6 members\n',env:{...process.env,CODEX_HOME:home}});
  assert.equal(run.status,0,run.stderr);
  assert.deepEqual(JSON.parse(run.stdout).changed,['.ia/src/workspace.ia']);
  assert.equal(pin(),before);
  await assert.rejects(confirmRegistry(home,async()=>{writeFileSync(workspace,'private-agent @agent personal-assistant\n@system third\n');return 'confirm 6 members'}),/changed during/);
  assert.equal(pin(),before);
  const done=await confirmRegistry(home,async text=>{assert.match(text,/workspace\.ia/);return 'confirm 6 members'});
  assert.equal(done.applied,true);
  assert.equal(readFileSync(done.backup,'utf8'),before);
  assert.equal(await code(),own);
  // One broken entry is enough to restore the earlier pin.
  const index=join(folder,'.ia','office','projects.json'),good=readFileSync(index,'utf8'),pinned=pin();
  for(const spoil of [d=>{d.version=2},d=>{d.projects[0].members.at(-1).terms='x'}]){
    const data=JSON.parse(good);
    spoil(data);
    writeFileSync(index,JSON.stringify(data));
    await assert.rejects(confirmRegistry(home,async text=>{assert.match(text,/"terms"/);return 'confirm 6 members'}),/earlier pin is restored/);
    assert.equal(pin(),pinned);
  }
  writeFileSync(index,good);
  // Another folder's text cannot become an intake profile by confirming it.
  writeFileSync(join(folder,'.ia','src','desks','personal-assistant.ia'),'moves [Execution]');
  await assert.rejects(confirmRegistry(home,async()=>'confirm 6 members'),/intake profile/);
});
