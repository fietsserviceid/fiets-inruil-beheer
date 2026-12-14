// Private preparation only: no invoice numbering, dispatch, Exact writes or entitlement changes.
import {testInvoice} from './invoice-test-xml.mjs';
import {installAdjustments,adjustmentService} from './billing-adjustments.mjs';
import {installMail,mailService} from './billing-mail.mjs';
import {financialDashboard} from './billing-dashboard.mjs';
import {installAutomationSettings,automationSettings} from './billing-automation.mjs';
export const DEFAULT_PLANS=Object.freeze([
 {id:'calculator',name:'Alleen inruilcalculator',first_cents:9900,renewal_cents:9900,service:0},
 {id:'loyalty',name:'Bestaande dealers – loyaliteitstarief',first_cents:49500,renewal_cents:69500,service:1},
 {id:'intro',name:'Nieuwe dealers – introductieaanbod',first_cents:29500,renewal_cents:69500,service:1},
 {id:'starly',name:'Starly-dealers – introductieaanbod',first_cents:29500,renewal_cents:69500,service:1},
 {id:'regular',name:'Regulier servicepakket',first_cents:69500,renewal_cents:69500,service:1}
]);
export function invoiceAmounts(net){if(!Number.isSafeInteger(net)||net<0||net>10000000)throw Error('Ongeldig bedrag');const vat=Math.round(net*21/100);return {net_cents:net,vat_cents:vat,total_cents:net+vat}}
export function installBilling(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS billing_plans(id TEXT PRIMARY KEY,name TEXT NOT NULL,first_cents INTEGER NOT NULL,renewal_cents INTEGER NOT NULL,service INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS billing_periods(id TEXT PRIMARY KEY,dealer_id TEXT NOT NULL REFERENCES dealers(id),plan_id TEXT NOT NULL REFERENCES billing_plans(id),plan_name TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,year_no INTEGER NOT NULL,net_cents INTEGER NOT NULL,created_at TEXT NOT NULL,previous_id TEXT UNIQUE REFERENCES billing_periods(id),conversion_id TEXT UNIQUE REFERENCES trial_conversions(license_id),status TEXT NOT NULL CHECK(status IN ('draft','cancelled')));
 CREATE TABLE IF NOT EXISTS billing_drafts(id TEXT PRIMARY KEY,period_id TEXT NOT NULL UNIQUE REFERENCES billing_periods(id),created_at TEXT NOT NULL,net_cents INTEGER NOT NULL,vat_cents INTEGER NOT NULL,total_cents INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('draft','cancelled')));
 CREATE TABLE IF NOT EXISTS billing_settings(id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS billing_reviews(id TEXT PRIMARY KEY,draft_id TEXT NOT NULL REFERENCES billing_drafts(id),reviewed_at TEXT NOT NULL,revoked_at TEXT,snapshot TEXT NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS billing_active_review ON billing_reviews(draft_id) WHERE revoked_at IS NULL;
 CREATE TABLE IF NOT EXISTS billing_test_sequences(year TEXT PRIMARY KEY,last_no INTEGER NOT NULL CHECK(last_no BETWEEN 1 AND 999999));
 CREATE TABLE IF NOT EXISTS billing_test_documents(id TEXT PRIMARY KEY,review_id TEXT NOT NULL UNIQUE REFERENCES billing_reviews(id),test_number TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,issue_date TEXT NOT NULL,due_date TEXT NOT NULL,xml TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS billing_profiles(dealer_id TEXT PRIMARY KEY REFERENCES dealers(id),address TEXT NOT NULL,postcode TEXT NOT NULL,city TEXT NOT NULL,country TEXT NOT NULL,exact_ref TEXT NOT NULL);
 `);
 installAdjustments(db);
 installMail(db);
 installAutomationSettings(db);
 const ins=db.prepare('INSERT OR IGNORE INTO billing_plans VALUES(?,?,?,?,?)');
 for(const p of DEFAULT_PLANS)ins.run(p.id,p.name,p.first_cents,p.renewal_cents,p.service);
}
const DEFAULT_SETTINGS={seller_name:'Fiets Service ID',address:'',postcode:'',city:'',kvk:'',vat_id:'',iban:'',payment_days:14,number_prefix:'FSI',exact_division:'',exact_journal:'',exact_revenue:'',exact_vat:'',exact_confirmed:false};
export function billingService(db,{uid,now,today,date,yearEnd,addDays,record}){
 const all=(sql,...args)=>db.prepare(sql).all(...args),one=(sql,...args)=>db.prepare(sql).get(...args),run=(sql,...args)=>db.prepare(sql).run(...args);
 const id=v=>{if(typeof v!=='string'||!v.trim()||v.length>160)throw Error('Ongeldige referentie');return v};
 const field=(v,max)=>{if(typeof v!=='string'||v.length>max||/[\x00-\x1f\x7f]/.test(v))throw Error('Ongeldige factuurgegevens');return v.trim()};
 const money=v=>{invoiceAmounts(v);return v};
 const dealer=v=>{const d=one('SELECT id,active FROM dealers WHERE id=?',id(v));if(!d?.active)throw Error('Kies een actieve dealer');return d};
 const mail=mailService(db,{uid,now,record});
 const automation=automationSettings(db,{now,record});
 const adjustments=adjustmentService(db,{uid,now,date,yearEnd,record,invoiceAmounts});
 const settings=()=>({...DEFAULT_SETTINGS,...JSON.parse(one('SELECT payload FROM billing_settings WHERE id=1')?.payload||'{}')});
 function validIban(v){if(!/^NL[0-9]{2}[A-Z]{4}[0-9]{10}$/.test(v))return false;let rem=0;for(const c of v.slice(4)+v.slice(0,4)){for(const n of /[A-Z]/.test(c)?String(c.charCodeAt(0)-55):c)rem=(rem*10+Number(n))%97}return rem===1}
 function buildSnapshot(draftId){
  const x=one("SELECT * FROM billing_drafts WHERE id=? AND status='draft'",id(draftId));if(!x)throw Error('Onbekend concept');
  const p=one("SELECT * FROM billing_periods WHERE id=? AND status='draft'",x.period_id);if(!p)throw Error('Onbekende periode');
  const d=one('SELECT id,name,email,active FROM dealers WHERE id=?',p.dealer_id),profile=one('SELECT * FROM billing_profiles WHERE dealer_id=?',p.dealer_id),cfg=settings();
  const missing=[];
  if(!d?.active)missing.push('actieve dealer');
  if(!d?.name?.trim())missing.push('dealernaam');
  if(!d?.email||!/^\S+@\S+\.\S+$/.test(d.email))missing.push('e-mailadres dealer');
  for(const [key,label] of [['address','factuuradres'],['postcode','factuurpostcode'],['city','factuurplaats']])if(!profile?.[key]?.trim())missing.push(label);
  if(profile?.country!=='NL')missing.push('Nederlands factuuradres');
  for(const [key,label] of [['seller_name','leveranciersnaam'],['address','leveranciersadres'],['postcode','leverancierspostcode'],['city','leveranciersplaats']])if(!cfg[key]?.trim())missing.push(label);
  if(!/^[0-9]{8}$/.test(cfg.kvk))missing.push('KvK-nummer leverancier');
  if(!/^NL[0-9]{9}B[0-9]{2}$/.test(cfg.vat_id))missing.push('btw-identificatienummer leverancier');
  if(!validIban(cfg.iban))missing.push('geldige Nederlandse IBAN');
  return {missing,snapshot:{schema:'fsi-factuurvoorbereiding-v2',status:'CONCEPT – NIET BOEKEN OF VERSTUREN',concept_id:x.id,created_at:x.created_at,seller:{name:cfg.seller_name,address:cfg.address,postcode:cfg.postcode,city:cfg.city,country:'NL',kvk:cfg.kvk,vat_id:cfg.vat_id,iban:cfg.iban},dealer:{name:d?.name||'',email:d?.email||'',address:profile?.address||'',postcode:profile?.postcode||'',city:profile?.city||'',country:profile?.country||'',exact_ref:profile?.exact_ref||''},description:p.plan_name,plan_id:p.plan_id,lines:[{id:'1',description:p.plan_name,quantity:1,unit:'C62',unit_price_cents:x.net_cents,line_net_cents:x.net_cents,vat_category:'S',vat_rate:21}],period:{start:p.start,end:p.end,year:p.year_no},amounts:{currency:'EUR',net_cents:x.net_cents,vat_rate:21,vat_cents:x.vat_cents,total_cents:x.total_cents},payment_days:cfg.payment_days,proposed_number_prefix:cfg.number_prefix,exact_mapping:{division:cfg.exact_division,journal:cfg.exact_journal,revenue:cfg.exact_revenue,vat:cfg.exact_vat,accountant_confirmed:cfg.exact_confirmed},exact_status:'niet gekoppeld'}};
 }
 function state(){const data={automation:automation.state(),mail:mail.state(),adjustments:adjustments.state(),test_documents:all('SELECT t.id,t.review_id,t.test_number,t.created_at,t.issue_date,t.due_date,r.draft_id,r.revoked_at FROM billing_test_documents t JOIN billing_reviews r ON r.id=t.review_id ORDER BY t.created_at DESC'),settings:settings(),reviews:all('SELECT id,draft_id,reviewed_at,snapshot FROM billing_reviews WHERE revoked_at IS NULL').map(r=>({...r,snapshot:JSON.parse(r.snapshot)})),readiness:all("SELECT id FROM billing_drafts WHERE status='draft'").map(x=>({draft_id:x.id,missing:buildSnapshot(x.id).missing})),plans:all('SELECT * FROM billing_plans ORDER BY rowid'),periods:all('SELECT * FROM billing_periods ORDER BY start DESC,created_at DESC'),drafts:all('SELECT * FROM billing_drafts ORDER BY created_at DESC'),profiles:all('SELECT * FROM billing_profiles')};return {...data,dashboard:financialDashboard(data,Number(today().slice(0,4)))}}
 function create({dealer_id,plan_id,start,previous_id=null,conversion_id=null,accepted_price=null,accepted_end=null}){
  dealer(dealer_id);const p=one('SELECT * FROM billing_plans WHERE id=?',id(plan_id));if(!p)throw Error('Onbekend servicepakket');
  start=date(start);const end=accepted_end===null?yearEnd(start):date(accepted_end);
  if(end<start)throw Error('Ongeldige periode');
  if(one("SELECT id FROM billing_periods WHERE dealer_id=? AND status='draft' AND start<=? AND end>=?",dealer_id,end,start))throw Error('Ongeldige overlappende abonnementsperiode; controleer verrekening eerst');
  const previous=previous_id?one("SELECT * FROM billing_periods WHERE id=? AND dealer_id=? AND status='draft'",previous_id,dealer_id):null;
  if(previous_id&&!previous)throw Error('Onbekende vorige periode');
  // No second first-year discount on the same dealer's service history.
  const history=one("SELECT count(*) AS n FROM billing_periods WHERE dealer_id=? AND plan_id<>'calculator' AND status='draft'",dealer_id).n;
  const year=previous?previous.year_no+1:(p.service&&history?2:1);
  const net=accepted_price===null?(year===1?p.first_cents:p.renewal_cents):money(accepted_price);
  const a=invoiceAmounts(net),key=uid(),draft=uid(),created=now();
  run("INSERT INTO billing_periods(id,dealer_id,plan_id,plan_name,start,end,year_no,net_cents,created_at,previous_id,conversion_id,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,'draft')",key,dealer_id,p.id,p.name,start,end,year,net,created,previous_id,conversion_id);
  run("INSERT INTO billing_drafts VALUES(?,?,?,?,?,?,'draft')",draft,key,created,a.net_cents,a.vat_cents,a.total_cents);
  record('billing-draft-created',draft);return {ok:true,period_id:key,draft_id:draft,...a};
 }
 function action(b){
  if(b.action.startsWith('billing-automation-'))return automation.action(b);
  if(b.action.startsWith('billing-mail-'))return mail.action(b);
  if(b.action.startsWith('billing-source-')||b.action.startsWith('billing-adjustment-'))return adjustments.action(b);
  switch(b.action){
   case 'billing-settings-save':{
    const old=settings(),cfg={...old};
    for(const [k,max] of [['seller_name',160],['address',200],['postcode',20],['city',160],['kvk',8],['vat_id',14],['iban',18],['number_prefix',12],['exact_division',30],['exact_journal',50],['exact_revenue',50],['exact_vat',50]])if(Object.hasOwn(b,k))cfg[k]=field(b[k],max);
    if(Object.hasOwn(b,'payment_days')){if(!Number.isInteger(b.payment_days)||b.payment_days<1||b.payment_days>90)throw Error('Ongeldige betaaltermijn');cfg.payment_days=b.payment_days}
    if(!/^[A-Z0-9]{1,12}$/.test(cfg.number_prefix))throw Error('Ongeldige conceptnummerreeks');
    if(cfg.kvk&&!/^[0-9]{8}$/.test(cfg.kvk)||cfg.vat_id&&!/^NL[0-9]{9}B[0-9]{2}$/.test(cfg.vat_id)||cfg.iban&&!validIban(cfg.iban))throw Error('Ongeldige leveranciersgegevens');
    // A changed mapping requires explicit re-confirmation. No credentials or external calls.
    const keys=['exact_division','exact_journal','exact_revenue','exact_vat'];
    const changed=keys.some(k=>cfg[k]!==old[k]);
    if(changed)cfg.exact_confirmed=false;
    else if(Object.hasOwn(b,'exact_confirmed'))cfg.exact_confirmed=b.exact_confirmed===true&&keys.every(k=>cfg[k]);
    run('INSERT INTO billing_settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload',JSON.stringify(cfg));record(b.action,'billing-settings');return {ok:true}
   }
   case 'billing-draft-review':{
    if(b.confirmed!==true)throw Error('Ongeldige bevestiging');
    const {snapshot,missing}=buildSnapshot(b.id);
    if(missing.length)throw Error('Ongeldige factuurgegevens: '+missing.join(', '));
    if(one('SELECT id FROM billing_reviews WHERE draft_id=? AND revoked_at IS NULL',b.id))throw Error('Ongeldig: concept is al gecontroleerd');
    const key=uid(),at=now();run('INSERT INTO billing_reviews VALUES(?,?,?,NULL,?)',key,b.id,at,JSON.stringify({...snapshot,review_id:key,reviewed_at:at}));
    record(b.action,key);return {ok:true,review_id:key}
   }
   case 'billing-test-create':{
    if(b.confirmed!==true)throw Error('Ongeldige bevestiging voor testdocument');
    const review=one("SELECT r.id,r.snapshot FROM billing_reviews r JOIN billing_drafts d ON d.id=r.draft_id WHERE r.draft_id=? AND r.revoked_at IS NULL AND d.status='draft'",id(b.id));
    if(!review)throw Error('Onbekend gecontroleerd concept');
    const old=one('SELECT id,test_number FROM billing_test_documents WHERE review_id=?',review.id);
    if(old)return {ok:true,already:true,...old};
    const snapshot=JSON.parse(review.snapshot),issued=today(),year=issued.slice(0,4),due=addDays(issued,snapshot.payment_days);
    const next=(one('SELECT last_no FROM billing_test_sequences WHERE year=?',year)?.last_no||0)+1;
    if(next>999999)throw Error('Maximum testnummers bereikt');
    const number='TEST-FSI-'+year+'-'+String(next).padStart(6,'0');
    // Called inside the existing BEGIN IMMEDIATE transaction. A failure consumes no sequence number.
    const xml=testInvoice(snapshot,number,issued,due),key=uid();
    run('INSERT INTO billing_test_sequences VALUES(?,?) ON CONFLICT(year) DO UPDATE SET last_no=excluded.last_no',year,next);
    run('INSERT INTO billing_test_documents VALUES(?,?,?,?,?,?,?)',key,review.id,number,now(),issued,due,xml);
    record(b.action,key);return {ok:true,id:key,test_number:number};
   }
   case 'billing-draft-reopen':{
    const review=one('SELECT id FROM billing_reviews WHERE draft_id=? AND revoked_at IS NULL',id(b.id));if(!review)throw Error('Onbekende controle');
    run('UPDATE billing_reviews SET revoked_at=? WHERE id=?',now(),review.id);mail.revoke(review.id);record(b.action,review.id);return {ok:true}
   }
   case 'billing-plan-save':{
    const p=one('SELECT id FROM billing_plans WHERE id=?',id(b.id));if(!p)throw Error('Onbekend servicepakket');
    run('UPDATE billing_plans SET first_cents=?,renewal_cents=? WHERE id=?',money(b.first_cents),money(b.renewal_cents),p.id);record(b.action,p.id);return {ok:true}
   }
   case 'billing-profile-save':{
    const d=dealer(b.dealer_id),country=field(b.country,2);
    if(country!=='NL')throw Error('Ongeldig: alleen Nederlandse factuurconcepten worden voorbereid');
    run('INSERT INTO billing_profiles VALUES(?,?,?,?,?,?) ON CONFLICT(dealer_id) DO UPDATE SET address=excluded.address,postcode=excluded.postcode,city=excluded.city,country=excluded.country,exact_ref=excluded.exact_ref',d.id,field(b.address,200),field(b.postcode,20),field(b.city,160),country,field(b.exact_ref,100));record(b.action,d.id);return {ok:true}
   }
   case 'billing-period-create':if(b.reviewed!==true)throw Error('Ongeldige bevestiging: controleer bestaande contracten en verrekening');return create({dealer_id:b.dealer_id,plan_id:b.plan_id,start:b.start});
   case 'billing-period-renew':{
    const p=one("SELECT * FROM billing_periods WHERE id=? AND status='draft'",id(b.id));if(!p)throw Error('Onbekende periode');
    if(one('SELECT id FROM billing_periods WHERE previous_id=?',p.id))throw Error('Ongeldig: vervolgperiode is al voorbereid; controleer de historie');
    return create({dealer_id:p.dealer_id,plan_id:p.plan_id,start:addDays(p.end,1),previous_id:p.id})
   }
   case 'billing-conversion-draft':{
    const c=one('SELECT c.license_id,c.price_cents,c.expires,c.starts,l.dealer_id FROM trial_conversions c JOIN licenses l ON l.id=c.license_id WHERE c.license_id=?',id(b.id));if(!c)throw Error('Onbekende omzetting');
    const existing=one('SELECT id FROM billing_periods WHERE conversion_id=?',c.license_id);if(existing)throw Error('Ongeldig: omzetting is al verwerkt in een concept');
    if(!c.starts)throw Error('Ongeldige periode: oudere omzetting zonder begindatum; controleer handmatig');
    const start=date(c.starts);if(yearEnd(start)!==c.expires)throw Error('Ongeldige periode');
    return create({dealer_id:c.dealer_id,plan_id:'calculator',start,conversion_id:c.license_id,accepted_price:c.price_cents,accepted_end:c.expires})
   }
   case 'billing-draft-cancel':{
    const d=one("SELECT * FROM billing_drafts WHERE id=? AND status='draft'",id(b.id));if(!d)throw Error('Onbekend concept');
    if(one('SELECT id FROM billing_reviews WHERE draft_id=? AND revoked_at IS NULL',d.id))throw Error('Ongeldig: heropen de conceptcontrole vóór annuleren');
    if(one("SELECT id FROM billing_periods WHERE previous_id=? AND status='draft'",d.period_id))throw Error('Ongeldig: annuleer eerst de vervolgperiode');
    run("UPDATE billing_drafts SET status='cancelled' WHERE id=?",d.id);run("UPDATE billing_periods SET status='cancelled' WHERE id=?",d.period_id);record(b.action,d.id);return {ok:true}
   }
   default:throw Error('Onbekende actie');
  }
 }
 function reviewSnapshot(draftId){const row=one("SELECT r.snapshot FROM billing_reviews r JOIN billing_drafts d ON d.id=r.draft_id WHERE r.draft_id=? AND r.revoked_at IS NULL AND d.status='draft'",id(draftId));return row?JSON.parse(row.snapshot):null}
 function testDocument(key){return one('SELECT t.test_number,t.xml FROM billing_test_documents t JOIN billing_reviews r ON r.id=t.review_id JOIN billing_drafts d ON d.id=r.draft_id WHERE t.id=? AND r.revoked_at IS NULL AND d.status=\'draft\'',id(key))||null}
 return {state,action,reviewSnapshot,testDocument}
}
