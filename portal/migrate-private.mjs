// Offline, private migration. No network, no public repository writes, no raw codes in SQLite or logs.
import {DatabaseSync} from 'node:sqlite';
import {createHmac,randomBytes} from 'node:crypto';
import {readFileSync,statSync,realpathSync} from 'node:fs';
import {resolve,dirname,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v===v.trim()&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v);
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const hash=(p,v)=>createHmac('sha256',p).update('code:'+v).digest('hex');
const uid=()=>randomBytes(16).toString('hex');
export function planMigration(input,pepper){
 if(typeof pepper!=='string'||pepper.length<32)throw Error('LICENSE_PEPPER ontbreekt');
 if(input?.schema!=='fsi-private-migration-v1'||!Array.isArray(input.dealers)||!Array.isArray(input.licenses)||!input.dealers.length||input.dealers.length>10000||input.licenses.length>50000)throw Error('Ongeldig migratiebestand');
 const dealers=[],licenses=[],errors=[],refs=new Set(),mapping=new Map(),codes=new Set();
 for(const [i,d] of input.dealers.entries()){
  if(!d||!text(d.ref,160)||!text(d.name,160)||typeof d.city!=='string'||d.city.length>160||typeof d.active!=='boolean'||refs.has(d.ref)){errors.push({kind:'dealer',row:i+1,reason:'Ongeldige of dubbele dealerreferentie'});continue}
  refs.add(d.ref);const id=uid();mapping.set(d.ref,id);dealers.push({id,ref:d.ref,name:d.name,city:d.city.trim(),active:d.active?1:0});
 }
 for(const [i,l] of input.licenses.entries()){
  if(!l||!text(l.code,200)||!mapping.has(l.dealer_ref)||typeof l.active!=='boolean'||!date(l.expires)||!(l.issued_at===null||date(l.issued_at))){errors.push({kind:'license',row:i+1,reason:'Code, koppeling, status of bevestigde datum ontbreekt of is ongeldig'});continue}
  const digest=hash(pepper,l.code);
  if(codes.has(digest)){errors.push({kind:'license',row:i+1,reason:'Dubbele licentie'});continue}
  codes.add(digest);
  licenses.push({id:uid(),digest,dealer_id:mapping.get(l.dealer_ref),expires:l.expires,active:l.active?1:0,issued_at:l.issued_at});
 }
 return {dealers,licenses,errors,summary:{dealers:dealers.length,licenses:licenses.length,blocked:licenses.filter(x=>!x.active).length,errors:errors.length}};
}
export function applyMigration(db,plan){
 if(plan.errors.length)throw Error('Migratie geblokkeerd: corrigeer alle bronregels');
 db.exec('BEGIN IMMEDIATE');
 try{
  if(db.prepare('SELECT count(*) AS n FROM dealers').get().n||db.prepare('SELECT count(*) AS n FROM licenses').get().n)throw Error('Doeldatabase bevat al administratie; geen overschrijving toegestaan');
  const dealer=db.prepare('INSERT INTO dealers(id,name,city,active,legacy_ref) VALUES(?,?,?,?,?)'),license=db.prepare('INSERT INTO licenses(id,digest,dealer_id,expires,active,issued_at) VALUES(?,?,?,?,?,?)');
  for(const d of plan.dealers)dealer.run(d.id,d.name,d.city,d.active,d.ref);
  for(const l of plan.licenses)license.run(l.id,l.digest,l.dealer_id,l.expires,l.active,l.issued_at);
  db.prepare('INSERT INTO audit(at,action,detail) VALUES(?,?,?)').run(new Date().toISOString(),'private-migration',JSON.stringify(plan.summary));
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const [file,mode]=process.argv.slice(2);if(!file||!['--check','--apply'].includes(mode))throw Error('Gebruik: node migrate-private.mjs privébestand --check|--apply');
  const source=realpathSync(file),repo=resolve(dirname(fileURLToPath(import.meta.url)),'..');
  if(source===repo||source.startsWith(repo+sep)||statSync(source).size>20*1024*1024||(statSync(source).mode&0o077)!==0)throw Error('Gebruik een privébestand buiten de repository, rechten 0600');
  const plan=planMigration(JSON.parse(readFileSync(source,'utf8')),process.env.LICENSE_PEPPER);
  console.log(JSON.stringify({summary:plan.summary,errors:plan.errors},null,2));
  if(plan.errors.length)process.exitCode=1;
  else if(mode==='--apply'){
   if(process.env.MIGRATION_APPROVED!=='YES'||!process.env.DB_PATH||process.env.LEGACY_CODE_RISK_ACK!=='YES')throw Error('Expliciete toestemming, privé DB_PATH en erkenning van rotatierisico vereist');
   const target=realpathSync(process.env.DB_PATH);
   if(target.startsWith(repo+sep)||(statSync(target).mode&0o077)!==0)throw Error('Doeldatabase moet privé zijn en buiten Git staan');
   const db=new DatabaseSync(target,{enableForeignKeyConstraints:true});
   try{applyMigration(db,plan);console.log('Migratie uitgevoerd. Oude codes blijven blootgesteld totdat ze zijn vervangen.')}finally{db.close()}
  }
 }catch{console.error('Migratie geweigerd. Controleer privébestand, configuratie en lege doeladministratie; er zijn geen brongegevens gelogd.');process.exitCode=1}
}
