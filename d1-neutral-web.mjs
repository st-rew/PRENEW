// Neutral isolated browser test. No production service or private repository is contacted.
import { chromium } from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const url='https://localhost:8443';
const file='/tmp/d1-browser/pixplanis-private/context/CONTEXT.md';
const config=()=>JSON.parse(fs.readFileSync(file,'utf8').match(/\x60{3}json\r?\n([\s\S]*?)\r?\n\x60{3}/)[1]);
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox']});
const ctx=await browser.newContext({ignoreHTTPSErrors:true,httpCredentials:{username:'neutral',password:'neutral-test-only',origin:url}});
const page=await ctx.newPage();
page.setDefaultTimeout(25000);
const verify=(n,ext)=>{
  const s=config().github.sources;
  assert.equal(s.length,n);
  if(n){assert.equal(s[0].repository_full_name,'st-rew/PRENEW');assert.equal(s[0].repository_id,1459257567);assert.equal(s[0].extensions[0],ext);}
};
try{
  for(const [action,ext,before,after,oldExt] of [['add','d1neutral',0,1,null],['edit','d1other',1,1,'d1neutral'],['remove',null,1,0,'d1other']]){
    await page.goto(url+'/settings.php');
    await page.locator('#settings-area').selectOption('github');
    const list=page.locator('#settings-fields').getByText('GitHub-Quellen',{exact:true}).locator('..');
    if(action==='add'){
      await list.getByRole('button',{name:'Eintrag hinzufügen',exact:true}).first().click();
      await list.getByRole('textbox',{name:'Repository (Eigentümer/Name)',exact:true}).fill('st-rew/PRENEW');
    }
    if(action==='remove')await list.getByRole('button',{name:'Eintrag 1 entfernen',exact:true}).last().click();
    else await list.getByRole('textbox',{name:'1',exact:true}).fill(ext);
    await page.locator('#settings-preview').click();
    await page.waitForLoadState('domcontentloaded');
    const alert=await page.locator('[role=alert]').allTextContents();
    if(alert.length)throw Error('Web preview: '+alert.join(' | '));
    await page.locator('button[name=action][value=approve]').waitFor();
    verify(before,oldExt);
    await page.locator('button[name=action][value=approve]').click();
    await page.getByText('Die dargestellte Einstellung wurde aktiviert.',{exact:true}).waitFor();
    verify(after,ext);
    console.log('PASS WEB '+action+' preview unchanged / personal approval / stored Markdown');
  }
  await page.locator('summary').filter({hasText:'Maßgebliche Markdown-Konfiguration anzeigen'}).click();
  assert.equal(await page.locator('#settings-markdown').textContent(),fs.readFileSync(file,'utf8'));
  await page.locator('#copy-markdown').click();
  await page.waitForFunction(()=>document.querySelector('#copy-feedback').textContent.length>0);
  console.log('PASS WEB complete Markdown view and clipboard handler');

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
  for(const [action,ext,before,after,oldExt] of [['add','d1neutral',0,1,null],['edit','d1other',1,1,'d1neutral'],['remove',null,1,0,'d1other']]){
    const v=(await view()).structuredContent;
    if(action==='add')v.value.sources.push({repository_id:null,repository_full_name:'st-rew/PRENEW',key:'',branch:'',directory:'',extensions:[ext]});
    else if(action==='edit')v.value.sources[0].extensions=[ext];
    else v.value.sources=[];
    const p=(await rpc('tools/call',{name:'context_settings_prepare',arguments:{role:'Neutral',area:'github',area_json:JSON.stringify(v.value),version:v.version}})).structuredContent;
    assert.equal(p.state,'awaiting_personal_decision');
    await effective(before,oldExt);
    const response=await page.goto(p.personal_url);
    const warning=await page.locator('[role=alert]').allTextContents();
    assert.equal(response.status(),200,warning.join(' | '));
    assert.equal(warning.length,0,warning.join(' | '));
    await page.locator('button[name=action][value=approve]').click();
    await page.getByText('Die dargestellte Einstellung wurde aktiviert.',{exact:true}).waitFor();
    await effective(after,ext);
    console.log('PASS MCP '+action+' read / proposal / personal web approval / stored and read back');
  }

  const beforeStatus=(await rpc('tools/call',{name:'context_settings_view',arguments:{area:'access_status'}})).structuredContent.value;
  assert.equal(beforeStatus.oauth_revoke_all.active,true);
  assert.equal(beforeStatus.renderer.active,false);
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
    await widget.locator('#form select').first().waitFor();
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
}finally{await browser.close();}
