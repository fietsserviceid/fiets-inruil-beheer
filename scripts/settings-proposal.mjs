// Apply only explicit valuation settings; preserve every other calculator field.
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const groups={curves:['Ebike','Stadsfiets','Bakfiets','Speedpedelec','sport'],condition:['Nieuwstaat','Goed','Redelijk','Slecht'],battery:['Nieuwstaat','Goed','Redelijk','Matig','Slecht','Defect/Geen accu','Onbekend'],dealer_defaults:['repair','reserve','tax','margin']};
const num=(v,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=max;
export function validateSettings(s){
 for(const [group,keys] of Object.entries(groups)){
  if(!s[group]||Object.keys(s[group]).length!==keys.length||keys.some(k=>!Object.hasOwn(s[group],k)))throw Error('Onvolledige tabel: '+group);
  for(const key of keys){
   const v=s[group][key];
   if(group==='curves'){
    if(!Array.isArray(v)||v.length!==16||v.some((x,i)=>!num(x,1)||(i>0&&x>v[i-1])))throw Error('Afschrijving moet uit 16 niet-stijgende factoren van 0–1 bestaan');
   }else if(!num(v,group==='condition'?1:group==='battery'?10000:key==='margin'?90:10000))throw Error('Ongeldige waarde: '+group+'/'+key);
  }
 }
 const c=s.condition;if(!(c.Nieuwstaat>=c.Goed&&c.Goed>=c.Redelijk&&c.Redelijk>=c.Slecht))throw Error('Conditiefactoren moeten aflopen');
 const b=s.battery;if(!(['Nieuwstaat','Goed','Redelijk','Matig','Slecht','Defect/Geen accu'].every((k,i,a)=>i===0||b[k]>=b[a[i-1]])))throw Error('Accuaftrek moet oplopen naarmate conditie verslechtert');
}
export function applySettings(data,p){
 if(!data?.valuation?.dealer_defaults)throw Error('Calculator-koppeling moet eerst gepubliceerd zijn');
 if(p?.schema!=='fiets-service-id-rekenvoorstel-v1'||p.status!=='review_required'||!Array.isArray(p.changes)||p.changes.length<1||p.changes.length>20)throw Error('Ongeldig rekenvoorstel');
 const next=structuredClone(data),seen=new Set(),equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 for(const c of p.changes){
  if(!c||!Object.hasOwn(groups,c.group)||!groups[c.group].includes(c.key))throw Error('Onbekende instelling');
  const id=c.group+'/'+c.key;if(seen.has(id))throw Error('Dubbele instelling');seen.add(id);
  if(!equal(data.valuation[c.group][c.key],c.old_value))throw Error('Verouderd voorstel: '+id);
  if(equal(c.old_value,c.value))throw Error('Ongewijzigde instelling: '+id);
  next.valuation[c.group][c.key]=c.value;
 }
 validateSettings(next.valuation);
 return next;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const input=process.env.SETTINGS_PROPOSAL||'';if(Buffer.byteLength(input)>30000)throw Error('Voorstel te groot');
 const target=process.argv[2];if(!target)throw Error('data.json ontbreekt');
 const out=applySettings(JSON.parse(readFileSync(target,'utf8')),JSON.parse(input));
 writeFileSync(target,JSON.stringify(out,null,2)+'\n');console.log('Rekenvoorstel gecontroleerd');
}
