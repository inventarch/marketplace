// Stage the actual Apps build, the pinned tool descriptors and the offline Knowledge packet.
// node tools/bundle-workbench.mjs --write <Apps explorer.html> <@inventarch/mcp-door dir>
// node tools/bundle-workbench.mjs --refresh-knowledge (reuse the qualified HTML and tools)
// node tools/bundle-workbench.mjs --check [<Apps explorer.html> <@inventarch/mcp-door dir>]
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DOOR_VERSION,PINNED} from '../plugins/ia/scripts/lib/cli.mjs';
import {digest} from '../plugins/ia/scripts/lib/workbench-source.mjs';

const [mode,html,door]=process.argv.slice(2);
const refresh=mode==='--refresh-knowledge';
assert.ok(refresh?process.argv.length===3:mode==='--write'?html&&door:mode==='--check');
const folder=resolve(import.meta.dirname,'../plugins/ia/config/workbench');
const kit=join(folder,'../kits/ia-kb');
const read=path=>readFileSync(path,'utf8');
const json=path=>JSON.parse(read(path));
const text=value=>JSON.stringify(value,null,2)+'\n';
function stage(name,data){
  const file=join(folder,name);
  if(mode==='--write'||(refresh&&['steward.txt','build.json'].includes(name)))writeFileSync(file,data);
  else assert.ok(existsSync(file)&&read(file)===data,name+' differs from the qualified build');
}
if(mode==='--write')mkdirSync(folder,{recursive:true});
const parts=['explorer-1.txt','explorer-2.txt','explorer-3.txt','explorer-4.txt','explorer-5.txt'];
const bundle=html?read(html):parts.map(p=>json(join(folder,p))).join('');
assert.ok(bundle.includes('ia.workbench/1')&&bundle.includes("default-src 'none'")&&!/<script[^>]*\bsrc\s*=/i.test(bundle));
// Preserve the 256 KiB per-file catalogue bound, UTF-8 reviewability and byte identity.
const units=Array.from(bundle);
const width=Math.ceil(units.length/parts.length);
for(const [i,part] of parts.entries()){
  const chunk=text(units.slice(i*width,(i+1)*width).join(''));
  assert.ok(Buffer.byteLength(chunk)<=262144);
  stage(part,chunk);
}
const cli=resolve(import.meta.dirname,'../node_modules/@inventarch/cli');
assert.equal(json(join(cli,'package.json')).version,PINNED);
const bases=json(join(cli,'assets/bases.json'));
if(door){
  const pkg=json(join(door,'package.json'));
  assert.equal(pkg.name,'@inventarch/mcp-door');
  assert.deepEqual(json(join(door,'assets/bases.json')),bases);
  assert.equal(pkg.version,DOOR_VERSION);
  const {TOOLS}=await import(pathToFileURL(resolve(door,'dist/tools.js')));
  stage('tools.json',text(TOOLS));
}
const release=json(join(kit,'.ia/release.json'));
const key='kb-workspace-steward';
const bindings=json(join(kit,'bindings.json'));
assert.equal(bindings.recommend['knowledge.structure'].capability,key);
assert.ok(!bindings.unbound || bindings.unbound.includes(key));
assert.ok(json(join(kit,'delivery.json')).whole.includes(key));
const record=read(join(kit,'.ia/src/systems/ia-kb/records/workspace-steward.ia'));
assert.ok(record.includes('effects [read]')&&record.includes('moves [Observation, Verification]'));
const steps=[...record.matchAll(/^\s+\w+ means ("[^\n]+")$/gm)].map(m=>JSON.parse(m[1]));
assert.equal(steps.length,16);
const packet=['knowledge.structure · '+release.id+'@'+release.version+' · '+key+' · Read only',...steps].join('\n')+'\n';
if(refresh){
  const prior=json(join(folder,'build.json'));
  assert.equal(prior.door,DOOR_VERSION);
  assert.deepEqual(prior.bases,bases);
  assert.equal(prior.htmlSha256,digest(bundle));
  assert.equal(prior.toolsSha256,digest(read(join(folder,'tools.json'))));
}
stage('steward.txt',packet);
stage('build.json',text({schema:'ia.workbench/1',door:DOOR_VERSION,kit:release.version,bases,
  htmlSha256:digest(bundle),toolsSha256:digest(read(join(folder,'tools.json'))),methodSha256:digest(packet)}));
console.log('Workbench '+mode+' '+digest(bundle));
