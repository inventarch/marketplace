import {existsSync,readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {declarable} from './codex-shell.mjs';
import {deskFile} from './workbench-context.mjs';
import {readBindings,selectBinding} from './binding.mjs';

// `ia init` grants nothing, so a new workspace is read-only under the guard.
// This drafts the records that make one desk able to change it. The draft is
// only text. The owner reviews every path and command before anything is saved.
export const recordFile='.ia/src/desks/engineering.ia';
const skipped=new Set(['node_modules','vendor','dist','build','coverage','out','target','tmp','temp','hooks']);
const checks=/^(?:test|build|lint|typecheck|check(?::[\w.-]+)*)$/;
const manager=root=>existsSync(join(root,'pnpm-lock.yaml'))?'pnpm ':existsSync(join(root,'yarn.lock'))?'yarn run ':'npm run ';

export function engineeringDraft(root,workspace){
  if(!/^[a-z][a-z0-9-]{0,95}$/.test(workspace))throw Error('The workspace name cannot be used in a record.');
  for(const file of [deskFile,recordFile])if(existsSync(join(root,file)))throw Error(file+' already exists. Its owner edits it.');
  let route;
  try{route=selectBinding(readBindings(root),'delivery','change')}catch{throw Error('Bind delivery.change first, with scripts/kit.mjs bind.')}
  if(route.via!=='exact'&&route.via!=='exact+precedence')throw Error('Bind an exact delivery.change method for engineering first. A wildcard or default may only cover authoring.');
  // Dot folders hold records and workflows. The guard keeps AGENTS.md, CLAUDE.md
  // and CODEOWNERS out of any folder listed here.
  const covers=readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory()&&/^[\w-][\w.-]*$/.test(d.name)&&!skipped.has(d.name)).map(d=>d.name+'/').sort();
  if(existsSync(join(root,'README.md')))covers.push('README.md');
  if(!covers.length)throw Error('No folder to cover was found.');
  let scripts={};
  try{scripts=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).scripts??{}}catch{ /* no scripts to offer */ }
  const commands=Object.keys(scripts).filter(name=>checks.test(name)&&!/fix|write|update|deploy|publish|release|push/i.test(name)).map(name=>manager(root)+name).filter(declarable).slice(0,64);
  const record=`#! ia 1.0

@agent engineering-desk
  meaning
    says "Answers for one recurring result in ${workspace}: one change with its tests, ready for someone else to review."
    answers "Which desk changes this workspace's code?"
  governance
    applies []

@mandate engineering-desk-mandate
  meaning
    says "What the engineering desk may do in ${workspace}: read, change the listed paths, build, test and commit them, and open the pull request. Without a sandbox it runs only the checks that ${deskFile} lists."
    answers "What may the engineering desk change and run?"
  governance
    requires "Leave review and approval to someone who did not make the change. Push only this work's own branch, with ia_lobby_publish. Merge, release or deploy only through a person's own word for that step."
  authority
    participant @agent engineering-desk
    moves [Observation, Verification, Synthesis, Delegation, Execution]
    covers [${covers.map(c=>JSON.stringify(c)).join(', ')}]
    scope [@workspace ${workspace}]

@capability engineering-desk-change
  meaning
    says "Take a request through one change with its tests, with the method bound to delivery.change."
    answers "How does the engineering desk make a change?"
  invocation
    agent @agent engineering-desk
    mode delegated
  execution
    effects [read, local-write, external-write]
    input engineering-change-request-v1
    outcomes engineering-change-v1
`;
  const desks=JSON.stringify({standing:'declaration-only',workspace,default:'engineering',desks:[{id:'engineering',label:'Engineering',
    owner:'engineering-desk',method:'engineering-desk-change',takes:'A requested change',gives:'One change with its tests',
    gate:'Someone who did not make the change reviews it',decider:'The person who approves the change',
    refusal:'Work outside the covered paths goes back to the workspace owner',commands}]},null,2)+'\n';
  return {method:JSON.stringify(route.kit+' '+route.capability),files:[[recordFile,record],[deskFile,desks]]};
}
