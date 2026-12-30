import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {lockedKits} from '../scripts/lib/locked-kits.mjs';
import {sandbox} from './helpers/fixtures.mjs';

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
  // A carried folder is never replaced.
  kits[1].dir=kits[0].dir;
  mkdirSync(join(carried,'work'));
  assert.equal(lend(),undefined);
});
