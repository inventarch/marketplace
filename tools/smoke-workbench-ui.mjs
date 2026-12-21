// Optional maintainer qualification with the Apps checkout's installed test dependencies.
// node tools/smoke-workbench-ui.mjs --apps <Apps root> --out <evidence folder> [--codex <exe>]
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {smoke} from './smoke-workbench.mjs';

const option=key=>process.argv.includes(key)?process.argv[process.argv.indexOf(key)+1]:undefined;
const apps=resolve(option('--apps')),out=resolve(option('--out'));
const ui=join(apps,'apps/mcp-app');
const {build}=createRequire(join(ui,'package.json'))('esbuild');
const {chromium}=createRequire(join(apps,'packages/testing/package.json'))('playwright');
const host=await build({stdin:{resolveDir:ui,contents:`
  import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';
  window.mount=async ({html,open})=>{
    const frame=document.querySelector('iframe');
    const bridge=new AppBridge(null,{name:'Workbench qualification',version:'1.0.0'},
      {serverTools:{}},{hostContext:{theme:'light',displayMode:'inline'}});
    bridge.oncalltool=({name,arguments:args})=>window.invoke(name,args);
    bridge.oninitialized=async()=>{
      await bridge.sendToolInput({arguments:{}});
      await bridge.sendToolResult(open);
    };
    await bridge.connect(new PostMessageTransport(frame.contentWindow,frame.contentWindow));
    frame.srcdoc=html;
  };
`},write:false,bundle:true,format:'iife',platform:'browser'});
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true});
try{
  const report=await smoke(option('--codex')??(process.platform==='win32'?'codex.exe':'codex'),async({html,open,call,title,cases})=>{
    assert.equal(html,readFileSync(join(ui,'dist/explorer.html'),'utf8'));
    // Replay older turns exactly as thread/read supplies them. The SDK validates
    // the envelope before the workbench receives the structured result.
    for(const legacy of [false,true]){
      const page=await browser.newPage({viewport:{width:820,height:980}});
      const calls=[],errors=[];
      page.setDefaultTimeout(15000);
      page.on('pageerror',error=>errors.push(error.message));
      page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text().slice(0,160))});
      await page.route('**/*',route=>{errors.push('Unexpected browser request');return route.abort()});
      await page.exposeFunction('invoke',(name,args)=>{calls.push(name);return call(name,args)});
      await page.setContent('<body style="margin:0"><iframe sandbox="allow-scripts" style="width:100%;height:960px;border:0"></iframe>');
      await page.addScriptTag({content:host.outputFiles[0].text});
      await page.evaluate(data=>window.mount(data),{html,open:legacy?{...open,_meta:null}:open});
      const frame=page.frameLocator('iframe');
      const card=frame.locator('main');
      try{
        await frame.getByRole('heading',{name:title,exact:true}).waitFor();
        assert.deepEqual(calls,[],'Hydrating the opener must not issue unscoped reads');
        if(legacy){
          await frame.locator('.wb-row').filter({hasText:cases[2]}).click();
          await frame.getByTestId('ia-mcp-record-detail').getByText(/Revision/).waitFor();
          assert.deepEqual(calls,['ia_explorer_record']);
          assert.deepEqual(errors,[]);
          continue;
        }
        await card.screenshot({path:join(out,title+'-work.png')});
        const next=frame.locator('.wb-row').filter({hasText:cases[2]});
        await next.click();
        await frame.getByTestId('ia-mcp-record-detail').getByText(/Revision/).waitFor();
        await frame.getByTestId('ia-mcp-tab-library').click();
        await frame.getByRole('searchbox').or(frame.getByLabel('Search library')).fill('checklist');
        await frame.getByRole('button',{name:'Search',exact:true}).click();
        await frame.locator('.wb-row').getByText('Schedule',{exact:true}).waitFor();
        await frame.getByLabel('Focus').selectOption({label:cases[2]});
        await frame.getByTestId('ia-mcp-tab-graph').click();
        await frame.getByText(/observed · requires/).waitFor();
        await card.screenshot({path:join(out,title+'-graph.png')});
        await frame.getByTestId('ia-mcp-tab-suggestions').click();
        await frame.getByText('Show proposed changes').click();
        await frame.getByText(/^\+ @plan/).waitFor();
        await card.screenshot({path:join(out,title+'-proposal.png')});
        await frame.getByRole('button',{name:'Defer'}).click();
        await frame.getByText(/Deferred/).waitFor();
        await frame.getByTestId('ia-mcp-tab-work').click();
        await next.waitFor();
        await page.setViewportSize({width:320,height:900});
        assert.ok(await card.evaluate(el=>el.scrollWidth<=el.clientWidth),'Card overflows a narrow conversation');
        await card.screenshot({path:join(out,title+'-narrow.png')});
        await frame.getByRole('button',{name:'Refresh'}).click();
        await frame.getByRole('heading',{name:title,exact:true}).waitFor();
        for(const read of ['overview','search','work','record','graph','suggestions'])assert.ok(calls.includes('ia_explorer_'+read),read);
        assert.deepEqual(errors,[]);
      }catch(error){
        console.error(errors.slice(0,4),calls,await frame.locator('body').innerText({timeout:1500}).catch(()=>'No frame'));
        throw error;
      }finally{await page.close()}
    }
  },process.argv.includes('--adopt'));
  report.nullMetadataReplay=true;
  writeFileSync(join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report));
}finally{await browser.close()}
