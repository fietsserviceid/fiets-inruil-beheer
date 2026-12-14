// Local mail preparation only. No transport, credentials, SMTP, worker, or external calls.
export function installMail(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS billing_mail_queue(
 id TEXT PRIMARY KEY,review_id TEXT NOT NULL UNIQUE REFERENCES billing_reviews(id),
 created_at TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('prepared','simulated','cancelled','revoked')),
 recipient TEXT NOT NULL,subject TEXT NOT NULL,body TEXT NOT NULL,attachment_plan TEXT NOT NULL,
 updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS billing_mail_events(id INTEGER PRIMARY KEY,queue_id TEXT NOT NULL REFERENCES billing_mail_queue(id),
 at TEXT NOT NULL,event TEXT NOT NULL CHECK(event IN ('prepared','simulated','cancelled','revoked')));
 `);
}
const eur=n=>new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR'}).format(n/100);
export function mailService(db,{uid,now,record}){
 const all=(sql,...args)=>db.prepare(sql).all(...args),one=(sql,...args)=>db.prepare(sql).get(...args),run=(sql,...args)=>db.prepare(sql).run(...args);
 const event=(id,type,at)=>{run('INSERT INTO billing_mail_events(queue_id,at,event) VALUES(?,?,?)',id,at,type);record('billing-mail-'+type,id)};
 const state=()=>({enabled:false,mode:'simulation-only',queue:all('SELECT q.*,r.draft_id,r.revoked_at FROM billing_mail_queue q JOIN billing_reviews r ON r.id=q.review_id ORDER BY q.created_at DESC').map(q=>({...q,attachment_plan:JSON.parse(q.attachment_plan)})),events:all('SELECT queue_id,at,event FROM billing_mail_events ORDER BY id DESC')});
 function revoke(reviewId){
  const q=one("SELECT id FROM billing_mail_queue WHERE review_id=? AND status IN ('prepared','simulated')",reviewId);
  if(q){const at=now();run("UPDATE billing_mail_queue SET status='revoked',updated_at=? WHERE id=?",at,q.id);event(q.id,'revoked',at)}
 }
 function action(b){
  if(b.confirmed!==true)throw Error('Ongeldige bevestiging voor mailvoorbereiding');
  if(typeof b.id!=='string'||!b.id||b.id.length>160)throw Error('Ongeldige referentie');
  if(b.action==='billing-mail-prepare'){
   const r=one("SELECT r.id,r.snapshot,p.dealer_id,d.active,d.email FROM billing_reviews r JOIN billing_drafts f ON f.id=r.draft_id JOIN billing_periods p ON p.id=f.period_id JOIN dealers d ON d.id=p.dealer_id WHERE r.draft_id=? AND r.revoked_at IS NULL AND f.status='draft' AND p.status='draft'",b.id);
   if(!r||!r.active)throw Error('Ongeldig: kies een actief gecontroleerd concept');
   const s=JSON.parse(r.snapshot),recipient=s.dealer.email;
   if(typeof recipient!=='string'||recipient.length>254||!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipient)||recipient!==r.email)throw Error('Ongeldig: controleer het actuele e-mailadres en heropen zo nodig het concept');
   const old=one('SELECT id,status FROM billing_mail_queue WHERE review_id=?',r.id);
   if(old)return {ok:true,already:true,...old};
   const id=uid(),at=now(),subject='CONCEPT – Fiets Service ID | '+s.description;
   if(/[\r\n]/.test(subject))throw Error('Ongeldig onderwerp');
   const body=['Beste '+s.dealer.name+',','','Bedankt voor uw vertrouwen in Fiets Service ID.','Hierbij het voorbeeld van de begeleidende factuurmail voor '+s.description+'.','','Abonnementsperiode: '+s.period.start+' t/m '+s.period.end,'Totaal inclusief btw: '+eur(s.amounts.total_cents),'Voorgestelde betaaltermijn: '+s.payment_days+' dagen.','','Dit is uitsluitend een intern mailconcept. Er is geen factuur uitgegeven en u hoeft niets te betalen.','','Met vriendelijke groet,','Fiets Service ID','info@fietsserviceid.nl'].join('\n');
   const plan=[{format:'PDF',status:'concept beschikbaar',attached:false},{format:'UBL/XML',status:'wacht op definitieve gevalideerde e-factuur',attached:false}];
   run("INSERT INTO billing_mail_queue VALUES(?,?,?,'prepared',?,?,?,?,?)",id,r.id,at,recipient,subject,body,JSON.stringify(plan),at);
   event(id,'prepared',at);return {ok:true,id,status:'prepared'};
  }
  const q=one("SELECT q.*,r.revoked_at,r.snapshot,d.active,d.email FROM billing_mail_queue q JOIN billing_reviews r ON r.id=q.review_id JOIN billing_drafts f ON f.id=r.draft_id JOIN billing_periods p ON p.id=f.period_id JOIN dealers d ON d.id=p.dealer_id WHERE q.id=?",b.id);
  if(!q)throw Error('Ongeldig mailconcept');
  if(b.action==='billing-mail-simulate'){
   if(q.revoked_at||!q.active||q.email!==q.recipient||!['prepared','simulated'].includes(q.status))throw Error('Ongeldig: mailconcept niet meer actueel of geannuleerd');
   if(q.status==='simulated')return {ok:true,already:true,id:q.id,status:q.status};
   const at=now();run("UPDATE billing_mail_queue SET status='simulated',updated_at=? WHERE id=?",at,q.id);event(q.id,'simulated',at);return {ok:true,status:'simulated'};
  }
  if(b.action==='billing-mail-cancel'){
   if(!['prepared','simulated'].includes(q.status))throw Error('Ongeldig: mailconcept is niet actief');
   const at=now();run("UPDATE billing_mail_queue SET status='cancelled',updated_at=? WHERE id=?",at,q.id);event(q.id,'cancelled',at);return {ok:true,status:'cancelled'};
  }
  throw Error('Onbekende actie');
 }
 return {state,action,revoke};
}
