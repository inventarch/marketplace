import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {appendFileSync,chmodSync,existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {origin,publish} from '../scripts/lib/codex-publish.mjs';
import {noteBranches} from '../scripts/lib/desk-git.mjs';
import {sandbox} from './helpers/fixtures.mjs';
import {during,git,put} from './helpers/desk.mjs';
import {lobbyFixture} from './helpers/lobby.mjs';

// A bare repository stands in for GitHub, and "hub" for the GitHub CLI.
function project(t){
  const place=sandbox(t,'publish-'),there=join(place,'hub.git'),root=join(place,'work'),home=join(place,'codex'),pulls=[],sent=[];
  git(place,'init','-q','--bare','-b','main','hub.git');
  git(place,'clone','-q','hub.git','work');
  const commit=(name,text=String(Math.random()))=>{put(root,name,text);git(root,'add','.');git(root,'commit','-qm','Change '+name)};
  commit('apps/a.txt');
  commit('web/b.txt','1');
  git(root,'push','-q','origin','HEAD:main');
  git(root,'fetch','-q');
  git(root,'branch','colleague');
  git(root,'remote','set-url','origin','https://github.com/example/app.git');
  const hub={address:repo=>{assert.equal(repo,'example/app');return there},helper:'',async api(path,data){
    const [,from]=/\/compare\/([0-9a-f]+)\.\.\.main$/.exec(path)??[];
    if(from)return {status:spawnSync('git',['merge-base','--is-ancestor',from,'main'],{cwd:there}).status?'diverged':'ahead'};
    if(!data)return path==='repos/example/app'?{default_branch:'main'}:pulls.filter(pull=>decodeURIComponent(path).endsWith('?state=open&head=example:'+pull.head));
    sent.push(data.method+' '+path);
    if(data.method==='PATCH')return Object.assign(pulls.find(pull=>path.endsWith('/'+pull.number)),data.fields);
    pulls.push({...data.fields,number:pulls.length+1,html_url:'https://github.com/example/app/pull/'+(pulls.length+1)});
    return pulls.at(-1);
  }};
  const go=more=>publish({home,thread:'t',root,covers:[['apps/']],title:'A change',hub,...more});
  const make=(...name)=>during(home,'t',root,()=>git(root,'switch','-q','-c',...name));
  return {root,home,there,pulls,sent,commit,go,make,on:name=>git(there,'rev-parse','--verify','-q','refs/heads/'+name),refused:(want,more)=>assert.rejects(go(more),error=>error.code==='IA-LOBBY-PUBLISH'&&want.test(error.message)||assert.fail(error.message))};
}

test('a desk pushes its own branch and opens one pull request',async t=>{
  const {root,home,pulls,sent,commit,go,on,make}=project(t);
  noteBranches(home,'t',root);
  make('desk/change');
  commit('apps/a.txt');
  // A hook of the checkout takes no part.
  put(root,'.git/hooks/pre-push','#!/bin/sh\nexit 1\n');
  const first=await go({body:'Why',draft:true});
  assert.deepEqual([first.repository,first.branch,first.base,first.pushed,first.created],['example/app','desk/change','main',true,true]);
  assert.equal(on('desk/change'),git(root,'rev-parse','HEAD'));
  assert.deepEqual(pulls,[{title:'A change',body:'Why',draft:true,head:'desk/change',base:'main',number:1,html_url:first.pullRequest}]);
  assert.equal((await go()).pushed,false);
  commit('apps/c.txt');
  const next=await go({title:'A better title'});
  assert.deepEqual([next.pushed,next.created,pulls[0].title,pulls[0].body],[true,false,'A better title','Why']);
  assert.deepEqual(sent,['POST repos/example/app/pulls','PATCH repos/example/app/pulls/1']);
});

test('nothing outside the desk, the repository or the branch is published',async t=>{
  const {root,home,pulls,commit,on,refused,go,make}=project(t);
  await refused(/is on main, which others build on/);
  noteBranches(home,'t',root);
  git(root,'switch','-q','colleague');
  commit('apps/a.txt');
  await refused(/is not this conversation's/);
  make('desk/change','main');
  await refused(/no commit of its own/);
  commit('web/b.txt','2');
  await refused(/outside the desk: web\/b\.txt/);
  // Each commit counts, also when a later one takes the change back.
  commit('web/b.txt','1');
  await refused(/outside the desk: web\/b\.txt/);
  git(root,'reset','-q','--hard','main');
  git(root,'mv','web/b.txt','apps/b.txt');
  git(root,'commit','-qm','Move');
  await refused(/outside the desk: web\/b\.txt/);
  git(root,'reset','-q','--hard','main');
  commit('apps/AGENTS.md');
  await refused(/outside the desk: apps\/AGENTS\.md/);
  git(root,'reset','-q','--hard','main');
  git(root,'update-index','--add','--cacheinfo','160000,'+git(root,'rev-parse','HEAD')+',apps/other');
  git(root,'commit','-qm','Another repository');
  await refused(/outside the desk: apps\/other/);
  git(root,'reset','-q','--hard','main');
  git(root,'switch','-q','--detach');
  await refused(/on no branch/);
  assert.equal(pulls.length,0);
  assert.throws(()=>on('desk/change'));
  // A copy of main that holds the change would hide it.
  make('desk/hidden','main');
  commit('web/b.txt','3');
  const old=git(root,'rev-parse','origin/main');
  git(root,'update-ref','refs/remotes/origin/main','HEAD');
  commit('apps/a.txt');
  await refused(/not part of main on GitHub/);
  git(root,'update-ref','refs/remotes/origin/main',old);
  git(root,'switch','-q','main');
  // Main moved on since the last fetch.
  const hub=join(root,'..','hub.git');
  git(hub,'update-ref','refs/heads/main',git(hub,'-c','user.name=T','-c','user.email=t@example.com','commit-tree','-p','main','-m','Later','main^{tree}'));
  // A name that is taken on GitHub, and history that was rewritten.
  make('taken');
  commit('apps/a.txt');
  git(join(root,'..','hub.git'),'branch','taken','main');
  await refused(/did not make/);
  make('desk/again');
  await go();
  const before=on('desk/again');
  git(root,'commit','-q','--amend','-m','Rewritten');
  await refused(/push was refused/);
  assert.equal(on('desk/again'),before);
});

test('no hook and no address rule of the checkout takes part in publishing',async t=>{
  const {root,home,commit,go,on,make,there,refused}=project(t),ran=join(home,'ran');
  noteBranches(home,'t',root);
  make('desk/change');
  commit('apps/a.txt');
  // Made outside, as a person would. Git starts it for each change of a ref.
  const hook=put(root,'apps/hooks/reference-transaction','#!/bin/sh\necho ran >> "'+ran.replaceAll('\\','/')+'"\n');
  chmodSync(hook,0o755);
  git(root,'config','core.hooksPath','apps/hooks');
  // A shorter rule loses against the whole address, for a fetch and for a push.
  const wrong=join(root,'..','wrong'),place=join(root,'..');
  put(root,'apps/rules.cfg','[url '+JSON.stringify(wrong)+']\n\tinsteadOf = '+JSON.stringify(place)+'\n\tpushInsteadOf = '+JSON.stringify(place)+'\n');
  git(root,'config','include.path','../apps/rules.cfg');
  assert.equal((await go()).pushed,true);
  assert.equal(on('desk/change'),git(root,'rev-parse','HEAD'));
  assert.equal(existsSync(ran),false);
  put(root,'apps/rules.cfg','[url '+JSON.stringify(wrong)+']\n\tpushInsteadOf = '+JSON.stringify(there)+'\n');
  await refused(/sends .* to another address/);
});

test('only one plain GitHub address counts as the origin',t=>{
  const {root}=project(t),set=url=>git(root,'remote','set-url','origin',url);
  for(const url of ['https://github.com/example/app','git@github.com:example/app.git','ssh://git@github.com/example/app.git']){set(url);assert.equal(origin(root),'example/app',url)}
  for(const url of ['https://user:word@github.com/example/app.git','https://example.com/example/app.git','https://github.com.example.com/a/b','https://github.com/example/app/../x','../hub.git']){set(url);assert.equal(origin(root),undefined,url)}
  set('https://github.com/example/app.git');
  appendFileSync(join(root,'.git','config'),'[remote "origin"]\n\turl = https://github.com/example/other.git\n');
  assert.equal(origin(root),undefined);
  assert.match(readFileSync(join(root,'.git','config'),'utf8'),/other/);
});

test('the server publishes only for a declared desk with a session',async t=>{
  const {connect}=lobbyFixture(t),server=connect('Apps');
  assert.equal((await server.call('ia_lobby_publish',{title:'x'})).refused,'IA-LOBBY-SESSION-REQUIRED');
  await server.call('ia_open_explorer',{objective:'Change the floor builder'});
  assert.equal((await server.call('ia_lobby_publish',{title:'x'})).refused,'IA-LOBBY-SESSION-REQUIRED');
  await server.call('ia_session');
  assert.equal((await server.call('ia_lobby_publish',{title:'x'})).refused,'IA-LOBBY-DESK-UNRESOLVED');
  for(const args of [{},{title:''},{title:'x',repository:'example/other'},{title:'x',branch:'main'},{title:'x',root:'/x'}])
    assert.match((await server.call('ia_lobby_publish',args)).refused,/IA-LOBBY-(?:ARGUMENTS|ROOT-OVERRIDE)/,JSON.stringify(args));
  const tool=(await server.send('tools/list')).result.tools.find(tool=>tool.name==='ia_lobby_publish');
  assert.deepEqual(Object.keys(tool.inputSchema.properties),['title','body','draft']);
  assert.equal(tool.annotations.openWorldHint,true);
});
