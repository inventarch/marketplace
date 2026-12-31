// A real local installation and two simultaneous Codex threads, no turn or account.
// node tools/smoke-workbench.mjs --codex <executable> [--report <file>]
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {appServer} from './codex-app-server.mjs';
import {DOOR_VERSION,PINNED} from '../plugins/ia/scripts/lib/cli.mjs';

const root=resolve(import.meta.dirname,'..');
function snapshot(dir){
  return Object.fromEntries(readdirSync(dir,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>{
    const path=join(f.parentPath,f.name);
    return [path,createHash('sha256').update(readFileSync(path)).digest('hex')];
  }));
}
export async function smoke(executable,render,adopt=false){
  const temp=realpathSync.native(mkdtempSync(join(tmpdir(),'ia-workbench-')));
  const home=join(temp,'codex-home');
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|PATHEXT|SystemRoot|WINDIR|COMSPEC|TEMP|TMP|LANG)$/i.test(k)));
  Object.assign(env,{CODEX_HOME:home,IA_HOME:join(temp,'ia-home'),IA_NO_HANDOFF:'1',RUST_LOG:'error'});
  const run=(cmd,args)=>execFileSync(cmd,args,{cwd:temp,env,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000});
  const cli=(...args)=>JSON.parse(run(executable,[...args,'--json']));
  let host;
  try {
    mkdirSync(home);
    const cases=[['Press','Approve proof','Print edition'],['Garden','Inspect soil','Plant seedlings']];
    const dirs=cases.map(([title,first,next])=>{
      const dir=join(temp,title+' project');
      run('git',['init','-q',dir]);
      writeFileSync(join(dir,'README.md'),'# '+title+'\nSee [checklist](checklist.md)\n');
      writeFileSync(join(dir,'checklist.md'),'# Schedule\n- [ ] '+first+'\n- [ ] '+next+' (requires: '+first+')\n');
      assert.deepEqual(readdirSync(dir).sort(),['.git','README.md','checklist.md']);
      return dir;
    });
    const stranger=join(temp,'unselected');
    run('git',['init','-q',stranger]);
    writeFileSync(join(stranger,'README.md'),'# Unselected source');
    const before=[...dirs,stranger].map(snapshot);
    writeFileSync(join(home,'config.toml'),dirs.map(d=>'[projects.'+JSON.stringify(d)+']\ntrust_level = "trusted"\n').join('\n'));
    cli('plugin','marketplace','add',root);
    const install=cli('plugin','add','ia@inventarch');
    assert.ok(realpathSync.native(install.installedPath).startsWith(home));
    const build=JSON.parse(readFileSync(join(install.installedPath,'config/workbench/build.json'),'utf8'));
    const report={codex:run(executable,['--version']).trim(),plugin:install.version,ui:build.htmlSha256,projects:[]};
    host=appServer(executable,temp,env,adopt?120000:30000);
    await host.request('initialize',{clientInfo:{name:'ia_workbench_smoke',title:'Workbench Smoke',version:'1.0.0'},capabilities:{experimentalApi:true}});
    host.initialized();
    const clients=[];
    for(const [i,cwd] of dirs.entries()){
      const {thread}=await host.request('thread/start',{cwd,ephemeral:true});
      const threadId=thread.id,server='ia';
      const {data}=await host.request('mcpServerStatus/list',{threadId,serverName:server,detail:'full'});
      const found=data.find(s=>s.name===server&&s.pluginId==='ia@inventarch');
      const uri=found?.tools?.ia_open_explorer?._meta?.ui?.resourceUri;
      assert.equal(uri,'ui://inventarch/explorer.html',found?.toolsError??'No plugin opener');
      for(const key of ['ia_session','ia_catalogue','ia_method'])assert.ok(found.tools[key]);
      const call=(tool,args={})=>host.request('mcpServer/tool/call',{threadId,server,tool,arguments:args});
      const open=await call('ia_open_explorer');
      assert.equal(open._meta?.ui?.resourceUri,uri,'The saved opener needs object metadata');
      const payload=open.structuredContent;
      assert.equal(payload?.mode,'preview',JSON.stringify(open.content).slice(0,300));
      const {title,items,workspaceId,revision}=payload.activeWorkspace;
      const pin={workspaceId,pinnedRevision:revision};
      assert.equal(title,cases[i][0]);
      assert.ok(!JSON.stringify(payload).includes(cases[1-i][1]));
      const row=items.find(r=>r.title===cases[i][2]);
      assert.equal(row.status,'Waiting');
      assert.equal(row.locator,'checklist.md:3');
      const {contents:[resource]}=await host.request('mcpServer/resource/read',{threadId,server,uri});
      assert.equal(resource.mimeType,'text/html;profile=mcp-app');
      assert.equal(createHash('sha256').update(resource.text).digest('hex'),build.htmlSha256);
      const graph=await call('ia_explorer_graph',{...pin,seedIds:[row.id]});
      assert.ok(graph.structuredContent?.edges.some(e=>e.predicate==='requires'),JSON.stringify(graph.content).slice(0,160));
      const suggestions=await call('ia_explorer_suggestions',pin);
      assert.match(suggestions.structuredContent.suggestions[0].changes.join(' '),/@task/);
      if(render)await render({html:resource.text,open,call,title,cases:cases[i]});
      clients.push({call,pin});
      report.projects.push({title,mode:payload.mode,source:row.locator,dependency:row.status,uiVerified:true,rendered:!!render});
    }
    for(const [i,client] of clients.entries()){
      assert.ok((await client.call('ia_explorer_work',clients[1-i].pin)).isError);
      const own=await client.call('ia_explorer_work',client.pin);
      assert.equal(own.structuredContent.items[0].title,cases[i][1]);
    }
    const {thread}=await host.request('thread/start',{cwd:stranger,ephemeral:true});
    const refused=await host.request('mcpServer/tool/call',{threadId:thread.id,server:'ia',tool:'ia_open_explorer',arguments:{}});
    assert.equal(refused.structuredContent?.mode,'selection');
    assert.ok(!JSON.stringify(refused).includes('Unselected source'));
    assert.deepEqual([...dirs,stranger].map(snapshot),before);
    // Optional second phase. The plain-project checks above finish before the
    // test fixture author explicitly initializes the first disposable checkout.
    if(adopt){
      const cli=join(root,'node_modules/@inventarch/cli');
      assert.equal(JSON.parse(readFileSync(join(cli,'package.json'),'utf8')).version,PINNED);
      assert.equal(build.door,DOOR_VERSION);
      const runCli=(...args)=>JSON.parse(run(process.execPath,[join(cli,'dist/main.js'),...args,'--json']));
      runCli('init',dirs[0],'--host','none','--apply','--yes');
      writeFileSync(join(dirs[0],'.ia/src/work.ia'),`#! ia 1.0

@plan edition
  meaning
    says "Keep the checklist as the source."
  work
    title "Print edition"
    status open

@milestone printing
  meaning
    says "Print after proof approval."
  work
    title "Printing"
    status open
    plan @plan edition
    exit "Print edition."
`);
      assert.equal(runCli('validate','--root',dirs[0]).status,'admitted');
      const client=clients[0];
      const open=await client.call('ia_open_explorer');
      assert.equal(open.structuredContent?.mode,'local');
      const {items,revision,workspaceId}=open.structuredContent.activeWorkspace;
      const plan=items.find(r=>r.title===cases[0][2]);
      assert.equal(plan.word,'plan');
      const graph=await client.call('ia_explorer_graph',{workspaceId,pinnedRevision:revision,seedIds:[plan.id]});
      assert.ok(graph.structuredContent.edges.some(e=>e.to===plan.id&&e.origin==='declared'));
      assert.ok((await client.call('ia_explorer_work',client.pin)).isError);
      const after=snapshot(dirs[0]);
      for(const file of ['README.md','checklist.md'])assert.equal(after[join(dirs[0],file)],before[0][join(dirs[0],file)]);
      assert.deepEqual(snapshot(dirs[1]),before[1]);
      report.adoption={record:plan.id,declaredEdge:true,oldCardRefused:true,sourceUnchanged:true};
    }
    return {...report,isolated:true,untrustedWithheld:true,unchangedDuringPreview:true};
  } finally {
    await host?.close();
    rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const option=key=>process.argv.includes(key)?process.argv[process.argv.indexOf(key)+1]:undefined;
  const report=await smoke(option('--codex')??(process.platform==='win32'?'codex.exe':'codex'),undefined,process.argv.includes('--adopt'));
  const text=JSON.stringify(report,null,2)+'\n';
  if(option('--report'))writeFileSync(option('--report'),text);
  process.stdout.write(text);
}
