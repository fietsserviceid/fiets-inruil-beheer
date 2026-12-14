// Private filesystem backups. No network, GitHub upload, web restore or scheduler.
import {readFileSync,writeFileSync,lstatSync,realpathSync,readdirSync,mkdtempSync,rmSync,renameSync,linkSync,openSync,fsyncSync,closeSync} from 'node:fs';
import {resolve,dirname,join,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomBytes,createCipheriv,createDecipheriv,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const MAGIC=Buffer.from('FSIBAK01'),MAX=128*1024*1024;
const NAME=/^fsi-[0-9]{8}T[0-9]{6}Z-[a-f0-9]{16}$/;
const within=(p,r)=>p===r||p.startsWith(r+'/');
function privatePath(p,dir=false){
 if(typeof p!=='string'||!isAbsolute(p))throw Error('Gebruik absolute private paden');
 const full=resolve(p),st=lstatSync(full);
 if(realpathSync(full)!==full||within(full,root)||(st.mode&0o077)!==0||(typeof process.getuid==='function'&&st.uid!==process.getuid())||(dir?!st.isDirectory():!st.isFile()))throw Error('Ongeldige private opslag');
 return full;
}
function privateFile(p,max){const full=privatePath(p);const st=lstatSync(full);if(st.size>max)throw Error('Bestand te groot');return full}
function keyFrom(p){const v=readFileSync(privateFile(p,128),'utf8').trim();if(!/^[a-fA-F0-9]{64}$/.test(v))throw Error('Ongeldige back-upsleutel');return Buffer.from(v,'hex')}
function paths(env,creation=true){
 const dir=privatePath(env.BACKUP_DIR,true),db=creation?privateFile(env.DB_PATH,MAX):null,scratch=privatePath(env.BACKUP_SCRATCH_DIR||(env.DB_PATH&&dirname(env.DB_PATH)),true);
 if(within(dir,scratch)||within(scratch,dir)||(db&&within(db,dir)))throw Error('Gebruik gescheiden database- en back-upmappen');
 if(db)privatePath(dirname(db),true);
 const keyPath=privateFile(env.BACKUP_KEY_FILE,128);
 if(keyPath&&within(keyPath,dir))throw Error('Bewaar de sleutel apart van back-ups');
 return {dir,db,scratch,key:keyFrom(keyPath)};
}
function syncFile(p){const fd=openSync(p,'r');try{fsyncSync(fd)}finally{closeSync(fd)}}
function atomicFile(p,data,replace=false){
 const tmp=p+'.tmp-'+randomBytes(8).toString('hex');
 try{writeFileSync(tmp,data,{flag:'wx',mode:0o600});syncFile(tmp);if(replace)renameSync(tmp,p);else linkSync(tmp,p);syncFile(dirname(p))}
 finally{rmSync(tmp,{force:true})}
}
function seal(data,key){
 const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(MAGIC);
 const enc=Buffer.concat([c.update(data),c.final()]);return Buffer.concat([MAGIC,iv,c.getAuthTag(),enc]);
}
function unseal(data,key){
 if(data.length<36||!data.subarray(0,8).equals(MAGIC))throw Error('Ongeldig back-upformaat');
 const c=createDecipheriv('aes-256-gcm',key,data.subarray(8,20));c.setAAD(MAGIC);c.setAuthTag(data.subarray(20,36));return Buffer.concat([c.update(data.subarray(36)),c.final()]);
}
const sha=b=>createHash('sha256').update(b).digest('hex');
function checkDb(file){
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  const result=db.prepare('PRAGMA integrity_check').all();
  if(result.length!==1||Object.values(result[0])[0]!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Databasecontrole mislukt');
  const required=['dealers','licenses','devices','billing_drafts','billing_reviews','billing_adjustments','billing_mail_queue'];
  const tables=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name));
  if(!required.every(t=>tables.has(t)))throw Error('Onvolledige portaldatabase');
  for(const name of required)db.prepare('SELECT count(*) FROM '+name).get();
 }finally{db.close()}
}
const stamp=()=>new Date().toISOString();
function readManifest(dir,id){
 if(!NAME.test(id))throw Error('Ongeldige back-upreferentie');
 const meta=JSON.parse(readFileSync(privateFile(join(dir,id+'.json'),4096),'utf8'));
 if(meta.schema!=='fsi-backup-v1'||meta.id!==id||!Number.isSafeInteger(meta.bytes)||meta.bytes<36||meta.bytes>MAX+36||!/^[a-f0-9]{64}$/.test(meta.sha256)||!Number.isFinite(Date.parse(meta.created_at))||!Number.isFinite(Date.parse(meta.checked_at))||!['verified','failed'].includes(meta.status))throw Error('Ongeldige back-upmetadata');
 return meta;
}
function restoreCheck(dir,id,key,scratch,expected){
 const enc=readFileSync(privateFile(join(dir,id+'.fsi'),MAX+36));
 if(expected&&(enc.length!==expected.bytes||sha(enc)!==expected.sha256))throw Error('Back-upbestand gewijzigd');
 const plain=unseal(enc,key);
 const tmp=mkdtempSync(join(scratch,'.fsi-restore-'));
 try{const p=join(tmp,'check.sqlite');writeFileSync(p,plain,{flag:'wx',mode:0o600});checkDb(p)}
 finally{plain.fill(0);rmSync(tmp,{recursive:true,force:true})}
 return {bytes:enc.length,sha256:sha(enc)};
}
export async function createBackup(env){
 const {dir,db,scratch,key}=paths(env),created=stamp(),id='fsi-'+created.slice(0,19).replace(/[-:]/g,'')+'Z-'+randomBytes(8).toString('hex');
 const tmp=mkdtempSync(join(scratch,'.fsi-snapshot-'));
 let written=false,committed=false;
 try{
  const file=join(tmp,'snapshot.sqlite'),source=new DatabaseSync(db,{readOnly:true});
  try{const {backup}=await import('node:sqlite');if(typeof backup!=='function')throw Error('Node 22.16+ vereist');await backup(source,file)}finally{source.close()}
  checkDb(file);
  const plain=readFileSync(privateFile(file,MAX));let enc;try{enc=seal(plain,key)}finally{plain.fill(0)}
  atomicFile(join(dir,id+'.fsi'),enc);written=true;
  const checked=restoreCheck(dir,id,key,scratch);
  const meta={schema:'fsi-backup-v1',id,created_at:created,checked_at:stamp(),status:'verified',...checked};
  atomicFile(join(dir,id+'.json'),JSON.stringify(meta));committed=true;return {id,status:'verified'};
 }finally{key.fill(0);rmSync(tmp,{recursive:true,force:true});if(written&&!committed)rmSync(join(dir,id+'.fsi'),{force:true})}
}
export function verifyBackup(env,id){
 const {dir,scratch,key}=paths(env,false);let meta;
 try{meta=readManifest(dir,id);restoreCheck(dir,id,key,scratch,meta);atomicFile(join(dir,id+'.json'),JSON.stringify({...meta,checked_at:stamp(),status:'verified'}),true);return {id,status:'verified'}}
 catch{if(meta)atomicFile(join(dir,id+'.json'),JSON.stringify({...meta,checked_at:stamp(),status:'failed'}),true);throw Error('Herstelcontrole mislukt')}
 finally{key.fill(0)}
}
export function backupStatus(env,now=new Date()){
 const result={mode:'host-only',configured:false,scheduler_verified:false,offsite_verified:false,latest:null,history:[],attention:'Geen private back-upopslag ingericht'};
 if(!env.BACKUP_DIR)return result;
 try{
  const dir=privatePath(env.BACKUP_DIR,true);result.configured=true;
  const names=readdirSync(dir).filter(n=>n.endsWith('.json')&&NAME.test(n.slice(0,-5))).sort().reverse().slice(0,30);
  result.history=names.map(n=>{const id=n.slice(0,-5);try{
   const m=readManifest(dir,id);let present=false;try{present=lstatSync(privateFile(join(dir,id+'.fsi'),MAX+36)).size===m.bytes}catch{}
   return {id,created_at:m.created_at,checked_at:m.checked_at,bytes:m.bytes,status:present?m.status:'missing'};
  }catch{return {id,status:'invalid'}}});
  result.latest=result.history[0]||null;
  const latest=result.latest;
  result.attention=!latest?'Nog geen geregistreerde back-up':latest.status!=='verified'?'Laatste back-up vereist controle':now.getTime()-Date.parse(latest.created_at)>36*3600000?'Laatste back-up ouder dan 36 uur':'Laatste geregistreerde herstelcontrole geslaagd';
 }catch{result.attention='Private back-upopslag niet toegankelijk of ongeldig'}
 return result;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 process.umask(0o077);
 try{
  const [cmd,id,...extra]=process.argv.slice(2);
  if(extra.length||!(cmd==='create'&&!id||cmd==='verify'&&id&&NAME.test(id)))throw Error('Gebruik create of verify met back-upreferentie');
  if(process.env.BACKUP_APPROVED!=='YES')throw Error('Expliciete hostconfiguratie vereist');
  const result=cmd==='create'?await createBackup(process.env):verifyBackup(process.env,id);
  console.log(JSON.stringify(result));
 }catch{console.error('Back-upactie mislukt; controleer private hostconfiguratie en opslag.');process.exitCode=1}
}
