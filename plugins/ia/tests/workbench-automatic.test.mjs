import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { automaticSelection } from '../scripts/workbench-server.mjs';
import { sandbox } from './helpers/fixtures.mjs';

const build=JSON.parse(readFileSync(new URL('../config/workbench/build.json',import.meta.url)));
function install(root){
  mkdirSync(join(root,'.ia','src'),{recursive:true});
  writeFileSync(join(root,'.ia','distributions.lock.json'),JSON.stringify({packages:[build.bases[0]]}));
}
test('only a trusted IA boundary activates, including nested working directories',t=>{
  const root=sandbox(t,'routing-');
  const nested=join(root,'docs');
  mkdirSync(nested);
  const allow=()=>root;
  assert.equal(automaticSelection(root,allow),undefined);
  install(root);
  assert.equal(automaticSelection(root,()=>undefined),undefined);
  assert.equal(automaticSelection(nested,()=>nested),undefined);
  assert.equal(automaticSelection(root,allow).root,root);
  assert.equal(automaticSelection(nested,allow).root,root);
  mkdirSync(join(nested,'.git'));
  assert.equal(automaticSelection(nested,allow),undefined);
  mkdirSync(join(nested,'.ia'));
  assert.throws(()=>automaticSelection(nested,allow));
  install(nested);
  assert.equal(automaticSelection(nested,allow).root,nested);
  writeFileSync(join(nested,'package.json'),JSON.stringify({dependencies:{'@inventarch/cli':'latest'}}));
  assert.throws(()=>automaticSelection(nested,allow),/exact/);
});

test('Codex warms only a read scope before any tool call and stays idle outside trusted IA',async t=>{
  const {spawn}=await import('node:child_process');
  const {createInterface}=await import('node:readline');
  const {once}=await import('node:events');
  const home=sandbox(t,'host-');
  const root=sandbox(t,'project-');
  const plain=sandbox(t,'plain-');
  const nested=join(root,'docs');
  mkdirSync(nested);
  install(root);
  const config=join(home,'config.toml');
  const log=join(home,'calls');
  const stand=join(home,'stand.cjs');
  writeFileSync(stand,`
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {id,method,params}=JSON.parse(line);
      if(!id)return;
      const result=method==='initialize'
        ?{serverInfo:{name:'ia-mcp-door',version:process.argv[3].split('@').at(-1)}}
        :{structuredContent:{ok:true,result:{token:'private-test-token'}}};
      if(method==='tools/call')require('node:fs').appendFileSync(process.env.TEST_LOG,params.name+'\\n');
      console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
    });
  `);
  const server=new URL('../scripts/workbench-server.mjs',import.meta.url);
  async function probe(cwd,enabled,expected){
    const child=spawn(process.execPath,['--input-type=module','-e',
      "import {start} from "+JSON.stringify(server.href)+"; await start('codex',process.env.CODEX_HOME)"],
      {cwd,windowsHide:true,env:{...process.env,CODEX_HOME:home,IA_CORE_NPX_CLI:stand,TEST_LOG:log,IA_WORKBENCH_DISABLED:enabled?'0':'1'}});
    const ended=once(child,'exit');
    const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
    function send(method,id,params={}){child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,id,params})+'\n')}
    const receive=async()=>JSON.parse((await lines.next()).value).result;
    try{
      send('initialize',1,{clientInfo:{},protocolVersion:'2025-11-25'});
      const hello=await receive();
      assert.equal(hello.instructions.includes('IA workspace detected'),expected);
      send('notifications/initialized');
      let desc;
      for(let i=0;i<100;i++){
        send('tools/list',i+2);
        desc=(await receive()).tools.find(t=>t.name==='ia_open_explorer')?.description??'';
        if(!desc.startsWith('Startup scope pending'))break;
        await new Promise(r=>setTimeout(r,50));
      }
      assert.equal(desc.startsWith('Startup scope ready'),expected);
      assert.ok(!desc.includes('private-test-token'));
    }finally{child.stdin.end();await ended}
  }
  await probe(nested,true,false);
  writeFileSync(config,[root,plain].map(path=>'[projects.'+JSON.stringify(path)+']\ntrust_level = "trusted"\n').join(''));
  await probe(plain,true,false);
  await probe(nested,false,false);
  await probe(nested,true,true);
  assert.equal(readFileSync(log,'utf8').trim(),'ia_scope');
});
