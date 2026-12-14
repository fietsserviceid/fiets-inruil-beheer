# Verify every ZIP member and SHA-256 against the independently generated manifest.
import hashlib,json,pathlib,sys,zipfile
root=pathlib.Path(sys.argv[1])
m=json.loads((root/'manifest.json').read_text())
assert m['schema']=='fiets-service-id-public-backup-v1'
expected={'.nojekyll','404.html','CNAME','app.js','data.json','favicon.ico','icon-192.png','icon-512.png','index.html','logofietsserviceidtransparant-ezgif.com-resize.png','manifest.webmanifest','notices.json','styles.css','sw.js','tests/margin-vat.test.mjs'}
records=m['files']
assert len(records)==len(expected) and {x['path'] for x in records}==expected
archive=root/m['archive']['name']
assert archive.parent==root and archive.is_file()
assert hashlib.sha256(archive.read_bytes()).hexdigest()==m['archive']['sha256']
with zipfile.ZipFile(archive) as z:
 names=[i.filename for i in z.infolist() if not i.is_dir()]
 assert len(names)==len(expected) and set(names)==expected
 for r in records:
  content=z.read(r['path'])
  assert len(content)==r['size'] and hashlib.sha256(content).hexdigest()==r['sha256']
print('Back-up gecontroleerd: 15 toegestane bestanden, alle hashes correct.')
