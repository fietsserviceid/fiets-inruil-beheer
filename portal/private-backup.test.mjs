// All records and keys in this test are generated solely in a temporary directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,readdirSync,renameSync,chmodSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,createDecipheriv} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createBackup,verifyBackup,backupStatus} from './private-backup.mjs';
test('encrypted consistent backup, isolated restore check, tamper detection and private storage',async()=>{
 const oldMask=process.umask(0o077),dir=mkdtempSync(join(tmpdir(),'fsi-backup-test-'));
 let db;
 try{
  for(const name of ['db','backups','keys','scratch'])mkdirSync(join(dir,name),{mode:0o700});
  const env={DB_PATH:join(dir,'db','data.sqlite'),BACKUP_DIR:join(dir,'backups'),BACKUP_KEY_FILE:join(dir,'keys','key'),BACKUP_SCRATCH_DIR:join(dir,'scratch')};
  writeFileSync(env.BACKUP_KEY_FILE,randomBytes(32).toString('hex'),{mode:0o600});
  db=new DatabaseSync(env.DB_PATH);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE dealers(id TEXT PRIMARY KEY,name TEXT); CREATE TABLE licenses(id TEXT PRIMARY KEY,dealer_id TEXT REFERENCES dealers(id)); CREATE TABLE devices(id TEXT); CREATE TABLE billing_drafts(id TEXT); CREATE TABLE billing_reviews(id TEXT); CREATE TABLE billing_adjustments(id TEXT); CREATE TABLE billing_mail_queue(id TEXT);');
  db.prepare('INSERT INTO dealers VALUES(?,?)').run('test','FICTIEVE GEGEVENS GEEN PRODUCTIE');
  db.prepare('INSERT INTO licenses VALUES(?,?)').run('test-license','test');
  assert.equal(backupStatus({}).configured,false);
  assert.equal(backupStatus(env).latest,null);
  const x=await createBackup(env);
  assert.equal(x.status,'verified');assert.match(x.id,/^fsi-[0-9]{8}T[0-9]{6}Z-[a-f0-9]{16}$/);
  const p=join(env.BACKUP_DIR,x.id+'.fsi'),enc=readFileSync(p);
  assert.equal(enc.subarray(0,8).toString(),'FSIBAK01');
  assert.ok(!enc.includes(Buffer.from('FICTIEVE GEGEVENS GEEN PRODUCTIE')));
 // Test-only decryption confirms committed WAL data is actually recoverable.
 const decoder=createDecipheriv('aes-256-gcm',Buffer.from(readFileSync(env.BACKUP_KEY_FILE,'utf8'),'hex'),enc.subarray(8,20));
 decoder.setAAD(enc.subarray(0,8));decoder.setAuthTag(enc.subarray(20,36));
 const check=join(env.BACKUP_SCRATCH_DIR,'test-only.sqlite');
 writeFileSync(check,Buffer.concat([decoder.update(enc.subarray(36)),decoder.final()]),{mode:0o600});
 const restored=new DatabaseSync(check,{readOnly:true});
 try{assert.equal(restored.prepare("SELECT name FROM dealers WHERE id='test'").get().name,'FICTIEVE GEGEVENS GEEN PRODUCTIE');assert.equal(restored.prepare('SELECT count(*) AS n FROM licenses').get().n,1)}finally{restored.close()}
 for(const n of readdirSync(env.BACKUP_SCRATCH_DIR))rmSync(join(env.BACKUP_SCRATCH_DIR,n));
  let status=backupStatus(env);assert.equal(status.latest.status,'verified');assert.equal(status.history.length,1);assert.equal(status.offsite_verified,false);assert.equal(status.scheduler_verified,false);
  assert.ok(!JSON.stringify(status).includes(dir));assert.ok(!JSON.stringify(status).includes('FICTIEVE GEGEVENS'));
  assert.ok(backupStatus(env,new Date(Date.now()+48*3600000)).attention.includes('ouder'));
  assert.equal(db.prepare('SELECT count(*) AS n FROM dealers').get().n,1);
  assert.equal(verifyBackup(env,x.id).status,'verified');
  assert.deepEqual(readdirSync(env.BACKUP_SCRATCH_DIR),[]);
  // New write is not rolled back; original database is never overwritten.
  db.prepare('INSERT INTO dealers VALUES(?,?)').run('new','Fictieve tweede dealer');
  const y=await createBackup(env);assert.notEqual(x.id,y.id);
  assert.equal(db.prepare('SELECT count(*) AS n FROM dealers').get().n,2);
  assert.equal(backupStatus(env).history.length,2);
  db.close();db=null;
  renameSync(env.DB_PATH,env.DB_PATH+'.untouched');
  assert.equal(verifyBackup({...env,DB_PATH:undefined},x.id).status,'verified');
  const bad=Buffer.from(enc);bad[bad.length-1]^=1;writeFileSync(p,bad);
  assert.throws(()=>verifyBackup(env,x.id),/Herstelcontrole mislukt/);
  assert.equal(backupStatus(env).history.find(z=>z.id===x.id).status,'failed');
  writeFileSync(p,enc);
  assert.equal(verifyBackup(env,x.id).status,'verified');
  const wrong=join(dir,'keys','wrong');writeFileSync(wrong,randomBytes(32).toString('hex'),{mode:0o600});
  assert.throws(()=>verifyBackup({...env,BACKUP_KEY_FILE:wrong},x.id),/Herstelcontrole mislukt/);
  assert.equal(verifyBackup(env,x.id).status,'verified');
  rmSync(p);assert.equal(backupStatus(env).history.find(z=>z.id===x.id).status,'missing');
  assert.throws(()=>verifyBackup(env,'../../outside'),/Herstelcontrole mislukt/);
  const exposed=join(dir,'exposed');mkdirSync(exposed,{mode:0o755});chmodSync(exposed,0o755);
  assert.equal(backupStatus({...env,BACKUP_DIR:exposed}).configured,false);
  const alias=join(dir,'alias');symlinkSync(env.BACKUP_DIR,alias);
  assert.equal(backupStatus({...env,BACKUP_DIR:alias}).configured,false);
  const denied=spawnSync(process.execPath,[fileURLToPath(new URL('./private-backup.mjs',import.meta.url)),'create'],{env:{...process.env,...env,BACKUP_APPROVED:'NO'},encoding:'utf8'});
  assert.equal(denied.status,1);assert.ok(!denied.stderr.includes(dir));
  assert.deepEqual(readdirSync(env.BACKUP_SCRATCH_DIR),[]);
 }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});process.umask(oldMask)}
});
