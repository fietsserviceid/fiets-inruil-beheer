// Browser test against an isolated loopback server and fictitious records only.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,scryptSync} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {generateMfa} from './mfa.mjs';
import {chromium} from 'playwright';
const dir=mkdtempSync(join(tmpdir(),'fsi-billing-browser-')),salt=randomBytes(16),password=randomBytes(20).toString('hex'),origin='http://127.0.0.1:18788';
const recoveryPepper=randomBytes(32).toString('hex'),mfa=generateMfa(recoveryPepper);
const proc=spawn(process.execPath,[new URL('./server.mjs',import.meta.url).pathname],{env:{...process.env,DEV_HTTP:'1',PORT:'18788',HOST:'127.0.0.1',PORTAL_ORIGIN:origin,DB_PATH:join(dir,'test.sqlite'),IMPORT_BRANDS:'0',ADMIN_TOTP_SECRET:mfa.secret,MFA_RECOVERY_PEPPER:recoveryPepper,MFA_RECOVERY_HASHES:mfa.hashes.join(','),LICENSE_PEPPER:randomBytes(32).toString('hex'),ADMIN_PASSWORD_HASH:salt.toString('hex')+':'+scryptSync(password,salt,64).toString('hex')},stdio:'pipe'});
let browser;
try{
 let started=false;for(let i=0;i<80;i++){try{if((await fetch(origin)).ok){started=true;break}}catch{}await delay(100)}
 assert.ok(started,'Testserver niet gestart');
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext({locale:'nl-NL',timezoneId:'Europe/Amsterdam',viewport:{width:1440,height:950},serviceWorkers:'block'});
 await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const button=name=>page.getByRole('button',{name,exact:true});
 const field=name=>page.locator('#editor [name="'+name+'"]');
 const nav=async name=>{await page.locator('#nav button').filter({hasText:name}).click();await page.locator('#pageTitle').waitFor({state:'visible'})};
 const save=async()=>{await page.locator('#saveEdit').click();await page.locator('#editor').waitFor({state:'hidden',timeout:10000})};
 await page.goto(origin);
 await page.locator('#login').waitFor({state:'visible'});
 await page.locator('[name=password]').fill(password);await page.locator('#mfaMethod').selectOption('recovery');await page.locator('#mfaCode').fill(mfa.codes[0]);await button('Aanmelden').click();
 await page.locator('#layout').waitFor({state:'visible'});
 await nav('Dealers');await button('+ Alleen dealer').click();await field('name').fill('Fictieve browserdealer');await field('city').fill('Teststad');await field('email').fill('browser@example.invalid');await save();
 await nav('Servicepakketten');assert.equal(await page.locator('#content tbody tr').count(),5);
 assert.ok((await page.locator('#content').innerText()).includes('Starly-dealers'));
 await nav('Abonnementen');await button('+ Conceptabonnement').click();await field('plan_id').selectOption('intro');await field('start').fill('2027-01-01');await field('reviewed').check();await save();
 assert.ok((await page.locator('#content').innerText()).includes('295,00'));
 await nav('Facturatie & Exact');assert.ok((await page.locator('#content').innerText()).includes('Gegevens ontbreken'));
 await button('Factuurinstellingen').click();
 for(const [k,v] of Object.entries({seller_name:'Fictieve leverancier',address:'Teststraat 1',postcode:'1234 AB',city:'Teststad',kvk:'12345678',vat_id:'NL123456789B01',iban:'NL91ABNA0417164300'}))await field(k).fill(v);
 await save();
 await button('Factuurgegevens').click();await field('address').fill('Voorbeeldstraat 1');await field('postcode').fill('1234 AB');await save();
 assert.ok((await page.locator('#content').innerText()).includes('Te controleren'));
 await button('Bekijken').click();await page.locator('dialog[open]').getByText('CONCEPT – geen definitieve factuur').waitFor();await page.locator('dialog[open]').getByRole('button',{name:'Sluiten',exact:true}).click();
 page.once('dialog',d=>d.accept());await button('Controleren').click();await page.getByText('Gecontroleerd concept',{exact:true}).waitFor();
 assert.ok((await page.locator('#content').innerText()).includes('356,95'));
 assert.equal(await button('Privé JSON').count(),1);
 const popupPromise=context.waitForEvent('page');await button('Afdrukken / PDF').click();const popup=await popupPromise;await popup.getByRole('heading',{name:'FACTUURCONCEPT'}).waitFor();
 assert.ok((await popup.locator('body').innerText()).includes('356,95'));
 assert.ok((await popup.locator('body').innerText()).includes('Servicepakket inclusief inruilcalculator'));
 const pdf=await popup.pdf({format:'A4',printBackground:true,preferCSSPageSize:true});assert.ok(pdf.subarray(0,4).toString()==='%PDF');await popup.close();
 await button('Exact-instellingen').click();await field('exact_journal').fill('TEST');await save();assert.ok((await page.locator('#content').innerText()).includes('Wacht op bevestiging accountant'));
 await page.setViewportSize({width:390,height:844});await nav('Servicepakketten');assert.equal(await page.locator('#content tbody tr').count(),5);
 assert.deepEqual(errors,[]);
 console.log('Browsercontrole geslaagd: aanmelding, servicepakketten, abonnement, factuurinstellingen, conceptcontrole en Exact-voorbereiding.');
}finally{
 if(browser)await browser.close();
 proc.kill();await new Promise(r=>proc.exitCode!==null||proc.signalCode!==null?r():proc.once('exit',r));
 rmSync(dir,{recursive:true,force:true});
}
