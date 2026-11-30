// Neutral isolated browser test. No production service or private repository is contacted.
import { chromium } from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const url='https://localhost:8443';
const file='/tmp/d1-browser/pixplanis-private/context/CONTEXT.md';
const config=()=>JSON.parse(fs.readFileSync(file,'utf8').match(/\x60{3}json\r?\n([\s\S]*?)\r?\n\x60{3}/)[1]);

let localNetwork=false;
async function run(){
const args=['--no-sandbox'];
if(localNetwork)args.push('--disable-features=LocalNetworkAccessChecks');
const browser=await chromium.launch({channel:'chrome',headless:true,args});
const ctx=await browser.newContext({ignoreHTTPSErrors:true,httpCredentials:{username:'neutral',password:'neutral-test-only',origin:url}});
const page=await ctx.newPage();page.setDefaultTimeout(15000);
const errors=[];
page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
page.on('pageerror',m=>errors.push(m.message));
page.on('requestfailed',r=>errors.push(new URL(r.url()).pathname+': '+r.failure()?.errorText));
const verify=(n,ext)=>{
  const s=config().github.sources;assert.equal(s.length,n);
  if(n){assert.equal(s[0].repository_full_name,'st-rew/PRENEW');assert.equal(s[0].repository_id,1459257567);assert.equal(s[0].extensions[0],ext);}
};
try{
  // Neutral MCP HTTP client; server uses the same OAuth permission checks as deployed.
  const bearer=fs.readFileSync('/tmp/d1-browser/mcp-fixture','utf8').trim();
  async function rpc(method,params){
    const r=await ctx.request.post(url+'/mcp.php',{headers:{Authorization:'Bearer '+bearer},data:{jsonrpc:'2.0',id:1,method,params}});
    assert.equal(r.status(),200);
    const body=await r.json();assert(!body.error,JSON.stringify(body.error));
    assert(!body.result?.isError,body.result?.content?.[0]?.text);
    return body.result;
  }
  const view=async()=>await rpc('tools/call',{name:'context_settings_view',arguments:{area:'github'}});
  async function effective(n,ext){
    verify(n,ext);
    assert.deepEqual((await view()).structuredContent.value.sources,config().github.sources);
  }
  const beforeStatus=(await rpc('tools/call',{name:'context_settings_view',arguments:{area:'access_status'}})).structuredContent.value;
  assert.equal(beforeStatus.oauth_revoke_all.active,true);
  assert.equal(typeof beforeStatus.renderer.active,'boolean');
  assert.equal(beforeStatus.data_directory.configured,true);
  // Personal renderer in a real sandboxed browser frame, with a neutral MCP host.
  await page.goto(url+'/renderer.php');
  await page.getByRole('button',{name:'Aktiven Schlüssel anzeigen oder erzeugen'}).click();
  const personal=await page.locator('#renderer-grant').inputValue();
  assert(personal.startsWith('personal_'));
  await page.locator('#copy-renderer-grant').click();
  await page.waitForFunction(()=>document.querySelector('#copy-renderer-status').textContent.length>0);
  console.log('PASS personal key copy script executes under actual CSP');
  const afterStatus=(await rpc('tools/call',{name:'context_settings_view',arguments:{area:'access_status'}})).structuredContent.value;
  assert.equal(afterStatus.renderer.active,true);
  await page.goto(url+'/access.php');
  await page.getByText('Aktiver Schlüssel vorhanden.',{exact:false}).waitFor();
  await page.getByText('Mindestens eine wirksame OAuth-Autorisierung vorhanden.',{exact:false}).waitFor();
  console.log('PASS secret-free OAuth and renderer active status in web and MCP');
  const direct=await ctx.request.post(url+'/renderer.php',{headers:{Authorization:'Context-Personal '+personal},data:{action:'form'}});
  assert.equal(direct.status(),200);
  assert.equal((await direct.json()).status,'form');
  console.log('PASS direct personal HTTPS form endpoint');
  const denied=await ctx.request.post(url+'/renderer.php',{headers:{Authorization:'Bearer '+bearer},data:{action:'form'}});
  assert.equal(denied.status(),403);
  const html=(await rpc('resources/read',{uri:'ui://context/decision'})).contents[0].text;
  const result=await view();
  await page.route(url+'/host-fixture',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Neutral host</title><body></body>'}));
  await page.goto(url+'/host-fixture');
  await page.evaluate(({html,result})=>{
    const frame=document.createElement('iframe');frame.id='widget';frame.sandbox='allow-scripts';frame.style='width:100%;height:900px';
    window.received=[];
    window.addEventListener('message',e=>{
      if(e.source!==frame.contentWindow)return;
      window.received.push(e.data);
      if(e.data.method==='ui/initialize')frame.contentWindow.postMessage({jsonrpc:'2.0',id:e.data.id,result:{protocolVersion:'2026-01-26'}},'*');
      if(e.data.method==='ui/notifications/initialized')frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:result},'*');
    });
    frame.srcdoc=html;document.body.append(frame);
  },{html,result});
  const widget=page.frameLocator('#widget');
  await widget.locator('#review').waitFor();
  await widget.locator('#key').fill(personal);
  for(const [action,ext,before,after,oldExt] of [['add','d1neutral',0,1,null],['edit','d1other',1,1,'d1neutral'],['remove',null,1,0,'d1other']]){
    await widget.locator(action==='add'?'#review':'#more').click();
    try { await widget.locator('#form select').first().waitFor(); }
    catch (error) {
      const feedback=await widget.locator('#feedback').textContent();
      const diagnosis=errors.join(' | ');
      console.log('Renderer form feedback: '+feedback);
      console.log('Browser network diagnostics: '+diagnosis);
      if(!localNetwork && action==='add' && /local network|private network|address space|ERR_BLOCKED_BY_PRIVATE_NETWORK/i.test(diagnosis)) return false;
      throw Error('Renderer form '+action+': '+feedback+'; '+diagnosis);
    }
    await widget.locator('#form select').first().selectOption('github');
    const list=widget.locator('#form').getByText('GitHub-Quellen',{exact:true}).locator('..');
    if(action==='add'){
      await list.getByRole('button',{name:'Eintrag hinzufügen',exact:true}).first().click();
      await list.getByRole('textbox',{name:'Repository (Eigentümer/Name)',exact:true}).fill('st-rew/PRENEW');
    }
    if(action==='remove')await list.getByRole('button',{name:'Eintrag 1 entfernen',exact:true}).last().click();
    else await list.getByRole('textbox',{name:'1',exact:true}).fill(ext);
    await widget.getByRole('button',{name:'Änderungsvorschau erstellen',exact:true}).click();
    try { await widget.locator('#approve').waitFor(); }
    catch (error) { throw Error('Renderer preview '+action+': '+await widget.locator('#feedback').textContent()); }
    await effective(before,oldExt);
    await widget.locator('#approve').click();
    await widget.getByText('Einstellung aktiviert.',{exact:true}).waitFor();
    await effective(after,ext);
    console.log('PASS RENDERER '+action+' browser / CORS / personal approval / stored and read back');
  }
  assert.equal(await page.evaluate(p=>JSON.stringify(window.received).includes(p),personal),false);
  console.log('PASS no personal proof in host messages; MCP bearer rejected by personal endpoint');

  return true;
}finally{await browser.close();}
}
if(!await run()){
  console.log('Neutral loopback browser fixture hit local-network protection; repeat ONLY this fixture with Chromium LocalNetworkAccessChecks disabled. No product protection changed.');
  localNetwork=true;
  assert.equal(await run(),true);
}
