// Fiets Service ID — append-only public notice register.
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const valid=n=>n&&typeof n.id==='string'&&/^[a-zA-Z0-9-]{8,80}$/.test(n.id)&&typeof n.title==='string'&&n.title.trim().length>0&&n.title.length<=160&&typeof n.body==='string'&&n.body.trim().length>0&&n.body.length<=4000;
export function applyNotice(register,proposal,now=new Date().toISOString()){
 if(!register||register.schema!=='fiets-service-id-meldingen-v1'||!Array.isArray(register.notices)||register.notices.some(n=>!valid(n)))throw Error('Ongeldig meldingenregister');
 if(!proposal||proposal.schema!=='fiets-service-id-melding-voorstel-v1'||proposal.status!=='review_required'||!valid(proposal.notice))throw Error('Ongeldig meldingsvoorstel');
 if(register.notices.length>=500)throw Error('Registerlimiet bereikt; archiveer oude meldingen gecontroleerd');
 const n=proposal.notice;
 if(register.notices.some(x=>x.id===n.id))throw Error('Dit bericht-ID is al gepubliceerd; maak een nieuwe melding');
 if(/-----BEGIN [A-Z ]*PRIVATE KEY-----|github_pat_|ghp_[A-Za-z0-9]|FSID-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}|FSI-[A-F0-9]{36}/i.test(n.title+' '+n.body))throw Error('Melding lijkt een geheim of licentiecode te bevatten');
 return {schema:register.schema,notices:[...register.notices,{id:n.id,title:n.title.trim(),body:n.body.trim(),published_at:now}]};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const input=process.env.NOTICE_PROPOSAL||'';
 if(Buffer.byteLength(input)>24000)throw Error('Melding te groot');
 const target=process.argv[2];if(!target)throw Error('Meldingenbestand ontbreekt');
 const result=applyNotice(JSON.parse(readFileSync(target,'utf8')),JSON.parse(input));
 writeFileSync(target,JSON.stringify(result,null,2)+'\n');
 console.log('Eén nieuwe openbare melding gevalideerd');
}
