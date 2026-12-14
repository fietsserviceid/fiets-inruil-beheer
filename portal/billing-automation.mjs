// Configuration intentions only. This module cannot activate a live integration.
const definitions=[
 {id:'draft',name:'Automatische factuurconcepten',description:'Na akkoord op een betaald abonnement een concept voorbereiden.',blockers:['Automatische verwerking en controle op bestaande contracten nog niet aangesloten.']},
 {id:'issue',name:'Definitieve factuuruitgifte',description:'Officiële factuurnummering en definitieve PDF.',blockers:['Officiële nummerreeks en uitgifteproces nog niet ingericht.','Fiscale en administratieve controle vereist.']},
 {id:'mail',name:'Automatische factuurmail',description:'Definitieve factuur en eventuele gevalideerde UBL versturen.',blockers:['Definitieve factuuruitgifte ontbreekt.','Mailprovider, afzenderdomein en productie-verzendcontrole ontbreken.']},
 {id:'exact',name:'Verkoopboekingen naar Exact Online',description:'Goedgekeurde facturen naar de financiële administratie.',blockers:['Accountantstoestemming en API-rechten moeten worden bevestigd.','OAuth, boekingsadapter en integratietest ontbreken.']},
 {id:'payments',name:'Betaalstatus synchroniseren',description:'Ontvangen en openstaande bedragen uitlezen.',blockers:['Geen actieve Exact-koppeling of betaalreconciliatie.']},
 {id:'peppol',name:'Digitale e-facturen via Peppol',description:'Gevalideerde UBL-facturen elektronisch uitwisselen.',blockers:['Definitieve UBL-validatie en elektronische adresidentificaties ontbreken.','Peppol-dienstverlener en registratie ontbreken.']},
 {id:'renewal',name:'Automatische verlenging',description:'Een vervolgjaar automatisch activeren en factureren.',blockers:['Voorlopig handmatige verlenging; afzonderlijke besluitvorming over contractvoorwaarden vereist.']},
 {id:'reminders',name:'Automatische betaalherinneringen',description:'Herinnering op basis van gecontroleerde openstaande bedragen.',blockers:['Geen betrouwbare betaalstatus of goedgekeurd herinneringsbeleid.']},
 {id:'blocking',name:'Blokkeren bij niet-betalen',description:'Toegang beperken bij een bevestigde betalingsachterstand.',blockers:['Niet gewenst in huidige voorbereiding; beleid en afzonderlijke toestemming vereist.']}
];
export function installAutomationSettings(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS billing_automation_preferences(
 id TEXT PRIMARY KEY, desired INTEGER NOT NULL CHECK(desired IN (0,1)), updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS billing_automation_events(
 id INTEGER PRIMARY KEY, feature_id TEXT NOT NULL, desired INTEGER NOT NULL CHECK(desired IN (0,1)), at TEXT NOT NULL);
 `);
}
export function automationSettings(db,{now,record}){
 const all=(sql,...args)=>db.prepare(sql).all(...args),one=(sql,...args)=>db.prepare(sql).get(...args),run=(sql,...args)=>db.prepare(sql).run(...args);
 function state(){
  const prefs=new Map(all('SELECT id,desired,updated_at FROM billing_automation_preferences').map(p=>[p.id,p]));
  return {mode:'preparation-only',live_enabled:false,features:definitions.map(f=>({...f,desired:!!prefs.get(f.id)?.desired,updated_at:prefs.get(f.id)?.updated_at||null,active:false,activation_allowed:false})),history:all('SELECT feature_id,desired,at FROM billing_automation_events ORDER BY id DESC LIMIT 100').map(e=>({...e,desired:!!e.desired}))};
 }
 function action(b){
  if(b.action!=='billing-automation-preference')throw Error('Ongeldige actie: live activering is niet beschikbaar');
  if(b.confirmed!==true||typeof b.desired!=='boolean'||Object.keys(b).some(k=>!['action','id','desired','confirmed'].includes(k)))throw Error('Ongeldige bevestiging of instelling');
  const def=definitions.find(f=>f.id===b.id);if(!def)throw Error('Ongeldige automatisering');
  const previous=!!one('SELECT desired FROM billing_automation_preferences WHERE id=?',def.id)?.desired;
  if(previous===b.desired)return {ok:true,already:true,active:false};
  const at=now();
  run('INSERT INTO billing_automation_preferences VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET desired=excluded.desired,updated_at=excluded.updated_at',def.id,b.desired?1:0,at);
  run('INSERT INTO billing_automation_events(feature_id,desired,at) VALUES(?,?,?)',def.id,b.desired?1:0,at);
  record('billing-automation-preference',def.id+':'+(b.desired?'gewenst':'uit'));
  return {ok:true,active:false};
 }
 return {state,action};
}
