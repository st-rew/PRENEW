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
}finally{await browser.close();}
