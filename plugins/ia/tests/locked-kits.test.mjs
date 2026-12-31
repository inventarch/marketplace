import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {lockedKits} from '../scripts/lib/locked-kits.mjs';
import {findKit,implementationDigest,listKits,retainKit} from '@inventarch/runtime/method';
import {makeKit,PLUGIN,sandbox} from './helpers/fixtures.mjs';

test('the door is lent the locked kit only when the newest one is another version',t=>{
  const root=sandbox(t,'locked-'),carried=join(root,'carried');
  mkdirSync(join(root,'.ia'));
  mkdirSync(carried);
  const kits=['0.9.3','0.9.2'].map(version=>{
    const dir=join(root,'home',version);
    mkdirSync(dir,{recursive:true});
    writeFileSync(join(dir,'version'),version);
    return {id:'x/work-kit',folder:'work',version,dir};
  });
  const lock=version=>writeFileSync(join(root,'.ia','distributions.lock.json'),JSON.stringify({packages:[{id:'x/work-kit',version}]}));
  const lend=()=>lockedKits(root,carried,()=>kits);
  assert.equal(lend(),undefined,'no lock');
  lock('0.9.3');
  assert.equal(lend(),undefined,'the newest one is locked');
  lock('0.9.1');
  assert.equal(lend(),undefined,'the locked one is not installed');
  lock('0.9.2');
  const lent=lend();
  assert.equal(readFileSync(join(lent.dir,'work','version'),'utf8'),'0.9.2');
  lent.remove();
  assert.equal(existsSync(lent.dir),false);
  // A copy that fails lends nothing. The door still starts.
  kits[1].dir=join(root,'gone');
  assert.equal(lend(),undefined);
  // An unrelated folder must not be overwritten.
  kits[1].dir=kits[0].dir;
  mkdirSync(join(carried,'work'));
  assert.equal(lend(),undefined);
});

test('the door retains an unaffected bundled kit with the same scripts and support files',t=>{
  const root=sandbox(t,'carrier-'),carried=join(PLUGIN,'config','kits');
  const kits=['0.2.0','0.1.0'].map(version=>makeKit(join(root,version),{version}));
  mkdirSync(join(root,'.ia'));
  writeFileSync(join(root,'.ia','distributions.lock.json'),JSON.stringify({packages:[{id:kits[1].id,version:kits[1].version}]}));
  const lent=lockedKits(root,carried,()=>kits);
  assert.ok(lent);
  t.after(lent.remove);
  const kb=bundled=>findKit('inventarch/ia-kb-kit',listKits({bundled,home:null}));
  const original=kb(carried),copy=kb(lent.dir);
  assert.equal(implementationDigest(copy),implementationDigest(original));
  const retained=retainKit(copy,join(root,'store'));
  assert.equal(retained.retained,retainKit(original,join(root,'baseline')).retained);
  assert.ok(existsSync(join(retained.carrier,'scripts','check.mjs')));
});

test('a lock can select an installed version over a bundled kit without modifying either source',t=>{
  const root=sandbox(t,'bundled-'),carried=join(root,'carried');
  const current=makeKit(carried,{version:'0.1.10'}),locked=makeKit(join(root,'installed'),{version:'0.1.9'});
  writeFileSync(join(current.dir,'new-only'),'new');
  mkdirSync(join(root,'.ia'));
  const lock=version=>writeFileSync(join(root,'.ia','distributions.lock.json'),JSON.stringify({packages:[{id:locked.id,version}]}));
  lock(current.version);
  assert.equal(lockedKits(root,carried,()=>[locked]),undefined);
  lock(locked.version);
  assert.equal(lockedKits(root,carried,()=>[]),undefined);
  const lent=lockedKits(root,carried,()=>[locked]);
  assert.ok(lent);
  t.after(lent.remove);
  const kit=dir=>findKit(locked.id,listKits({bundled:dir,home:null}));
  assert.equal(kit(lent.dir).version,locked.version);
  assert.equal(existsSync(join(kit(lent.dir).dir,'new-only')),false);
  assert.equal(kit(carried).version,current.version);
  assert.equal(readFileSync(join(current.dir,'new-only'),'utf8'),'new');
  assert.ok(existsSync(locked.dir));
});

test('closing a door removes its exit listener even on repeated cleanup',t=>{
  const root=sandbox(t,'close-'),carried=join(root,'carried');
  mkdirSync(carried);
  mkdirSync(join(root,'.ia'));
  const kits=['0.2.0','0.1.0'].map(version=>makeKit(join(root,version),{version}));
  writeFileSync(join(root,'.ia','distributions.lock.json'),JSON.stringify({packages:[{id:kits[1].id,version:kits[1].version}]}));
  const before=process.listenerCount('exit');
  const lent=lockedKits(root,carried,()=>kits);
  assert.equal(process.listenerCount('exit'),before+1);
  lent.remove();
  lent.remove();
  assert.equal(process.listenerCount('exit'),before);
  assert.equal(existsSync(lent.dir),false);
});
