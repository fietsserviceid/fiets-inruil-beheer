
// === Utilities ===
async function sha256(str){
  const buf=new TextEncoder().encode(str);
  const hash=await crypto.subtle.digest('SHA-256',buf);
  return Array.from(new Uint8Array(hash)).map(b=>b.toString(16).padStart(2,'0')).join('');
}
function base32ToBytes(base32){
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits='';
  for(const c of base32){ const i=alphabet.indexOf(c); if(i<0) continue; bits+=i.toString(2).padStart(5,'0'); }
  const out=[]; for(let i=0;i+8<=bits.length;i+=8) out.push(parseInt(bits.substring(i,i+8),2));
  return new Uint8Array(out);
}
async function generateTOTP(secret){
  const key=await crypto.subtle.importKey('raw',base32ToBytes(secret),{name:'HMAC',hash:'SHA-1'},false,['sign']);
  const counter=Math.floor(Date.now()/30000);
  const buf=new ArrayBuffer(8); new DataView(buf).setUint32(4,counter);
  const hmac=await crypto.subtle.sign('HMAC',key,buf);
  const bytes=new Uint8Array(hmac); const offset=bytes[19]&0xf;
  const binary=((bytes[offset]&0x7f)<<24)|((bytes[offset+1]&0xff)<<16)|((bytes[offset+2]&0xff)<<8)|(bytes[offset+3]&0xff);
  return (binary%1000000).toString().padStart(6,'0');
}

// === Auth ===
let ADMINS=[]; let DEALERS=[]; let editingDealer=null;
fetch('./admins.json').then(r=>r.json()).then(j=>{ADMINS=j.admins;});
async function startLogin(){
  const u=document.getElementById('username').value;
  const p=document.getElementById('password').value;
  const hash=await sha256(p);
  const admin=ADMINS.find(a=>a.username===u && a.passwordHash===hash);
  if(!admin){ document.getElementById('login-msg').textContent='Onjuiste gegevens'; return; }
  sessionStorage.setItem('fsid_admin',JSON.stringify(admin));
  document.getElementById('login-screen').style.display='none';
  document.getElementById('totp-screen').style.display='block';
}
async function verifyTOTP(){
  const admin=JSON.parse(sessionStorage.getItem('fsid_admin'));
  const code=document.getElementById('totp').value;
  const valid=await generateTOTP(admin.totpSecret);
  if(code===valid){
    document.getElementById('totp-screen').style.display='none';
    document.getElementById('app').style.display='block';
    // Navigation preference only; never use URL parameters as authentication.
    const destination=new URLSearchParams(location.search).get('onderdeel');
    if(destination==='dealers')showDealers();
    if(destination==='licenties')showCodes();
  }else{
    document.getElementById('totp-msg').textContent='Ongeldige code';
  }
}
function logout(){ ghTokenMemory=''; try { localStorage.removeItem('ghToken'); sessionStorage.removeItem('ghToken'); sessionStorage.removeItem('fsid_admin'); } catch {} location.reload(); }

// === Settings (codes + dealers) ===
// Legacy admin portal: keep the access token only in memory for the current page.
let ghTokenMemory='';
try { localStorage.removeItem('ghToken'); sessionStorage.removeItem('ghToken'); } catch {}

let GH={owner:'fietsserviceid',repo:'fiets-inruil-calculator',path:'codes.json',branch:'main'};
let GHD={owner:'fietsserviceid',repo:'fiets-inruil-beheer',path:'docs/dealers.json',branch:'main'};
function openSettings(){
  const d=document.getElementById('settingsDialog');
  document.getElementById('ghOwner').value=GH.owner;
  document.getElementById('ghRepo').value=GH.repo;
  document.getElementById('ghPath').value=GH.path;
  document.getElementById('ghBranch').value=GH.branch;
  document.getElementById('ghDOwner').value=GHD.owner;
  document.getElementById('ghDRepo').value=GHD.repo;
  document.getElementById('ghDPath').value=GHD.path;
  document.getElementById('ghDBranch').value=GHD.branch;
  document.getElementById('ghToken').value='';
  d.showModal();
}
function closeSettings(){ document.getElementById('ghToken').value=''; document.getElementById('settingsDialog').close(); }
function saveSettings(){
  GH.owner=document.getElementById('ghOwner').value.trim()||GH.owner;
  GH.repo=document.getElementById('ghRepo').value.trim()||GH.repo;
  GH.path=document.getElementById('ghPath').value.trim()||GH.path;
  GH.branch=document.getElementById('ghBranch').value.trim()||GH.branch;
  GHD.owner=document.getElementById('ghDOwner').value.trim()||GHD.owner;
  GHD.repo=document.getElementById('ghDRepo').value.trim()||GHD.repo;
  GHD.path=document.getElementById('ghDPath').value.trim()||GHD.path;
  GHD.branch=document.getElementById('ghDBranch').value.trim()||GHD.branch;
  const t=document.getElementById('ghToken').value.trim(); if(t) ghTokenMemory=t;
  closeSettings();
}
function ghHeaders(){ const h={'Accept':'application/vnd.github+json'}; const t=ghTokenMemory; if(t) h['Authorization']='Bearer '+t; return h; }

