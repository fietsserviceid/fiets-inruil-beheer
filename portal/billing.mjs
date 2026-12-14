// Private preparation only: no invoice numbering, dispatch, Exact writes or entitlement changes.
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
 CREATE TABLE IF NOT EXISTS billing_profiles(dealer_id TEXT PRIMARY KEY REFERENCES dealers(id),address TEXT NOT NULL,postcode TEXT NOT NULL,city TEXT NOT NULL,country TEXT NOT NULL,exact_ref TEXT NOT NULL);
 `);
 const ins=db.prepare('INSERT OR IGNORE INTO billing_plans VALUES(?,?,?,?,?)');
 for(const p of DEFAULT_PLANS)ins.run(p.id,p.name,p.first_cents,p.renewal_cents,p.service);
}
export function billingService(db,{uid,now,today,date,yearEnd,addDays,record}){
 const all=(sql,...args)=>db.prepare(sql).all(...args),one=(sql,...args)=>db.prepare(sql).get(...args),run=(sql,...args)=>db.prepare(sql).run(...args);
 const id=v=>{if(typeof v!=='string'||!v.trim()||v.length>160)throw Error('Ongeldige referentie');return v};
 const field=(v,max)=>{if(typeof v!=='string'||v.length>max||/[\x00-\x1f\x7f]/.test(v))throw Error('Ongeldige factuurgegevens');return v.trim()};
 const money=v=>{invoiceAmounts(v);return v};
 const dealer=v=>{const d=one('SELECT id,active FROM dealers WHERE id=?',id(v));if(!d?.active)throw Error('Kies een actieve dealer');return d};
 function state(){return {plans:all('SELECT * FROM billing_plans ORDER BY rowid'),periods:all('SELECT * FROM billing_periods ORDER BY start DESC,created_at DESC'),drafts:all('SELECT * FROM billing_drafts ORDER BY created_at DESC'),profiles:all('SELECT * FROM billing_profiles')}}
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
  switch(b.action){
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
    if(one("SELECT id FROM billing_periods WHERE previous_id=? AND status='draft'",d.period_id))throw Error('Ongeldig: annuleer eerst de vervolgperiode');
    run("UPDATE billing_drafts SET status='cancelled' WHERE id=?",d.id);run("UPDATE billing_periods SET status='cancelled' WHERE id=?",d.period_id);record(b.action,d.id);return {ok:true}
   }
   default:throw Error('Onbekende actie');
  }
 }
 return {state,action}
}
