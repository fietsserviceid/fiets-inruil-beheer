// Fiets Service ID — only reviewable brand changes, never license data.
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const own=(o,k)=>Object.hasOwn(o,k);
const plain=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
const factor=(v,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=max;
const safeName=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=100&&!/[\x00-\x1f\x7f]/.test(s)&&!['__proto__','prototype','constructor'].includes(s.toLowerCase());
const normalized=s=>s.normalize('NFKC').toLocaleLowerCase('nl-NL').replace(/\s+/g,' ');
export function applyProposal(data,proposal,meta={}){
 if(!plain(data)||!plain(data.brands)||!plain(data.valuation)||!plain(data.valuation.brand_risk))throw Error('Ongeldig calculatorbestand');
 if(!plain(proposal)||proposal.schema!=='fiets-service-id-voorstel-v1'||proposal.status!=='review_required'||!Array.isArray(proposal.changes)||proposal.changes.length<1||proposal.changes.length>100)throw Error('Ongeldig voorstel; verwacht 1–100 merkwijzigingen');
 if(proposal.notices!==undefined&&(!Array.isArray(proposal.notices)||proposal.notices.length))throw Error('Meldingen apart verwerken; alleen merkvoorstellen toegestaan');
 const next=structuredClone(data),seen=new Set(),summary=[];
 for(const c of proposal.changes){
  if(!plain(c)||typeof c.type!=='string'||!own(next.brands,c.type)||!safeName(c.name)||!factor(c.factor,1.5)||!factor(c.risk,1))throw Error('Ongeldige merknaam, type of factor');
  if(typeof c.source!=='string'||c.source.trim().length<5||c.source.length>1000||/fictie|demovoorstel|voorbeeldmerk/i.test(c.source)||normalized(c.name)==='voorbeeldmerk')throw Error('Gebruik echte brononderbouwing, geen demogegevens');
  const key=JSON.stringify([c.type,normalized(c.name)]);
  if(seen.has(key))throw Error('Dubbel merkvoorstel');seen.add(key);
  const brands=next.brands[c.type],matched=Object.keys(brands).find(n=>normalized(n)===normalized(c.name));
  if(matched&&matched!==c.name)throw Error('Naamvariant bestaat al; gebruik de bestaande schrijfwijze');
  const risks=next.valuation.brand_risk[c.type]??{};
  const exists=own(brands,c.name),old=exists?brands[c.name]:null,oldRisk=exists?(own(risks,c.name)?risks[c.name]:1):null;
  if(c.old_factor!==old||c.old_risk!==oldRisk)throw Error('Verouderd voorstel: laad de actuele waarden en beoordeel opnieuw');
  if(exists&&c.factor===old&&c.risk===oldRisk)continue;
  brands[c.name]=c.factor;
  if(c.risk!==1){next.valuation.brand_risk[c.type]??={};next.valuation.brand_risk[c.type][c.name]=c.risk}
  else if(own(risks,c.name))delete risks[c.name];
  summary.push({type:c.type,name:c.name,old_factor:old,factor:c.factor,old_risk:oldRisk,risk:c.risk,source:c.source.trim()});
 }
 if(!summary.length)throw Error('Geen gewijzigde factoren');
 const history=next.valuation.brand_history??[];
 if(!Array.isArray(history))throw Error('Ongeldige waarderingshistorie');
 const preparedAt=meta.prepared_at??new Date().toISOString();
 if(typeof preparedAt!=='string'||!Number.isFinite(Date.parse(preparedAt)))throw Error('Ongeldige controledatum');
 const run=String(meta.run_id??'');
 if(run&&!/^\d{1,30}$/.test(run))throw Error('Ongeldige workflowreferentie');
 // These entries become part of the public register only after the PR is merged.
 next.valuation.brand_history=[...history,...summary.map(c=>({...c,prepared_at:preparedAt,run_id:run||null}))];
 return {data:next,summary};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const input=process.env.MARKET_PROPOSAL||'';
 if(Buffer.byteLength(input)>65536)throw Error('Voorstel is te groot');
 const target=process.argv[2];if(!target)throw Error('Calculator data.json ontbreekt');
 const {data,summary}=applyProposal(JSON.parse(readFileSync(target,'utf8')),JSON.parse(input),{run_id:process.env.GITHUB_RUN_ID||''});
 writeFileSync(target,JSON.stringify(data,null,2)+'\n');
 // The review file contains public market data only. Do not output proposal content in logs.
 writeFileSync('market-review.json',JSON.stringify(summary,null,2)+'\n');
 console.log('Gevalideerde merkwijzigingen: '+summary.length);
}
