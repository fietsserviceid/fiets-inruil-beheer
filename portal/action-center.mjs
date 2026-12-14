// Read-only action list. No automatic financial, licensing or communication actions.
const dayMs=86400000;
function distance(from,to){if(!/^\d{4}-\d{2}-\d{2}$/.test(to||''))return null;const t=Date.parse(to+'T00:00:00Z');if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==to)return null;return (t-Date.parse(from+'T00:00:00Z'))/dayMs}
export function actionCenter(s,today){
 const b=s.billing||{},dealers=new Map(s.dealers.map(d=>[d.id,d])),licenses=new Map(s.licenses.map(l=>[l.id,l])),periods=new Map((b.periods||[]).map(p=>[p.id,p])),reviews=new Set((b.reviews||[]).map(r=>r.draft_id)),missing=new Map((b.readiness||[]).map(r=>[r.draft_id,r.missing])),items=[];
 function add(category,priority,id,title,detail,view,dealer_id=null,tab=null,due=null){items.push({category,priority,id:category+':'+id,title,detail,view,dealer_id,tab,due})}
 for(const r of s.requests||[])add('requests','high',r.id,'Nieuwe dealeraanvraag',r.name,'requests');
 for(const c of s.conversions||[])if(!c.seen){const l=licenses.get(c.license_id);add('conversions','high',c.license_id,'Jaarlicentie bevestigd',c.dealer_name+' · handmatig opvolgen','conversions',l?.dealer_id||null,'licenses')}
 for(const l of s.licenses||[]){
  if(!l.active||!dealers.get(l.dealer_id)?.active)continue;
  const n=distance(today,l.expires),kind=l.kind==='trial'?'Proeflicentie':'Jaarlicentie';
  if(n===null)add('licenses','normal',l.id,kind+' – einddatum controleren','Geldigheid onbekend','licenses',l.dealer_id,'licenses');
  else if(n<=30)add('licenses',n<=7?'high':'normal',l.id,kind+(n<0?' verlopen':n===0?' verloopt vandaag':' verloopt binnenkort'),n<0?(-n)+' dagen verlopen':n+' dagen resterend','licenses',l.dealer_id,'licenses',l.expires);
 }
 for(const p of periods.values()){
  if(p.status!=='draft'||!dealers.get(p.dealer_id)?.active)continue;
  const n=distance(today,p.end);
  if(n!==null&&n>=0&&n<=30)add('subscriptions','normal',p.id,'Conceptperiode eindigt binnenkort',p.plan_name+' · '+n+' dagen resterend; controleer werkelijke overeenkomst','subscriptions',p.dealer_id,'subscriptions',p.end);
 }
 for(const d of b.drafts||[]){
  const p=periods.get(d.period_id);if(d.status!=='draft'||p?.status!=='draft')continue;
  if(!dealers.get(p.dealer_id)?.active)continue;
  if(reviews.has(d.id))continue;
  const fields=missing.get(d.id)||[];
  add(fields.length?'missing':'review',fields.length?'normal':'high',d.id,fields.length?'Factuurgegevens ontbreken':'Factuurconcept controleren',fields.length?fields.join(', '):p.plan_name,'billing',p.dealer_id,'finance');
 }
 for(const p of b.adjustments?.proposals||[])if(p.status==='draft'){
  const id=p.snapshot?.original?.dealer_id;if(!dealers.get(id)?.active)continue;
  add('credits','normal',p.id,p.kind==='upgrade'?'Overstapvoorstel controleren':'Creditvoorstel controleren','Oorspronkelijke factuur: '+p.snapshot.original.reference,'adjustments',id,'finance');
 }
 const drafts=new Map((b.drafts||[]).map(d=>[d.id,d]));
 for(const q of b.mail?.queue||[])if(q.status==='prepared'&&!q.revoked_at){
  const d=drafts.get(q.draft_id),p=periods.get(d?.period_id);
  if(d?.status!=='draft'||!reviews.has(d.id)||!dealers.get(p?.dealer_id)?.active)continue;
  add('mail','normal',q.id,'Factuurmail voorbereid','Alleen lokale simulatie beschikbaar','mail',p.dealer_id,'mail');
 }
 const categories=[['requests','Dealeraanvragen'],['conversions','Nieuwe jaarlicenties'],['licenses','Licenties'],['subscriptions','Conceptperioden'],['missing','Ontbrekende factuurgegevens'],['review','Factuurcontrole'],['credits','Credit & verrekening'],['mail','Factuurmails']].map(([id,label])=>({id,label,count:items.filter(i=>i.category===id).length}));
 items.sort((a,b)=>(a.priority==='high'?0:1)-(b.priority==='high'?0:1)||(a.due||'9999').localeCompare(b.due||'9999')||a.id.localeCompare(b.id));
 return {as_of:today,mode:'manual-only',total:items.length,high:items.filter(i=>i.priority==='high').length,categories,items};
}