// === Dealers (autosave to GitHub) ===
let DEALERS_SHA=null;
function setDealersStatus(m){ document.getElementById('dealers-status').textContent=m||''; }
async function loadDealersFromGitHub(){
  try{
    setDealersStatus('Laden...');
    const url=`https://api.github.com/repos/${GHD.owner}/${GHD.repo}/contents/${GHD.path}?ref=${GHD.branch}`;
    const res=await fetch(url,{headers:ghHeaders()});
    if(!res.ok){ const txt=await res.text(); throw new Error('GET dealers: '+res.status+' '+txt); }
    const data=await res.json();
    DEALERS_SHA=data.sha; const content=atob(data.content.replace(/\n/g,''));
    DEALERS=JSON.parse(content);
    renderDealers(DEALERS);
    setDealersStatus('Gereed.');
  }catch(e){ console.error(e); setDealersStatus('Kon dealers.json niet laden: '+e.message); }
}
function showDealers(){ document.getElementById('dealers-screen').style.display='block'; document.getElementById('codes-screen').style.display='none'; loadDealersFromGitHub(); }
function renderDealers(list){
  const tbody=document.querySelector('#dealersTable tbody');
  tbody.replaceChildren();
  list.forEach(d=>{
    const row=document.createElement('tr');
    for(const value of [d.name,d.city,d.code,d.active?'✓':'✗']){
      const td=document.createElement('td');td.textContent=String(value??'');row.appendChild(td);
    }
    const actions=document.createElement('td');
    for(const [text,fn] of [['✏️',()=>editDealer(d.id)],['🗑️',()=>deleteDealer(d.id)]]){
      const button=document.createElement('button');button.type='button';button.textContent=text;button.addEventListener('click',fn);actions.appendChild(button);
    }
    row.appendChild(actions);tbody.appendChild(row);
  });
}
function filterDealers(){ const q=document.getElementById('dealerSearch').value.toLowerCase(); renderDealers(DEALERS.filter(d=> (String(d.name||'').toLowerCase().includes(q)||String(d.city||'').toLowerCase().includes(q)||String(d.code||'').toLowerCase().includes(q)))); }
function nextDealerCode(){ let max=0; const re=/^DLR-(\d{4})$/i; for(const d of DEALERS){ const m=String(d.code||'').match(re); if(m) max=Math.max(max, parseInt(m[1],10)); } const n=String(max+1).padStart(4,'0'); return `DLR-${n}`; }
function formGenerateCode(){ document.getElementById('form-code').value=nextDealerCode(); }
function newDealer(){ editingDealer=null; document.getElementById('dealer-form-title').textContent='Nieuwe dealer'; document.getElementById('form-name').value=''; document.getElementById('form-city').value=''; document.getElementById('form-code').value=nextDealerCode(); document.getElementById('form-active').checked=true; document.getElementById('dealer-form').style.display='block'; }
function cancelDealerForm(){ document.getElementById('dealer-form').style.display='none'; }
function editDealer(id){ const d=DEALERS.find(x=>x.id===id); if(!d) return; editingDealer=d; document.getElementById('dealer-form-title').textContent='Dealer bewerken'; document.getElementById('form-name').value=d.name||''; document.getElementById('form-city').value=d.city||''; document.getElementById('form-code').value=d.code||''; document.getElementById('form-active').checked=!!d.active; document.getElementById('dealer-form').style.display='block'; }
function deleteDealer(id){ if(!confirm('Weet je zeker dat je deze dealer wilt verwijderen?')) return; DEALERS=DEALERS.filter(d=>d.id!==id); renderDealers(DEALERS); saveDealersToGitHub('delete'); }
async function saveDealersToGitHub(action){
  if(!DEALERS){ alert('Nog geen dealers geladen.'); return; }
  const t=ghTokenMemory; if(!t){ alert('Voer eerst je GitHub token in bij Instellingen.'); try{openSettings();}catch(_){} return; }
  try{
    const btn=document.getElementById('dealerSaveBtn'); if(btn){ btn.disabled=true; btn.textContent='Opslaan…'; }
    setDealersStatus('Opslaan…');
    const jsonStr=JSON.stringify(DEALERS,null,2)+'\n';
    const b64=btoa(unescape(encodeURIComponent(jsonStr)));
    const url=`https://api.github.com/repos/${GHD.owner}/${GHD.repo}/contents/${GHD.path}`;
    const message = action==='update'? 'Fiets Service ID beheer: dealer bijgewerkt' : action==='create'? 'Fiets Service ID beheer: dealer toegevoegd' : action==='delete'? 'Fiets Service ID beheer: dealer verwijderd' : 'Fiets Service ID beheer: update dealers.json';
    const body={message,content:b64,sha:DEALERS_SHA,branch:GHD.branch};
    const res=await fetch(url,{method:'PUT',headers:{...ghHeaders(),'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!res.ok){ const txt=await res.text(); throw new Error('PUT dealers: '+res.status+' '+txt); }
    const result=await res.json(); DEALERS_SHA=result.content.sha; setDealersStatus('Opgeslagen ✔');
  }catch(e){ console.error(e); setDealersStatus('Opslaan mislukt: '+e.message); }
  finally{ const btn=document.getElementById('dealerSaveBtn'); if(btn){ btn.disabled=false; btn.textContent='Opslaan'; } }
}
function saveDealer(){
  const name=document.getElementById('form-name').value.trim();
  const city=document.getElementById('form-city').value.trim();
  const code=document.getElementById('form-code').value.trim();
  const active=document.getElementById('form-active').checked;
  if(!name||!city||!code){ alert('Naam, stad en code zijn verplicht.'); return; }
  let action='update';
  if(editingDealer){ editingDealer.name=name; editingDealer.city=city; editingDealer.code=code; editingDealer.active=active; }
  else{ const id='d'+Math.floor(Math.random()*1e9).toString(36); DEALERS.push({id,name,city,code,active}); action='create'; }
  document.getElementById('dealer-form').style.display='none';
  renderDealers(DEALERS);
  saveDealersToGitHub(action);
}

// === Codes ===
let CODES_FULL=null; let CODES_SHA=null; let CODES_VIEW=[]; let DEALERS_LIST=[];
async function ensureDealersLoaded(force=false){
  if(!force && DEALERS_LIST.length) return;
  try{
    const apiUrl=`https://api.github.com/repos/${GHD.owner}/${GHD.repo}/contents/${GHD.path}?ref=${GHD.branch}`;
    let dealers=null;
    const res=await fetch(apiUrl,{headers:ghHeaders()});
    if(res.ok){ const data=await res.json(); const content=atob(data.content.replace(/\n/g,'')); dealers=JSON.parse(content); }
    else{ const raw=`https://raw.githubusercontent.com/${GHD.owner}/${GHD.repo}/${GHD.branch}/${GHD.path}`; const r2=await fetch(raw); if(!r2.ok){ const txt=await res.text().catch(()=> ''); throw new Error('GET dealers (datalist): '+res.status+' '+txt); } dealers=await r2.json(); }
    DEALERS_LIST=Array.isArray(dealers)? dealers:[]; renderDealerDatalist();
  }catch(e){ console.warn('Dealers laden voor datalist mislukt (optioneel):',e); }
}
function renderDealerDatalist(){
  const dl=document.getElementById('dealerNames'); if(!dl) return;
  dl.innerHTML=(DEALERS_LIST||[]).filter(d=>d.active!==false).map(d=>`<option value="${escapeHtml(d.name)}"></option>`).join('');
}
async function reloadDealers(){ try{ setCodesStatus('Dealers herladen...'); await ensureDealersLoaded(true); renderDealerDatalist(); setCodesStatus('Dealers bijgewerkt ✔'); }catch(e){ console.error(e); setCodesStatus('Herladen dealers mislukt: '+e.message);} }
async function showCodes(){ document.getElementById('dealers-screen').style.display='none'; document.getElementById('codes-screen').style.display='block'; await ensureDealersLoaded(true); renderDealerDatalist(); loadCodesFromGitHub(); }
function setCodesStatus(m){ document.getElementById('codes-status').textContent=m||''; }
function escapeHtml(s){ return s ? String(s).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'':'&#39;'}[m])) : ''; }
function ghCodesUrl(){ return `https://api.github.com/repos/${GH.owner}/${GH.repo}/contents/${GH.path}?ref=${GH.branch}`; }
async function loadCodesFromGitHub(){ try{ setCodesStatus('Laden...'); const res=await fetch(ghCodesUrl(),{headers:ghHeaders()}); if(!res.ok){ const txt=await res.text(); throw new Error('GET codes: '+res.status+' '+txt); } const data=await res.json(); CODES_SHA=data.sha; const content=atob(data.content.replace(/\n/g,'')); CODES_FULL=JSON.parse(content); CODES_VIEW=[...CODES_FULL.codes]; renderDealerDatalist(); filterCodes(); document.getElementById('codes-meta').textContent=`version: ${CODES_FULL.version} • price_eur_per_year: €${CODES_FULL.price_eur_per_year}`; setCodesStatus('Gereed.'); }catch(e){ console.error(e); setCodesStatus('Kon codes.json niet laden: '+e.message); }}
// Renewal overview: civil calendar dates in the Netherlands, never expose codes in drafts.
function licenseToday(date=new Date()){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day;
}
function licenseDate(v){
 if(typeof v!=='string')return null;
 const dutch=/^(\d{2})-(\d{2})-(\d{4})$/.exec(v);
 if(dutch)v=dutch[3]+'-'+dutch[2]+'-'+dutch[1];
 if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)return null;
 return v;
}
function licenseStatus(entry,today=licenseToday()){
 if(entry.active!==true)return {key:'inactive',label:'Inactief',days:null};
 const raw=entry.expires??entry.valid_until,expiry=licenseDate(raw);
 if(!raw)return {key:'unknown',label:'Geen centrale vervaldatum',days:null};
 if(!expiry)return {key:'unknown',label:'Controleer vervaldatum',days:null};
 const days=Math.round((Date.parse(expiry)-Date.parse(today))/86400000);
 return {key:days<0?'expired':days<=7?'7':days<=14?'14':days<=30?'30':'valid',label:days<0?'Verlopen':days===0?'Verloopt vandaag':days+' dagen',days,expiry};
}
function nextLicenseYear(expiry,today=licenseToday()){
 const old=licenseDate(expiry),start=old&&old>today?old:today;
 const [y,m,d]=start.split('-').map(Number),last=new Date(Date.UTC(y+1,m,0)).getUTCDate();
 return (y+1)+'-'+String(m).padStart(2,'0')+'-'+String(Math.min(d,last)).padStart(2,'0');
}
function refreshLicenseOverview(){
 const el=document.getElementById('renewalSummary');if(!el||!CODES_FULL)return;
 const counts={expired:0,'7':0,'14':0,'30':0,valid:0,unknown:0,inactive:0};
 for(const c of CODES_FULL.codes)counts[licenseStatus(c).key]++;
 el.textContent='Verlopen: '+counts.expired+' · 0–7 dagen: '+counts['7']+' · 8–14 dagen: '+counts['14']+' · 15–30 dagen: '+counts['30']+' · >30 dagen: '+counts.valid+' · Onbekende datum: '+counts.unknown+' · Inactief: '+counts.inactive;
}
function prepareRenewal(entry){
 if(entry.active!==true){alert('Activeer deze licentie niet automatisch; controleer eerst de dealer.');return}
 const old=entry.expires??entry.valid_until;
 if(!licenseDate(old)){alert('Geen betrouwbare vervaldatum. Controleer de huidige licentie en vul eerst handmatig de datum in.');return}
 const next=nextLicenseYear(old);
 if(!confirm('Verleng deze licentie tot en met '+next+'? De wijziging wordt pas definitief na Opslaan naar GitHub.'))return;
 entry.expires=next;filterCodes();setCodesStatus('Verlenging voorbereid; sla op naar GitHub.');
}
function draftRenewal(entry){
 const st=licenseStatus(entry);if(!st.expiry||entry.active!==true)return;
 const dealer=String(entry.note||'').trim();
 const subject=st.days<0?'Verlenging Fiets Service ID licentie':'Fiets Service ID licentie verlengen';
 const body='Beste '+(dealer||'dealer')+',\n\n'+(st.days<0?'Uw licentie is verlopen op ':'Uw licentie is geldig tot en met ')+st.expiry.split('-').reverse().join('-')+'. Wilt u uw licentie verlengen? Neem dan contact op met Fiets Service ID. Uw bestaande installatiecode kan behouden blijven.\n\nMet vriendelijke groet,\nFiets Service ID';
 document.getElementById('renewalDraftText').value='Onderwerp: '+subject+'\n\n'+body;
 document.getElementById('renewalDraft').showModal();
}
function renderCodes(list){
  const tbody=document.querySelector('#codesTable tbody');tbody.replaceChildren();
  refreshLicenseOverview();
  for(const entry of list){
    const row=document.createElement('tr'),codeCell=document.createElement('td');
    codeCell.style.fontFamily='monospace';codeCell.textContent=String(entry.code??'');row.appendChild(codeCell);
    for(const [field,type,value] of [['note','text',entry.note??''],['active','checkbox',entry.active],['expires','date',licenseDate(entry.expires??entry.valid_until)??'']]){
      const td=document.createElement('td'),input=document.createElement('input');
      input.type=type;input.dataset.field=field;input.dataset.code=String(entry.code??'');
      if(type==='checkbox'){input.checked=!!value;td.style.textAlign='center'}else{input.value=String(value);if(field==='note'){input.setAttribute('list','dealerNames');input.style.width='95%'}}
      input.addEventListener('change',onCodeFieldChange);
      if(type!=='checkbox')input.addEventListener('input',onCodeFieldChange);
      td.appendChild(input);row.appendChild(td);
    }
    const statusCell=document.createElement('td'),st=licenseStatus(entry);statusCell.textContent=st.label;row.appendChild(statusCell);
    const actions=document.createElement('td');
    if(st.expiry&&entry.active===true){for(const [label,fn] of [['+ 1 jaar',()=>prepareRenewal(entry)],['Mailconcept',()=>draftRenewal(entry)]]){const btn=document.createElement('button');btn.type='button';btn.className='btn-secondary';btn.textContent=label;btn.addEventListener('click',fn);actions.appendChild(btn)}}
    row.appendChild(actions);tbody.appendChild(row);
  }
}
function onCodeFieldChange(e){ const field=e.target.getAttribute('data-field'); const code=e.target.getAttribute('data-code'); const obj=CODES_FULL?.codes?.find(x=>x.code===code); if(!obj) return; if(field==='active'){ obj.active=e.target.checked; } else if(field==='note'){ const val=e.target.value; const n=String(val||'').toLowerCase(); const ok=(DEALERS_LIST||[]).some(d=> (d.active!==false) && String(d.name||'').toLowerCase()===n); if(!ok){ e.target.setCustomValidity('Kies een dealer uit de lijst'); e.target.reportValidity(); return; } e.target.setCustomValidity(''); obj.note=val; } else if(field==='expires'){ obj.expires=e.target.value? e.target.value:null; } refreshLicenseOverview(); }
function filterCodes(){ const q=document.getElementById('codesSearch').value.toLowerCase(); if(!CODES_FULL) return; const status=document.getElementById('renewalFilter').value; CODES_VIEW=CODES_FULL.codes.filter(c=>(String(c.code||'').toLowerCase().includes(q)||String(c.note||'').toLowerCase().includes(q))&&(status==='all'||licenseStatus(c).key===status||(status==='soon'&&['7','14','30'].includes(licenseStatus(c).key)))); renderCodes(CODES_VIEW); }
async function saveCodesToGitHub(){ if(!CODES_FULL){ alert('Nog geen codes geladen.'); return; } const t=ghTokenMemory; if(!t){ alert('Voer eerst je GitHub token in bij Instellingen.'); return; } try{ setCodesStatus('Opslaan...'); const newObj={ ...CODES_FULL, version:Number(CODES_FULL.version||0)+1, codes:CODES_FULL.codes }; const jsonStr=JSON.stringify(newObj,null,2)+'\n'; const b64=btoa(unescape(encodeURIComponent(jsonStr))); const url=`https://api.github.com/repos/${GH.owner}/${GH.repo}/contents/${GH.path}`; const body={ message:'Fiets Service ID beheer: update codes.json (active/expires/note)', content:b64, sha:CODES_SHA, branch:GH.branch }; const res=await fetch(url,{method:'PUT',headers:{...ghHeaders(),'Content-Type':'application/json'},body:JSON.stringify(body)}); if(!res.ok){ const txt=await res.text(); throw new Error('PUT codes: '+res.status+' '+txt); } const result=await res.json(); CODES_SHA=result.content.sha; CODES_FULL.version=newObj.version; document.getElementById('codes-meta').textContent=`version: ${CODES_FULL.version} • price_eur_per_year: €${CODES_FULL.price_eur_per_year}`; setCodesStatus('Opgeslagen ✔'); }catch(e){ console.error(e); setCodesStatus('Opslaan mislukt: '+e.message); }}
