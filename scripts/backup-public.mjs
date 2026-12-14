// Fiets Service ID — strict allowlist for recoverable public calculator files.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
export const FILES=Object.freeze(['.nojekyll','404.html','CNAME','app.js','data.json','favicon.ico','icon-192.png','icon-512.png','index.html','logofietsserviceidtransparant-ezgif.com-resize.png','manifest.webmanifest','notices.json','styles.css','sw.js','tests/margin-vat.test.mjs']);
export function sha256(bytes){return createHash('sha256').update(bytes).digest('hex')}
export function makeBackup(repo,destination){
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{maxBuffer:20*1024*1024});
 const sha=git('rev-parse','HEAD').toString().trim();
 if(!/^[a-f0-9]{40}$/.test(sha))throw Error('Ongeldige commit');
 const output=resolve(destination);mkdirSync(output,{recursive:true});
 // Read only explicitly allowed blobs from the committed snapshot, not mutable working files.
 const files=FILES.map(path=>{
  const tree=git('ls-tree',sha,'--',path).toString().trim();
  if(!/^100(644|755) blob [a-f0-9]{40}\t/.test(tree)||tree.split('\t')[1]!==path)throw Error('Ontbrekend of onveilig bestand: '+path);
  const bytes=git('show',sha+':'+path);
  if(bytes.length>10*1024*1024)throw Error('Bestand te groot: '+path);
  return {path,size:bytes.length,sha256:sha256(bytes)};
 });
 const manifest={schema:'fiets-service-id-public-backup-v1',repository:'fietsserviceid/fiets-inruil-calculator',commit:sha,created_at:new Date().toISOString(),files};
 // git archive only receives the explicit whitelist, never codes.json or other repository paths.
 const archive=join(output,'calculator-public-'+sha.slice(0,12)+'.zip');
 git('archive','--format=zip','--output='+archive,sha,'--',...FILES);
 if(!statSync(archive).size)throw Error('Leeg archief');
 manifest.archive={name:archive.split('/').at(-1),sha256:sha256(readFileSync(archive))};
 writeFileSync(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
 console.log('Openbare back-up: '+sha+' / '+files.length+' bestanden');
 return manifest;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(!process.argv[2]||!process.argv[3])throw Error('Gebruik: node backup-public.mjs repo uitvoermap');
 makeBackup(process.argv[2],process.argv[3]);
}
