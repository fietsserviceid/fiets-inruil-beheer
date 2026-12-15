// Aggregate product counts, not customer or device tracking.
const EVENTS = new Set(['open','valuation_complete','offer_created','offer_download','offer_print_requested','app_installed','license_activated','trial_request_click','license_request_click','help_opened','calculator_error']);
const SOURCES = new Set(['linkedin','facebook','other']);
export function installMonitoring(db){
 db.exec("CREATE TABLE IF NOT EXISTS monitoring_daily(day TEXT NOT NULL,product TEXT NOT NULL,event TEXT NOT NULL,source TEXT NOT NULL,n INTEGER NOT NULL CHECK(n>=0),PRIMARY KEY(day,product,event,source))");
}
export function monitoringService(db,{enabled=false,today,now=()=>Date.now()}){
 const add=db.prepare("INSERT INTO monitoring_daily(day,product,event,source,n) VALUES(?,'calculator',?,?,1) ON CONFLICT(day,product,event,source) DO UPDATE SET n=n+1");
 const prune=db.prepare("DELETE FROM monitoring_daily WHERE day < date(?,'-179 days')");
 const select=db.prepare("SELECT day,product,event,source,n FROM monitoring_daily WHERE day BETWEEN date(?,'-179 days') AND ? ORDER BY day,product,event,source");
 let windowStart=0, count=0;
 function cleanup(){prune.run(today())}
 function accept(payload){
  if(typeof payload!=='string'||payload.length>64)return 400;
  const [event,source,...extra]=payload.split(':');
  if(extra.length||!EVENTS.has(event)||!(event==='open'?SOURCES.has(source):source==='all'))return 400;
  if(!enabled)return 503;
  const t=now();if(!windowStart||t-windowStart>=60000||t<windowStart){windowStart=t;count=0}
  if(++count>300)return 429;
  add.run(today(),event,source);
  return 200;
 }
 function snapshot(){const d=today();return {enabled,day:d,retention_days:180,rows:select.all(d,d)}}
 cleanup();
 return {accept,snapshot,cleanup,enabled};
}
export async function readMonitoringPayload(req){
 if((req.headers['content-type']||'').split(';')[0].trim().toLowerCase()!=='text/plain')return null;
 const n=req.headers['content-length'];
 if(n!==undefined&&(!/^\d+$/.test(n)||Number(n)>64))return null;
 let size=0;const chunks=[];
 for await(const chunk of req){size+=chunk.length;if(size>64)return null;chunks.push(chunk)}
 return Buffer.concat(chunks).toString('utf8');
}
