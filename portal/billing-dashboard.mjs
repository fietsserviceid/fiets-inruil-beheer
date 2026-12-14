// Management projection only. Never infer actual revenue or payments from drafts.
export function financialDashboard(b,year){
 const reviewed=new Set(b.reviews.map(r=>r.draft_id)),readiness=new Map(b.readiness.map(r=>[r.draft_id,r.missing]));
 const periods=new Map(b.periods.map(p=>[p.id,p]));
 const zero=()=>({count:0,net_cents:0,vat_cents:0,total_cents:0});
 function add(t,x){t.count++;t.net_cents+=x.net_cents;t.vat_cents+=x.vat_cents;t.total_cents+=x.total_cents;return t}
 const years=new Set([year,year+1]);
 for(const p of b.periods)years.add(Number(p.start.slice(0,4)));
 const by_year=[...years].sort((a,b)=>a-b).map(y=>{
  const total=zero(),checked=zero(),pending=zero(),incomplete=zero(),cancelled=zero(),dealers=new Set(),planRows=new Map();
  const monthly=Array.from({length:12},(_,i)=>({month:i+1,...zero()}));
  for(const d of b.drafts){
   const p=periods.get(d.period_id);
   if(!p||Number(p.start.slice(0,4))!==y)continue;
   if(d.status==='cancelled'||p.status==='cancelled'){add(cancelled,d);continue}
   if(d.status!=='draft'||p.status!=='draft')continue;
   add(total,d);dealers.add(p.dealer_id);
   add(reviewed.has(d.id)?checked:readiness.get(d.id)?.length?incomplete:pending,d);
   const row=planRows.get(p.plan_id)||{plan_id:p.plan_id,plan_name:p.plan_name,...zero(),first_year_count:0,renewal_count:0};
   add(row,d);if(p.year_no===1)row.first_year_count++;else row.renewal_count++;
   planRows.set(p.plan_id,row);
   add(monthly[Number(p.start.slice(5,7))-1],d);
  }
  return {year:y,total,checked,pending,incomplete,cancelled,unique_dealers:dealers.size,plans:[...planRows.values()].sort((a,b)=>b.net_cents-a.net_cents),monthly};
 });
 const credits={draft:zero(),reviewed:zero(),cancelled:zero()},upgrades={draft:zero(),reviewed:zero(),cancelled:zero()};
 for(const p of b.adjustments.proposals){if(!Object.hasOwn(credits,p.status))continue;add(credits[p.status],p.snapshot.credit);if(p.snapshot.upgrade)add(upgrades[p.status],p.snapshot.upgrade.balance)}
 const mail={prepared:0,simulated:0,cancelled:0,revoked:0};
 for(const q of b.mail.queue)if(Object.hasOwn(mail,q.status))mail[q.status]++;
 return {basis:'startjaar-conceptperiode',by_year,credits,upgrades,mail,actual:{available:false,issued_cents:null,received_cents:null,outstanding_cents:null,overdue_cents:null},exact_connected:false};
}
