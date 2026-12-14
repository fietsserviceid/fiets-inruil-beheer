// Standalone visual preview: static fictional fixture, no real server or network.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import {DEFAULT_PLANS} from './billing.mjs';
import {financialDashboard} from './billing-dashboard.mjs';
import {actionCenter} from './action-center.mjs';
import {automationSettings,installAutomationSettings} from './billing-automation.mjs';
import {DatabaseSync} from 'node:sqlite';
const db=new DatabaseSync(':memory:');installAutomationSettings(db);
const automation=automationSettings(db,{now:()=>'',record:()=>{}}).state();db.close();
const date='2026-12-14',at=date+'T10:00:00Z';
const dealers=[{id:'d1',name:'Voorbeeld Tweewielers',city:'Rotterdam',email:'voorbeeld@example.invalid',active:1},{id:'d2',name:'Demo Fietswinkel',city:'Utrecht',email:'demo@example.invalid',active:1},{id:'d3',name:'Test Fietscentrum',city:'Delft',email:'test@example.invalid',active:1}];
const periods=[{id:'p1',dealer_id:'d1',plan_id:'intro',plan_name:DEFAULT_PLANS[2].name,start:'2027-01-01',end:'2027-12-31',year_no:1,net_cents:29500,status:'draft'},{id:'p2',dealer_id:'d2',plan_id:'calculator',plan_name:DEFAULT_PLANS[0].name,start:'2027-01-01',end:'2027-12-31',year_no:1,net_cents:9900,status:'draft'}];
const drafts=periods.map((p,i)=>({id:'f'+(i+1),period_id:p.id,net_cents:p.net_cents,vat_cents:Math.round(p.net_cents*.21),total_cents:Math.round(p.net_cents*1.21),status:'draft',created_at:at}));
const profiles=[{dealer_id:'d1',address:'Fictieve straat 1',postcode:'0000 XX',city:'Rotterdam',country:'NL',exact_ref:''}];
const snapshot={dealer:{name:dealers[0].name,email:dealers[0].email,address:profiles[0].address,postcode:profiles[0].postcode,city:profiles[0].city},seller:{name:'Fiets Service ID',address:'Nog in te stellen',postcode:'',city:''},description:periods[0].plan_name,period:{start:periods[0].start,end:periods[0].end},amounts:{net_cents:29500,vat_cents:6195,total_cents:35695}};
const billing={plans:DEFAULT_PLANS,periods,drafts,profiles,settings:{exact_confirmed:false},reviews:[{id:'r1',draft_id:'f1',reviewed_at:at,snapshot}],readiness:[{draft_id:'f2',missing:['factuuradres']}],adjustments:{sources:[],proposals:[]},mail:{queue:[],events:[]},test_documents:[],automation};
billing.dashboard=financialDashboard(billing,2026);
const state={dealers,licenses:[{id:'l1',dealer_id:'d1',kind:'annual',issued_at:'2026-01-01',expires:'2026-12-31',active:1},{id:'l2',dealer_id:'d2',kind:'trial',issued_at:date,expires:'2026-12-20',active:1}],devices:[{id:'a1',license_id:'l1',last_seen:at}],brands:[{id:'b1',type:'Ebike',name:'Gazelle',factor:.95,risk:1,source:'Fictieve demowaarde'}],proposals:[],notices:[],audit:[],requests:[],conversions:[],billing,backup:{mode:'host-only',configured:false,scheduler_verified:false,offsite_verified:false,latest:null,history:[],attention:'Geen private back-upopslag ingericht'}};
state.action_center=actionCenter(state,date);
let html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const replace=(a,b)=>{if(!html.includes(a))throw Error('Missing preview anchor '+a);html=html.replace(a,b)};
const start=html.indexOf('const sample=()=>('),end=html.indexOf('\nlet state=sample()',start);
if(start<0||end<0)throw Error('Sample anchor missing');
html=html.slice(0,start)+'const sample=()=>JSON.parse('+JSON.stringify(JSON.stringify(state).replace(/</g,'\\u003c'))+');'+html.slice(end);
replace("demo=location.protocol==='file:'","demo=true");
const a=html.indexOf('async function refresh(){'),z=html.indexOf('function persistDemo()',a);
html=html.slice(0,a)+'async function refresh(){}\n'+html.slice(z);
replace("async function act(b){","async function act(b){throw Error('Alleen-lezen voorbeeld');}\nasync function unusedAct(b){");
replace("async function request(path,data){","async function request(path,data){throw Error('Offline preview');}\nasync function unusedRequest(path,data){");
replace("Testomgeving met fictieve gegevens. Wijzigingen hebben geen invloed op echte dealers, licenties of de live calculator.","OFFLINE VOORBEELD · uitsluitend fictieve gegevens. Navigatie en inzage werken; opslaan en koppelingen zijn uitgeschakeld.");
replace('</style>','@media(min-width:701px){.sidebar{overflow-y:auto;gap:16px}nav{gap:2px}nav button{padding:8px 11px}} .card>h3{margin-top:20px;margin-bottom:8px}.card>.tablewrap{margin-bottom:14px}</style>');
const out=resolve('preview-output');mkdirSync(out,{recursive:true});
const path=join(out,'Fiets-Service-ID-beheerplatform.html');writeFileSync(path,html);
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1440,height:1100},locale:'nl-NL'});
 await page.route(/^https?:/,r=>r.abort());
 await page.goto(pathToFileURL(path).href);await page.locator('#layout').waitFor({state:'visible'});
 await page.screenshot({path:join(out,'01-overzicht.png'),fullPage:true});
 for(const [label,name] of [['Actiecentrum','02-actiecentrum'],['Financieel dashboard','03-financieel-dashboard'],['Servicepakketten','04-servicepakketten'],['Facturatie & Exact','05-facturatie'],['Automatiseringen','06-automatiseringen'],['Back-up & herstel','07-backups']]){
  await page.locator('#nav button').filter({hasText:label}).click();await page.screenshot({path:join(out,name+'.png'),fullPage:true});
 }
 await page.locator('#nav button').filter({hasText:'Dealers'}).click();await page.locator('#content tbody tr').filter({hasText:'Voorbeeld Tweewielers'}).getByRole('button',{name:'Dealerprofiel',exact:true}).click();
 await page.screenshot({path:join(out,'08-dealerprofiel.png'),fullPage:true});
}finally{await browser.close()}
