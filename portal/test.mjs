// Run with: node --test test.mjs (Node 22.13+).
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,scryptSync} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {generateMfa,totp} from './mfa.mjs';
test('admin, licenses, devices, market proposals and notices',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'fsi-test-')),salt=randomBytes(16),password=randomBytes(20).toString('hex'),origin='http://127.0.0.1:18787';
 const recoveryPepper=randomBytes(32).toString('hex'),mfa=generateMfa(recoveryPepper);
 const proc=spawn(process.execPath,[new URL('./server.mjs',import.meta.url).pathname],{env:{...process.env,DEV_HTTP:'1',PORT:'18787',HOST:'127.0.0.1',PORTAL_ORIGIN:origin,DB_PATH:join(dir,'test.sqlite'),IMPORT_BRANDS:'1',ADMIN_TOTP_SECRET:mfa.secret,MFA_RECOVERY_PEPPER:recoveryPepper,MFA_RECOVERY_HASHES:mfa.hashes.join(','),LICENSE_PEPPER:randomBytes(32).toString('hex'),ADMIN_PASSWORD_HASH:salt.toString('hex')+':'+scryptSync(password,salt,64).toString('hex')},stdio:'pipe'});
 t.after(async()=>{proc.kill();await new Promise(r=>proc.exitCode!==null||proc.signalCode!==null?r():proc.once('exit',r));rmSync(dir,{recursive:true,force:true})});
 for(let i=0;i<60;i++){try{if((await fetch(origin)).ok)break}catch{}await delay(100)}
 let cookie='',csrf='';
 async function call(path,body,auth=true,override={}){const headers={...(auth?{Cookie:cookie,'X-CSRF-Token':csrf}:{}),...(body===undefined?{}:{'Content-Type':'application/json',Origin:origin}),...override};const r=await fetch(origin+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,headers:r.headers,data:await r.json()}}
 assert.equal((await call('/api/state',undefined,false)).status,401);
 assert.equal((await call('/api/login',{password},false)).status,401);
 const counter=Math.floor(Date.now()/30000),code=totp(mfa.secret,counter);
 assert.equal((await call('/api/login',{password:'wrong',method:'totp',code},false)).status,401);
 const login=await call('/api/login',{password,method:'totp',code},false);assert.equal(login.status,200);cookie=login.headers.get('set-cookie').split(';')[0];csrf=login.data.csrf;
 assert.equal((await call('/api/login',{password,method:'totp',code},false)).status,401);
 const recovery=await call('/api/login',{password,method:'recovery',code:mfa.codes[0]},false);assert.equal(recovery.status,200);
 assert.equal((await call('/api/login',{password,method:'recovery',code:mfa.codes[0]},false)).status,401);
 assert.equal((await call('/api/action',{action:'dealer-save',name:'Test'},true,{'X-CSRF-Token':'wrong'})).status,403);
 assert.equal((await call('/api/action',{action:'dealer-save',name:'Test'},true,{Origin:'https://example.invalid'})).status,403);
 const a=async b=>{const r=await call('/api/action',b);assert.equal(r.status,200,JSON.stringify(r.data));return r.data};
 await a({action:'dealer-save',name:'Testdealer',city:'Teststad',active:true});
 let s=(await call('/api/state')).data;assert.ok(s.brands.length>=250);
 const dealer_id=s.dealers[0].id,expires='2099-12-31';
 const l=await a({action:'license-create',dealer_id,expires});
 assert.match(l.code,/^FSI-/);
 s=(await call('/api/state')).data;const id=s.licenses[0].id;assert.ok(!JSON.stringify(s).includes(l.code));assert.ok(!('digest' in s.licenses[0]));
 const check=async device=>(await call('/api/license/check',{code:l.code,device},false,{Origin:'https://fietsinruil.fietsserviceid.nl'})).data;
 for(let i=0;i<10;i++)assert.equal((await check('test-device-'+i)).valid,true);
 assert.equal((await check('test-device-10')).valid,false);
 assert.equal((await check('test-device-0')).valid,true);
 await a({action:'license-save',id,expires:'2099-12-30',active:true});assert.equal((await check('test-device-0')).expires,'2099-12-30');
 await a({action:'license-save',id,expires,active:false});assert.equal((await check('test-device-0')).valid,false);
 await a({action:'proposal-create',type:'Ebike',name:'Testmerk',factor:.8,risk:.9,source:'Testbron'});
 s=(await call('/api/state')).data;await a({action:'proposal-approve',id:s.proposals[0].id});s=(await call('/api/state')).data;assert.ok(s.brands.some(x=>x.name==='Testmerk'&&x.risk===.9));
 await a({action:'notice-save',title:'Testbericht',body:'Test',published:true});s=(await call('/api/state')).data;assert.equal(s.notices[0].published,1);assert.ok(s.audit.length>0);
 await call('/api/logout',{});assert.equal((await call('/api/state')).status,401);
});
