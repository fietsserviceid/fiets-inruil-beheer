import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {applyProposal} from './market-proposal.mjs';
import {applySettings} from './settings-proposal.mjs';
import {applyNotice} from './notice-proposal.mjs';
const schema='fiets-service-id-publicatie-v1';
const obj=o=>o&&typeof o==='object'&&!Array.isArray(o);
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function applyRelease(data,register,p,meta={}){
 if(!obj(p)||p.schema!==schema||p.status!=='review_required'||!Array.isArray(p.brands)||!Array.isArray(p.settings)||!(p.notice===null||obj(p.notice))||p.brands.length>100||p.settings.length>20)throw Error('Ongeldig publicatievoorstel');
 if(Object.keys(p).some(k=>!['schema','status','brands','settings','notice'].includes(k)))throw Error('Onbekend publicatieveld');
 if(!p.brands.length&&!p.settings.length&&!p.notice)throw Error('Geen wijzigingen');
 if(p.brands.some(c=>typeof c?.source!=='string'||/-----BEGIN [A-Z ]*PRIVATE KEY-----|github_pat_|ghp_[A-Za-z0-9]|FSID-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}|FSI-[A-F0-9]{36}/i.test(c.source)))throw Error('Bron lijkt geheime gegevens te bevatten');
 let next=data,notices=register,market=[];
 if(p.brands.length){const r=applyProposal(next,{schema:'fiets-service-id-voorstel-v1',status:'review_required',changes:p.brands},meta);next=r.data;market=r.summary}
 if(p.settings.length)next=applySettings(next,{schema:'fiets-service-id-rekenvoorstel-v1',status:'review_required',changes:p.settings});
 if(p.notice)notices=applyNotice(register,{schema:'fiets-service-id-melding-voorstel-v1',status:'review_required',notice:p.notice},meta.prepared_at??new Date().toISOString());
 // Reverse only existing brand factors and settings; new brands and already seen notices require manual remediation.
 const reversal={schema,status:'review_required',brands:market.filter(c=>c.old_factor!==null).map(c=>({type:c.type,name:c.name,old_factor:c.factor,old_risk:c.risk,factor:c.old_factor,risk:c.old_risk,source:'Herstel na publicatiecontrole'+(meta.run_id?' (workflow '+meta.run_id+')':'')+'. Vorige beleidsfactor herstellen.'})),settings:p.settings.map(c=>({group:c.group,key:c.key,old_value:c.value,value:c.old_value})),notice:null};
 return {data:next,register:notices,changed:{data:!eq(data,next),notices:!eq(register,notices)},reversal,manual:{new_brands:market.filter(c=>c.old_factor===null).map(c=>({type:c.type,name:c.name})),notice:p.notice?{id:p.notice.id,correction_required:true}:null}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const input=process.env.RELEASE_PROPOSAL||'';
 if(Buffer.byteLength(input)>65536)throw Error('Publicatievoorstel te groot');
 const target=process.argv[2];if(!target)throw Error('Doelmap ontbreekt');
 const read=name=>JSON.parse(readFileSync(target+'/'+name,'utf8'));
 const r=applyRelease(read('data.json'),read('notices.json'),JSON.parse(input),{run_id:process.env.GITHUB_RUN_ID||''});
 if(r.changed.data)writeFileSync(target+'/data.json',JSON.stringify(r.data,null,2)+'\n');
 if(r.changed.notices)writeFileSync(target+'/notices.json',JSON.stringify(r.register,null,2)+'\n');
 writeFileSync('release-reversal.json',JSON.stringify(r.reversal,null,2)+'\n');
 writeFileSync('release-manual-recovery.json',JSON.stringify(r.manual,null,2)+'\n');
 console.log('Publicatie gevalideerd; herstelvoorstel voorbereid. Geen automatische merge.');
}
