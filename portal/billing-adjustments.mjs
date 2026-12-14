// Preparation only: no credit-note issuance, refunds, payments, booking or entitlement changes.
export function installAdjustments(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS billing_credit_sources(
 id TEXT PRIMARY KEY,dealer_id TEXT NOT NULL REFERENCES dealers(id),reference TEXT NOT NULL COLLATE NOCASE UNIQUE,
 invoice_date TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('calculator','service')),
 start TEXT NOT NULL,end TEXT NOT NULL,net_cents INTEGER NOT NULL,paid INTEGER NOT NULL CHECK(paid IN (0,1)),
 created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS billing_adjustments(
 id TEXT PRIMARY KEY,source_id TEXT NOT NULL REFERENCES billing_credit_sources(id),
 kind TEXT NOT NULL CHECK(kind IN ('credit','upgrade')),reason TEXT NOT NULL,created_at TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('draft','reviewed','cancelled')),reviewed_at TEXT,
 snapshot TEXT NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS billing_one_upgrade ON billing_adjustments(source_id) WHERE kind='upgrade' AND status<>'cancelled';
 `);
}
const DAY=86400000;
export function daysInclusive(start,end){
 const n=(Date.parse(end+'T00:00:00Z')-Date.parse(start+'T00:00:00Z'))/DAY+1;
 if(!Number.isSafeInteger(n)||n<1||n>366)throw Error('Ongeldige jaarperiode');
 return n;
}
export function prorata(net,start,end,change){
 const total=daysInclusive(start,end);
 if(change<start||change>end)throw Error('Ongeldige overstapdatum: kies een datum binnen de betaalde periode');
 const remaining=daysInclusive(change,end);
 return {total_days:total,remaining_days:remaining,credit_cents:Math.round(net*remaining/total)};
}
export function adjustmentService(db,{uid,now,date,yearEnd,record,invoiceAmounts}){
 const all=(sql,...args)=>db.prepare(sql).all(...args),one=(sql,...args)=>db.prepare(sql).get(...args),run=(sql,...args)=>db.prepare(sql).run(...args);
 const text=(v,max)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max||/[\x00-\x1f\x7f]/.test(v))throw Error('Ongeldige invoer');return v.trim()};
 const money=v=>{invoiceAmounts(v);if(v<=0)throw Error('Ongeldig bedrag');return v};
 const dealer=v=>{const d=one('SELECT id,active FROM dealers WHERE id=?',text(v,160));if(!d?.active)throw Error('Kies een actieve dealer');return d};
 const source=v=>{const s=one('SELECT * FROM billing_credit_sources WHERE id=?',text(v,160));if(!s)throw Error('Onbekende oorspronkelijke factuur');dealer(s.dealer_id);return s};
 const used=s=>all("SELECT snapshot FROM billing_adjustments WHERE source_id=? AND status<>'cancelled'",s.id).reduce((n,r)=>n+JSON.parse(r.snapshot).credit.net_cents,0);
 const state=()=>({sources:all('SELECT * FROM billing_credit_sources ORDER BY created_at DESC').map(s=>({...s,available_cents:s.net_cents-used(s)})),proposals:all('SELECT * FROM billing_adjustments ORDER BY created_at DESC').map(x=>({...x,snapshot:JSON.parse(x.snapshot)}))});
 function action(b){
  switch(b.action){
   case 'billing-source-create':{
    if(b.confirmed!==true||b.no_external_credits!==true)throw Error('Ongeldige bevestiging: controleer originele factuur en bevestig dat er geen eerdere externe credits zijn');
    const d=dealer(b.dealer_id),reference=text(b.reference,100),kind=b.kind;
    if(!['calculator','service'].includes(kind))throw Error('Ongeldig oorspronkelijk pakket');
    if(/^TEST[- ]/i.test(reference))throw Error('Ongeldig: een testdocument is geen oorspronkelijke factuur');
    const start=date(b.start),end=date(b.end),invoice_date=date(b.invoice_date);
    daysInclusive(start,end);
    const net=money(b.net_cents);
    // Existing external invoices are entered manually; original reference must be unique.
    const key=uid();
    run('INSERT INTO billing_credit_sources VALUES(?,?,?,?,?,?,?,?,?,?)',key,d.id,reference,invoice_date,kind,start,end,net,b.paid===true?1:0,now());
    record(b.action,key);return {ok:true,id:key};
   }
   case 'billing-adjustment-create':{
    if(b.confirmed!==true)throw Error('Ongeldige bevestiging: voorstel vereist handmatige controle');
    const s=source(b.source_id),reason=text(b.reason,400),kind=b.kind;
    let credit,upgrade=null;
    const available=s.net_cents-used(s);
    if(kind==='credit'){
     credit=money(b.credit_cents);
    }else if(kind==='upgrade'){
     if(s.kind!=='calculator'||!s.paid)throw Error('Ongeldig: overstap vereist een gecontroleerde betaalde calculatorfactuur');
     const p=one('SELECT * FROM billing_plans WHERE id=? AND service=1',text(b.plan_id,160));if(!p)throw Error('Ongeldig servicepakket: kies een pakket inclusief calculator');
     const change=date(b.change_date);
     if(!['first','renewal'].includes(b.tariff))throw Error('Ongeldig tarief');
     const calc=prorata(s.net_cents,s.start,s.end,change);
     credit=calc.credit_cents;
     if(credit<=0)throw Error('Ongeldige verrekening: geen resterend tegoed');
     // A full new service year at the explicitly chosen tariff. Not a change to an existing agreement.
     const price=b.tariff==='first'?p.first_cents:p.renewal_cents;
     if(credit>price)throw Error('Ongeldige verrekening: tegoed is hoger dan pakketprijs; handmatige beoordeling vereist');
     const full=invoiceAmounts(price),refund=invoiceAmounts(credit);
     upgrade={plan_id:p.id,plan_name:p.name,tariff:b.tariff,start:change,end:yearEnd(change),...calc,package:full,balance:{net_cents:full.net_cents-refund.net_cents,vat_cents:full.vat_cents-refund.vat_cents,total_cents:full.total_cents-refund.total_cents}};
    }else throw Error('Ongeldig voorsteltype');
    if(credit>available)throw Error('Ongeldig: creditbedrag overschrijdt resterend oorspronkelijk bedrag');
    const usedVat=all("SELECT snapshot FROM billing_adjustments WHERE source_id=? AND status<>'cancelled'",s.id).reduce((n,r)=>n+JSON.parse(r.snapshot).credit.vat_cents,0);
    if(usedVat+invoiceAmounts(credit).vat_cents>invoiceAmounts(s.net_cents).vat_cents)throw Error('Ongeldig: btw-afronding vereist handmatige beoordeling');
    const key=uid(),snap={schema:'fsi-correctievoorstel-v1',status:'CONCEPT – NIET BOEKEN, BETALEN OF VERSTUREN',original:{reference:s.reference,invoice_date:s.invoice_date,kind:s.kind,start:s.start,end:s.end,net_cents:s.net_cents,paid:!!s.paid,dealer_id:s.dealer_id},reason,credit:{...invoiceAmounts(credit),vat_rate:21},upgrade};
    run("INSERT INTO billing_adjustments VALUES(?,?,?,?,?,'draft',NULL,?)",key,s.id,kind,reason,now(),JSON.stringify(snap));
    record(b.action,key);return {ok:true,id:key,...snap};
   }
   case 'billing-adjustment-review':{
    if(b.confirmed!==true)throw Error('Ongeldige bevestiging');
    const p=one("SELECT * FROM billing_adjustments WHERE id=? AND status='draft'",text(b.id,160));if(!p)throw Error('Ongeldig: onbekend of reeds gecontroleerd voorstel');
    source(p.source_id);run("UPDATE billing_adjustments SET status='reviewed',reviewed_at=? WHERE id=?",now(),p.id);record(b.action,p.id);return {ok:true};
   }
   case 'billing-adjustment-cancel':{
    if(b.confirmed!==true)throw Error('Ongeldige bevestiging');
    const p=one("SELECT * FROM billing_adjustments WHERE id=? AND status<>'cancelled'",text(b.id,160));if(!p)throw Error('Ongeldig: onbekend voorstel');
    run("UPDATE billing_adjustments SET status='cancelled' WHERE id=?",p.id);record(b.action,p.id);return {ok:true};
   }
   default:throw Error('Onbekende actie');
  }
 }
 return {state,action};
}
