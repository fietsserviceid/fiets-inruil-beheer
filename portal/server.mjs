// Fiets Service ID — central administration, Node 22.13+.
// Run behind HTTPS. No real credentials or dealer records belong in this repository.
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHmac } from 'node:crypto';
import { readFileSync,existsSync,statSync } from 'node:fs';
import {decodeBase32,matchCounter,recoveryHash} from './mfa.mjs';
import {installBilling,billingService} from './billing.mjs';
import {actionCenter} from './action-center.mjs';
import {backupStatus} from './private-backup.mjs';
import {invoicePrint} from './invoice-print.mjs';
import {installMonitoring,monitoringService,readMonitoringPayload} from './monitoring.mjs';
const env=process.env, dev=env.DEV_HTTP==='1';
const origin=env.PORTAL_ORIGIN||'http://localhost:8787';
const calculatorOrigin=env.CALCULATOR_ORIGIN||'https://fietsinruil.fietsserviceid.nl';
if(!dev && !origin.startsWith('https://'))throw Error('PORTAL_ORIGIN must use HTTPS');
const pepper=env.LICENSE_PEPPER, passwordHash=env.ADMIN_PASSWORD_HASH;
if(!pepper||pepper.length<32||!passwordHash||!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash))throw Error('Set LICENSE_PEPPER and ADMIN_PASSWORD_HASH; see README.');
const totpSecret=env.ADMIN_TOTP_SECRET,recoveryPepper=env.MFA_RECOVERY_PEPPER,recoveryHashes=(env.MFA_RECOVERY_HASHES||'').split(',');
decodeBase32(totpSecret);
if(!recoveryPepper||recoveryPepper.length<32||recoveryHashes.length!==10||new Set(recoveryHashes).size!==10||recoveryHashes.some(h=>!/^[a-f0-9]{64}$/.test(h)))throw Error('Configureer MFA en herstelcodes vóór het starten');
process.umask(0o077);
if(!dev&&(!env.DB_PATH||!env.DB_PATH.startsWith('/')||(existsSync(env.DB_PATH)&&(statSync(env.DB_PATH).mode&0o077)!==0)))throw Error('Gebruik een privé DB_PATH met rechten 0600');
const db=new DatabaseSync(env.DB_PATH||'portal.sqlite');
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS dealers(id TEXT PRIMARY KEY,name TEXT NOT NULL,city TEXT NOT NULL,active INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS dealer_requests(id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','approved')), payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS licenses(id TEXT PRIMARY KEY,digest TEXT UNIQUE NOT NULL,dealer_id TEXT REFERENCES dealers(id),expires TEXT NOT NULL,active INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS trial_conversions(license_id TEXT PRIMARY KEY REFERENCES licenses(id),created_at TEXT NOT NULL,expires TEXT NOT NULL,price_cents INTEGER NOT NULL,terms TEXT NOT NULL,seen INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,license_id TEXT REFERENCES licenses(id),digest TEXT NOT NULL,last_seen TEXT NOT NULL,UNIQUE(license_id,digest));
CREATE TABLE IF NOT EXISTS brands(id TEXT PRIMARY KEY,type TEXT NOT NULL,name TEXT NOT NULL,factor REAL NOT NULL,risk REAL NOT NULL,source TEXT NOT NULL,UNIQUE(type,name COLLATE NOCASE));
CREATE TABLE IF NOT EXISTS proposals(id TEXT PRIMARY KEY,type TEXT NOT NULL,name TEXT NOT NULL,factor REAL NOT NULL,risk REAL NOT NULL,source TEXT NOT NULL,status TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notices(id TEXT PRIMARY KEY,title TEXT NOT NULL,body TEXT NOT NULL,published INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,at TEXT NOT NULL,action TEXT NOT NULL,detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,csrf TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mfa_state(id INTEGER PRIMARY KEY CHECK(id=1),config TEXT NOT NULL,last_counter INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mfa_recovery(digest TEXT PRIMARY KEY,used INTEGER NOT NULL);`);
// Add metadata columns without discarding existing prototype records.
for(const [table,column,definition] of [['dealers','legacy_ref','TEXT'],['dealers','email',"TEXT NOT NULL DEFAULT ''"],['licenses','issued_at','TEXT'],['trial_conversions','starts','TEXT'],['licenses','kind',"TEXT NOT NULL DEFAULT 'annual' CHECK(kind IN ('annual','trial'))"]]){
 if(!db.prepare('PRAGMA table_info('+table+')').all().some(c=>c.name===column))db.exec('ALTER TABLE '+table+' ADD COLUMN '+column+' '+definition);
}
const q=(sql,...args)=>db.prepare(sql).all(...args), one=(sql,...args)=>db.prepare(sql).get(...args), run=(sql,...args)=>db.prepare(sql).run(...args);
const uid=()=>randomBytes(16).toString('hex'), digest=(v)=>createHmac('sha256',pepper).update(v).digest('hex');
const now=()=>new Date().toISOString(), today=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day};
const types=['Ebike','Stadsfiets','Hybride','Racefiets','Kinderfiets','Gravelfiets','ATB','Bakfiets','Speedpedelec'];
function str(v,max=160){if(typeof v!=='string'||!v.trim()||v.trim().length>max)throw Error('Ongeldige invoer');return v.trim()}
function dealerEmail(v,required=false){
 if(v===undefined||v===null||v===''){if(required)throw Error('Ongeldig e-mailadres');return ''}
 if(typeof v!=='string')throw Error('Ongeldig e-mailadres');
 const email=v.trim();if(email.length>254||!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(email))throw Error('Ongeldig e-mailadres');
 return email;
}
function requestField(v,max,required=false){
 if(v===undefined||v===null)v='';
 if(typeof v!=='string'||v.length>max||/[\x00-\x1f\x7f]/.test(v)||required&&!v.trim())throw Error('Ongeldige aanvraaggegevens');
 return v.trim();
}
function requestPayload(b){
 if(!b||typeof b!=='object'||Array.isArray(b))throw Error('Ongeldige aanvraag');
 const kind=b.kind??'annual';if(!['trial','annual'].includes(kind))throw Error('Ongeldig licentietype');
 return {name:requestField(b.name,160,true),city:requestField(b.city,160,true),email:dealerEmail(requestField(b.email,254,true),true),kind};
}
function submitDealerRequest(b){
 if(b.website)throw Error('Ongeldige aanvraag');
 const p=requestPayload(b);
 const fingerprint=digest('dealer-request:'+JSON.stringify(p).toLowerCase());
 return tx(()=>{
  const existing=one("SELECT id,status FROM dealer_requests WHERE fingerprint=?",fingerprint);
  if(existing)return {ok:true,reference:existing.id};
  if(one("SELECT COUNT(*) AS n FROM dealer_requests WHERE status='pending'").n>=500)throw Error('Maximum openstaande aanvragen bereikt');
  const id='AAN-'+randomBytes(8).toString('hex').toUpperCase();
  run('INSERT INTO dealer_requests(id,fingerprint,created_at,status,payload) VALUES(?,?,?,?,?)',id,fingerprint,now(),'pending',JSON.stringify(p));
  record('dealer-request-created',id);
  return {ok:true,reference:id};
 });
}
function date(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)throw Error('Ongeldige datum');return v}
function factor(v){if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1.5)throw Error('Factor moet tussen 0 en 1,5 liggen');return v}
function risk(v){if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1)throw Error('Risicofactor moet tussen 0 en 1 liggen');return v}
function brand(b){if(!types.includes(b.type))throw Error('Ongeldig fietstype');return [b.type,str(b.name),factor(b.factor),risk(b.risk),str(b.source,1000)]}
function record(action,detail){run('INSERT INTO audit(at,action,detail) VALUES(?,?,?)',now(),action,detail)}
function tx(fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}}
const mfaConfig=digest('mfa-config:'+totpSecret+':'+recoveryHashes.join(','));
tx(()=>{
 const saved=one('SELECT config FROM mfa_state WHERE id=1');
 if(!saved||saved.config!==mfaConfig){
  run('DELETE FROM sessions');run('DELETE FROM mfa_recovery');
  for(const hash of recoveryHashes)run('INSERT INTO mfa_recovery VALUES(?,0)',hash);
  run('INSERT INTO mfa_state VALUES(1,?,-1) ON CONFLICT(id) DO UPDATE SET config=excluded.config,last_counter=-1',mfaConfig);
  record('mfa-configured','Nieuwe MFA-configuratie; sessies ingetrokken');
 }
});
function verifySecondFactor(b){
 if(b.method==='recovery'){
  if(typeof b.code!=='string'||!/^[A-Fa-f0-9]{32}$/.test(b.code.trim()))return false;
  return run('UPDATE mfa_recovery SET used=1 WHERE digest=? AND used=0',recoveryHash(recoveryPepper,b.code.trim().toUpperCase())).changes===1;
 }
 if(b.method!=='totp')return false;
 const counter=matchCounter(totpSecret,b.code);
 return counter!==null&&run('UPDATE mfa_state SET last_counter=? WHERE id=1 AND last_counter<?',counter,counter).changes===1;
}
function session(req){const raw=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('portal_session='))?.slice(15);return raw&&/^[a-f0-9]{64}$/.test(raw)?one('SELECT * FROM sessions WHERE id=? AND expires>?',digest('session:'+raw),Date.now()):null}
const cookies=(v,max)=>'portal_session='+v+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+max+(dev?'':'; Secure');
function reply(res,status,data,headers={}){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(JSON.stringify(data))}
async function body(req){if(!(req.headers['content-type']||'').startsWith('application/json'))throw Error('JSON vereist');let text='';for await(const chunk of req){text+=chunk;if(Buffer.byteLength(text)>65536)throw Error('Verzoek te groot')}const b=JSON.parse(text);if(!b||typeof b!=='object'||Array.isArray(b))throw Error('Ongeldig verzoek');return b}
const failures=new Map();
function limit(key,max,windowMs){const t=Date.now();let x=failures.get(key);if(!x||x.until<t)x={count:0,until:t+windowMs};x.count++;failures.set(key,x);return x.count<=max}
setInterval(()=>{for(const [k,v] of failures)if(v.until<Date.now())failures.delete(k);run('DELETE FROM sessions WHERE expires<?',Date.now())},60000).unref();
function state(){const data={billing:billing.state(),conversions:q('SELECT c.license_id,c.created_at,c.expires,c.price_cents,c.terms,c.seen,d.name AS dealer_name,d.email FROM trial_conversions c JOIN licenses l ON l.id=c.license_id JOIN dealers d ON d.id=l.dealer_id ORDER BY c.created_at DESC'),requests:q("SELECT id,created_at,payload FROM dealer_requests WHERE status='pending' ORDER BY created_at DESC").map(r=>({id:r.id,created_at:r.created_at,...requestPayload(JSON.parse(r.payload))})),dealers:q('SELECT id,name,city,active,legacy_ref,email FROM dealers ORDER BY name'),licenses:q('SELECT id,dealer_id,expires,active,issued_at,kind FROM licenses ORDER BY expires'),devices:q('SELECT id,license_id,last_seen FROM devices ORDER BY last_seen DESC'),brands:q('SELECT * FROM brands ORDER BY type,name'),proposals:q('SELECT * FROM proposals ORDER BY rowid DESC'),notices:q('SELECT * FROM notices ORDER BY rowid DESC'),audit:q('SELECT at,action,detail FROM audit ORDER BY id DESC LIMIT 200')};return {...data,action_center:actionCenter(data,today()),backup:backupStatus(env)}}
function addDays(day,days){const d=new Date(date(day)+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)}
function yearEnd(start){const d=new Date(date(start)+'T12:00:00Z'),month=d.getUTCMonth();d.setUTCFullYear(d.getUTCFullYear()+1);if(d.getUTCMonth()!==month)d.setUTCDate(0);return addDays(d.toISOString().slice(0,10),-1)}
installMonitoring(db);
const monitoring=monitoringService(db,{enabled:env.MONITORING_ENABLED==='1',today});
setInterval(()=>{try{monitoring.cleanup()}catch{}},3600000).unref();
installBilling(db);
const billing=billingService(db,{uid,now,today,date,yearEnd,addDays,record});
function issueLicense(dealer,expires,kind='annual'){
 if(!dealer?.active)throw Error('Kies een actieve dealer');
 if(!['annual','trial'].includes(kind))throw Error('Ongeldig licentietype');
 const exp=kind==='trial'?addDays(today(),6):date(expires);if(exp<today())throw Error('Vervaldatum ligt in het verleden');
 if(kind==='trial'&&one('SELECT id FROM licenses WHERE dealer_id=?',dealer.id))throw Error('Ongeldig: deze dealer heeft al een licentie gehad');
 const code='FSI-'+randomBytes(18).toString('hex').toUpperCase(),key=uid();
 run('INSERT INTO licenses(id,digest,dealer_id,expires,active,issued_at,kind) VALUES(?,?,?,?,1,?,?)',key,digest('code:'+code),dealer.id,exp,today(),kind);
 record('license-create',key);
 // Return the plaintext code only for this issuance response. Never persist it in logs or SQLite.
 return {ok:true,code,issued:{dealer_name:dealer.name,email:dealer.email||'',expires:exp,kind}};
}
function action(b){return tx(()=>{
 let result={ok:true}; const a=b.action,id=b.id;
 if(typeof a==='string'&&a.startsWith('billing-'))return billing.action(b);
 switch(a){
 case 'dealer-request-reject':{
  const requestId=str(b.id);if(!one("SELECT id FROM dealer_requests WHERE id=? AND status='pending'",requestId))throw Error('Aanvraag onbekend');
  run('DELETE FROM dealer_requests WHERE id=?',requestId);record(a,requestId);break
 }
 case 'dealer-request-approve':{
  const requestId=str(b.id),r=one("SELECT payload FROM dealer_requests WHERE id=? AND status='pending'",requestId);
  if(!r)throw Error('Aanvraag onbekend of al behandeld');
  const p=requestPayload(b),key=uid();
  if(one('SELECT id FROM dealers WHERE lower(email)=lower(?) AND email<>\'\'',p.email))throw Error('Deze dealer bestaat al; controleer de administratie');
  run('INSERT INTO dealers(id,name,city,active,email) VALUES(?,?,?,1,?)',key,p.name,p.city,p.email);
  record('dealer-save',key);
  result=issueLicense({id:key,name:p.name,email:p.email,active:1},b.expires,b.kind);
  run("UPDATE dealer_requests SET status='approved',payload='{}' WHERE id=?",requestId);
  record(a,requestId);break
 }
 case 'dealer-save':{
  const name=str(b.name),city=typeof b.city==='string'?b.city.trim().slice(0,160):'',key=id?str(id):uid();
  const old=id?one('SELECT email FROM dealers WHERE id=?',key):null;
  const email=Object.hasOwn(b,'email')?dealerEmail(b.email):old?.email||'';
  run('INSERT INTO dealers(id,name,city,active,email) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,city=excluded.city,active=excluded.active,email=excluded.email',key,name,city,b.active===false?0:1,email);
record(a,key);break
 }
 case 'dealer-create-with-license':{
  if(id)throw Error('Ongeldige actie voor bestaande dealer');
  const name=str(b.name),city=typeof b.city==='string'?b.city.trim().slice(0,160):'',email=dealerEmail(b.email,true),key=uid();
  run('INSERT INTO dealers(id,name,city,active,email) VALUES(?,?,?,1,?)',key,name,city,email);record('dealer-save',key);
  result=issueLicense({id:key,name,email,active:1},b.expires,b.kind);break
 }
 case 'license-create':{const dealer=one('SELECT id,name,email,active FROM dealers WHERE id=? AND active=1',str(b.dealer_id));result=issueLicense(dealer,b.expires,b.kind);break}
 case 'license-save':{
  const l=one('SELECT id,kind,expires FROM licenses WHERE id=?',str(id));if(!l)throw Error('Licentie onbekend');
  if(l.kind==='trial'&&(date(b.expires)!==l.expires||b.active!==false))throw Error('Ongeldig: een proeflicentie kan alleen worden gestopt of handmatig omgezet');
  run('UPDATE licenses SET expires=?,active=? WHERE id=?',date(b.expires),b.active===false?0:1,id);record(a,id);break
 }
 case 'conversion-seen':{if(!one('SELECT license_id FROM trial_conversions WHERE license_id=?',str(id)))throw Error('Melding onbekend');run('UPDATE trial_conversions SET seen=1 WHERE license_id=?',id);record(a,id);break}
 case 'license-convert-trial':{
  const l=one('SELECT l.id,l.kind,l.expires,d.active AS dealer_active FROM licenses l JOIN dealers d ON d.id=l.dealer_id WHERE l.id=?',str(id));
  if(!l||l.kind!=='trial')throw Error('Ongeldige proeflicentie');
  if(!l.dealer_active)throw Error('Kies een actieve dealer');
  const start=l.expires>=today()?addDays(l.expires,1):today(),exp=yearEnd(start);
  // Only metadata changes. The installation-code digest and device registrations stay untouched.
  run("UPDATE licenses SET kind='annual',expires=?,active=1 WHERE id=?",exp,id);record(a,id);result={ok:true,expires:exp};break
 }
 case 'device-revoke':{if(!one('SELECT id FROM devices WHERE id=?',str(id)))throw Error('Apparaat onbekend');run('DELETE FROM devices WHERE id=?',id);record(a,id);break}
 case 'brand-save':{const v=brand(b),key=id?str(id):uid();run('INSERT INTO brands VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET type=excluded.type,name=excluded.name,factor=excluded.factor,risk=excluded.risk,source=excluded.source',key,...v);record(a,key);break}
 case 'proposal-create':{const v=brand(b),key=uid();run('INSERT INTO proposals VALUES(?,?,?,?,?,?,?)',key,...v,'open');record(a,key);break}
 case 'proposal-approve':{const p=one("SELECT * FROM proposals WHERE id=? AND status='open'",str(id));if(!p)throw Error('Voorstel niet beschikbaar');run('INSERT INTO brands VALUES(?,?,?,?,?,?) ON CONFLICT(type,name) DO UPDATE SET factor=excluded.factor,risk=excluded.risk,source=excluded.source',uid(),p.type,p.name,p.factor,p.risk,p.source);run("UPDATE proposals SET status='goedgekeurd' WHERE id=?",id);record(a,id);break}
 case 'proposal-reject':{run("UPDATE proposals SET status='afgewezen' WHERE id=? AND status='open'",str(id));record(a,id);break}
 case 'notice-save':{const key=id?str(id):uid();const existing=one('SELECT published FROM notices WHERE id=?',key);if(existing?.published)throw Error('Maak voor een nieuwe publicatie een nieuw bericht');run('INSERT INTO notices VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,body=excluded.body,published=excluded.published',key,str(b.title),str(b.body,4000),b.published===true?1:0);record(a,key);break}
 default:throw Error('Onbekende actie');
 }return result;
})}
function checkLicense(b){return tx(()=>{const code=str(b.code,200),device=str(b.device,200);const l=one('SELECT l.id,l.active,l.expires,l.kind,d.name,d.active AS dealer_active FROM licenses l JOIN dealers d ON d.id=l.dealer_id WHERE l.digest=?',digest('code:'+code));if(!l||!l.active||!l.dealer_active)return {valid:false,reason:'Ongeldig, geblokkeerd of verlopen'};const dd=digest('device:'+l.id+':'+device),existing=one('SELECT id FROM devices WHERE license_id=? AND digest=?',l.id,dd);if(l.expires<today())return {valid:false,reason:'Licentie verlopen',...(l.kind==='trial'&&existing?{trial_convertible:true,expires:l.expires,kind:'trial'}:{})};if(!existing&&one('SELECT count(*) AS n FROM devices WHERE license_id=?',l.id).n>=10)return {valid:false,reason:'Maximum 10 registraties bereikt'};if(existing)run('UPDATE devices SET last_seen=? WHERE id=?',now(),existing.id);else run('INSERT INTO devices VALUES(?,?,?,?)',uid(),l.id,dd,now());return {valid:true,expires:l.expires,dealer:l.name,kind:l.kind}})}
const TRIAL_OFFER={price_cents:9900,terms:'fsi-annual-99-ex-vat-manual-renewal-v1'};
function convertDealerTrial(b){
 if(b.accept!==true||b.price_cents!==TRIAL_OFFER.price_cents||b.terms!==TRIAL_OFFER.terms)throw Error('Ongeldige bevestiging van jaarlicentie');
 return tx(()=>{
  const code=str(b.code,200),device=str(b.device,200);
  const l=one('SELECT l.id,l.kind,l.active,l.expires,d.active AS dealer_active FROM licenses l JOIN dealers d ON d.id=l.dealer_id WHERE l.digest=?',digest('code:'+code));
  if(!l||!l.active||!l.dealer_active||!one('SELECT id FROM devices WHERE license_id=? AND digest=?',l.id,digest('device:'+l.id+':'+device)))throw Error('Ongeldige of niet geregistreerde licentie');
  const previous=one('SELECT expires FROM trial_conversions WHERE license_id=?',l.id);
  if(previous&&l.kind==='annual')return {ok:true,kind:'annual',expires:l.expires,already:true};
  if(l.kind!=='trial')throw Error('Ongeldige proeflicentie');
  // A registered dealer may convert an expired trial, but never a blocked trial.
  const start=l.expires>=today()?addDays(l.expires,1):today(),exp=yearEnd(start);
  run("UPDATE licenses SET kind='annual',expires=? WHERE id=?",exp,l.id);
  run('INSERT INTO trial_conversions(license_id,created_at,expires,price_cents,terms,starts) VALUES(?,?,?,?,?,?)',l.id,now(),exp,TRIAL_OFFER.price_cents,TRIAL_OFFER.terms,start);
  record('dealer-trial-converted',l.id);
  return {ok:true,kind:'annual',expires:exp};
 });
}

if(env.IMPORT_BRANDS==='1'&&!one('SELECT id FROM brands LIMIT 1')){
  const seed=JSON.parse(readFileSync(new URL('./brands.seed.json',import.meta.url),'utf8'));
  tx(()=>{for(const b of seed)run('INSERT OR IGNORE INTO brands VALUES(?,?,?,?,?,?)',uid(),...brand(b));record('brand-import','Bestaande calculatorfactoren; geen nieuwe marktvalidatie')});
}
const html=readFileSync(new URL('./index.html',import.meta.url));
const invoiceLogoURL=new URL('../docs/logo.png',import.meta.url);
const invoiceLogo=existsSync(invoiceLogoURL)?'data:image/png;base64,'+readFileSync(invoiceLogoURL).toString('base64'):'';
const server=http.createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname, method=req.method, ip=req.socket.remoteAddress||'unknown';
 const cors=req.headers.origin===calculatorOrigin?{'Access-Control-Allow-Origin':calculatorOrigin,'Vary':'Origin'}:{};
 try{
 if((path==='/api/license/check'||path==='/api/dealer/request'||path==='/api/license/convert-trial')&&method==='OPTIONS'){if(!cors['Access-Control-Allow-Origin'])return reply(res,403,{error:'Origin'});res.writeHead(204,{...cors,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type'});return res.end()}
 if(path==='/api/monitoring/count'&&method==='POST'){
  if(req.headers.origin!==calculatorOrigin)return reply(res,403,{error:'Origin'});
  if(!monitoring.enabled)return reply(res,503,{error:'Statistieken uitgeschakeld'},cors);
  if(req.headers['sec-gpc']==='1'||req.headers.dnt==='1'){res.writeHead(204,{'Cache-Control':'no-store',...cors});return res.end()}
  const status=monitoring.accept(await readMonitoringPayload(req));
  if(status===200){res.writeHead(204,{'Cache-Control':'no-store',...cors});return res.end()}
  return reply(res,status,{error:'Telling niet verwerkt'},cors);
 }
 if(path==='/api/dealer/request'&&method==='POST'){
  if(req.headers.origin!==calculatorOrigin)return reply(res,403,{error:'Origin'});
  if(!limit('dealer-request:'+ip,6,3600000)||!limit('dealer-request-global',80,86400000))return reply(res,429,{error:'Te veel verzoeken'},cors);
  return reply(res,200,submitDealerRequest(await body(req)),cors);
 }
 if(path==='/api/license/convert-trial'&&method==='POST'){
  if(req.headers.origin!==calculatorOrigin)return reply(res,403,{error:'Origin'});
  if(!limit('trial-convert:'+ip,15,60000)||!limit('trial-convert-global',100,60000))return reply(res,429,{error:'Te veel verzoeken'},cors);
  return reply(res,200,convertDealerTrial(await body(req)),cors);
 }
 if(path==='/api/license/check'&&method==='POST'){if(req.headers.origin&&req.headers.origin!==calculatorOrigin)return reply(res,403,{error:'Origin'});if(!limit('license:'+ip,120,60000))return reply(res,429,{error:'Te veel verzoeken'},cors);return reply(res,200,checkLicense(await body(req)),cors)}
 if(method==='GET'&&path==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',...(!dev?{'Strict-Transport-Security':'max-age=31536000'}:{}),'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});return res.end(html)}
 if(method==='POST'&&req.headers.origin!==origin)return reply(res,403,{error:'Origin geweigerd'});
 if(path==='/api/login'&&method==='POST'){
  if(!limit('login:'+ip,8,900000)||!limit('admin-login-global',20,900000))return reply(res,429,{error:'Probeer later opnieuw'});
  const b=await body(req),[salt,hash]=passwordHash.split(':');
  const actual=scryptSync(typeof b.password==='string'?b.password.slice(0,1024):'',Buffer.from(salt,'hex'),64);
  if(!timingSafeEqual(actual,Buffer.from(hash,'hex')))return reply(res,401,{error:'Ongeldige aanmelding'});
  const login=tx(()=>{if(!verifySecondFactor(b))return null;const raw=randomBytes(32).toString('hex'),csrf=uid();run('INSERT INTO sessions VALUES(?,?,?)',digest('session:'+raw),csrf,Date.now()+28800000);record('admin-login',b.method==='recovery'?'Herstelcode gebruikt':'TOTP bevestigd');return {raw,csrf}});
  if(!login)return reply(res,401,{error:'Ongeldige aanmelding'});
  failures.delete('login:'+ip);failures.delete('admin-login-global');
  return reply(res,200,{csrf:login.csrf},{'Set-Cookie':cookies(login.raw,28800)})
 }
 const sess=session(req);if(!sess)return reply(res,401,{error:'Aanmelden vereist'});
 if(method==='GET'&&path==='/api/monitoring')return reply(res,200,monitoring.snapshot());
 if(method==='GET'&&/^\/api\/billing\/print\/[a-f0-9]{32}$/.test(path)){
  const snapshot=billing.reviewSnapshot(path.split('/').at(-1));
  if(!snapshot)return reply(res,404,{error:'Gecontroleerd concept niet gevonden'});
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"});
  return res.end(invoicePrint(snapshot,invoiceLogo));
 }
 if(method==='GET'&&/^\/api\/billing\/test-xml\/[a-f0-9]{32}$/.test(path)){
  const doc=billing.testDocument(path.split('/').at(-1));if(!doc)return reply(res,404,{error:'Testdocument niet gevonden of controle ingetrokken'});
  res.writeHead(200,{'Content-Type':'application/xml; charset=utf-8','Content-Disposition':'attachment; filename="'+doc.test_number+'.xml"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"});
  return res.end(doc.xml);
 }
 if(method==='GET'&&path==='/api/state')return reply(res,200,{csrf:sess.csrf,...state()});
 if(method==='POST'&&req.headers['x-csrf-token']!==sess.csrf)return reply(res,403,{error:'Ongeldige sessie'});
 if(method==='POST'&&path==='/api/logout'){run('DELETE FROM sessions WHERE id=?',sess.id);return reply(res,200,{ok:true},{'Set-Cookie':cookies('',0)})}
 if(method==='POST'&&path==='/api/action')return reply(res,200,action(await body(req)));
 return reply(res,404,{error:'Niet gevonden'});
 }catch(e){const duplicate=String(e.message).includes('UNIQUE constraint failed');const known=/Ongeldig|Ongeldige|Kies |Maximum|onbekend|verleden|Voorstel|Maak voor|Onbekende|JSON vereist|Verzoek te groot|Factor moet|Risicofactor moet/.test(e.message);return reply(res,duplicate?409:known?400:500,{error:duplicate?'Deze vermelding bestaat al':known?e.message:'Verzoek kon niet worden verwerkt'},cors)}
});
server.listen(Number(env.PORT||8787),env.HOST||'127.0.0.1',()=>console.log('Fiets Service ID beheer luistert op '+origin));
