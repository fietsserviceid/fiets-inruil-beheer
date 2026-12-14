import assert from 'node:assert/strict';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
const calc='https://fietsinruil.fietsserviceid.nl/';
const beheer='https://fietsserviceid.github.io/fiets-inruil-beheer/nieuw/';
const publicFiles=['app.js','styles.css','data.json','notices.json','sw.js','manifest.webmanifest'];
async function get(url){
 let last;
 for(let attempt=0;attempt<2;attempt++){
  try{const response=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Cache-Control':'no-cache'}});
   if(!response.ok)throw Error('HTTP '+response.status);
   const body=await response.text();
   if(!body.trim()||body.length>4000000)throw Error('Leeg of onverwacht groot bestand');
   return body;
  }catch(e){last=e;if(!attempt)await new Promise(r=>setTimeout(r,1500))}
 }
 throw Error(url+' — '+last.message);
}
export function checkPublicFiles(files){
 assert.match(files.calculator,/<title[^>]*>[^<]*Inruilcalculator/i);
 assert.match(files.beheer,/<title[^>]*>[^<]*Beheerportaal/i);
 assert.match(files.beheer,/De openbare proefomgeving is afgesloten\./i,'De openbare beheerproef moet afgesloten blijven');
 assert.doesNotMatch(files.beheer,/<script\b/i,'Geen beheerapplicatie op de openbare proefpagina');
 assert.match(files['styles.css'],/\{/);
 assert.match(files['sw.js'],/addEventListener\(['"]fetch['"]/);
 const data=JSON.parse(files['data.json']),notices=JSON.parse(files['notices.json']),manifest=JSON.parse(files['manifest.webmanifest']);
 assert.ok(Array.isArray(data.types)&&data.types.length>0);
 assert.ok(data.valuation?.curves&&data.valuation.condition&&data.valuation.battery&&data.valuation.dealer_defaults);
 for(const type of data.types){assert.equal(typeof type.type,'string');assert.ok(Number.isFinite(type.ref_price)&&type.ref_price>0);const brands=data.brands?.[type.type];assert.ok(brands&&Object.keys(brands).length>0);for(const factor of Object.values(brands))assert.ok(Number.isFinite(factor)&&factor>=0&&factor<=1.5)}
 for(const k of ['Ebike','Stadsfiets','Bakfiets','Speedpedelec','sport']){const c=data.valuation.curves[k];assert.ok(Array.isArray(c)&&c.length===16&&c.every((n,i)=>Number.isFinite(n)&&n>=0&&n<=1&&(i===0||n<=c[i-1])))}
 for(const k of ['Nieuwstaat','Goed','Redelijk','Slecht'])assert.ok(Number.isFinite(data.valuation.condition[k]));
 for(const k of ['Nieuwstaat','Goed','Redelijk','Matig','Slecht','Defect/Geen accu','Onbekend'])assert.ok(Number.isFinite(data.valuation.battery[k]));
 for(const k of ['repair','reserve','tax','margin'])assert.ok(Number.isFinite(data.valuation.dealer_defaults[k]));
 assert.equal(notices.schema,'fiets-service-id-meldingen-v1');assert.ok(Array.isArray(notices.notices));
 assert.ok(typeof manifest.name==='string'&&manifest.name.length>0);
 // Compile the actual shipped JavaScript without executing the application or activating a license.
 new vm.Script(files['app.js']);new vm.Script(files['sw.js']);
 const source=files['app.js'],start=source.indexOf('function calculateTradeIn('),end=source.indexOf('function syncVatMode(',start);
 assert.ok(start>=0&&end>start,'Margebtw-rekenfunctie ontbreekt of is verplaatst');
 const context=vm.createContext(Object.create(null),{codeGeneration:{strings:false,wasm:false}});
 const results=vm.runInContext(source.slice(start,end)+`;JSON.stringify([calculateTradeIn(1500,100,75,50,29),calculateTradeIn(350,75,0,0,37),calculateTradeIn(1500,100,75,50,29,'manual',75),calculateTradeIn(100,300,75,50,20)])`,context,{timeout:1000});
 const [normal,tax,manual,short]=JSON.parse(results);
 assert.equal(normal.value,700);assert.equal(normal.vat,138.84);assert.equal(normal.profit,436.16);assert.equal(tax.value,100);assert.equal(tax.vat,43.39);assert.equal(manual.value,750);assert.equal(manual.vat,75);assert.equal(short.shortfall,true);
 return {types:data.types.length,brands:Object.values(data.brands).reduce((n,b)=>n+Object.keys(b).length,0),calculation:'passed'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const entries=[['calculator',calc],['beheer',beheer],...publicFiles.map(f=>[f,calc+f])];
 const result=await Promise.allSettled(entries.map(async ([name,url])=>[name,await get(url)]));
 const failures=result.filter(r=>r.status==='rejected');
 if(failures.length){for(const r of failures)console.error(r.reason.message);process.exitCode=1}
 else{const files=Object.fromEntries(result.map(r=>r.value));console.log('Openbare bestanden gecontroleerd:',entries.length);console.log(JSON.stringify(checkPublicFiles(files)));console.log('Geen licentie of klantgegevens gebruikt. Geen browsertest.')}
}
