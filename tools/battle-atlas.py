"""Render the same deterministic fields as the site. No account or game database used."""
import argparse, base64, json, os, subprocess, hashlib
from pathlib import Path
from playwright.sync_api import sync_playwright

parser=argparse.ArgumentParser()
parser.add_argument('dest',type=Path)
parser.add_argument('--upload',metavar='BUCKET',help='Upload generated tiles to a configured private R2 bucket with Wrangler')
args=parser.parse_args()
dest=args.dest.resolve()
dest.mkdir(exist_ok=True,parents=True)
root=Path(__file__).resolve().parents[1]
os.chdir(root)
fields=json.loads(subprocess.check_output(['node','--input-type=module','-e',"import {fields} from './worker/src/fields.js';console.log(JSON.stringify(fields))"]))
assert len(fields)==40 and len(set(f['id'] for f in fields))==40
def save(path,data):
 path.parent.mkdir(exist_ok=True,parents=True)
 path.write_bytes(base64.b64decode(data.split(',',1)[1]))
with sync_playwright() as pw:
 browser=pw.chromium.launch(**({'executable_path':os.environ['CHROME']} if 'CHROME' in os.environ else {}))
 p=browser.new_page()
 p.set_content('<canvas id="all" width="1440" height="1440"></canvas>')
 p.add_script_tag(content=Path('assets/battle-terrain.js').read_text(encoding='utf8').replace('export function terrain','function terrain'))
 p.evaluate("""()=>{window.full=document.createElement('canvas');full.width=5760;full.height=3600}""")
 unique=set()
 for i,f in enumerate(fields):
  print(i+1,f['id'],flush=True)
  folder=dest/f['id']
  folder.mkdir(exist_ok=True)
  (folder/'layout.json').write_text(json.dumps(f,ensure_ascii=False,indent=2),encoding='utf8')
  preview=p.evaluate("""([f,i])=>{
   window.field=f;
   const preview=terrain(f,576);
   const c=document.querySelector('#all').getContext('2d');
   c.drawImage(preview,(i%5)*288,Math.floor(i/5)*180,288,180);
   return preview.toDataURL('image/webp',.91)
  }""",[f,i])
  save(folder/'preview.webp',preview)
  unique.add(hashlib.sha256(preview.encode()).hexdigest())
  for y in range(4):
   for x in range(6):
    tile=p.evaluate("""([x,y])=>{
     const t=terrain(field,5760,[x,y]);
     if(t.width!==960||t.height!==900)throw Error('tile');
     full.getContext('2d').drawImage(t,x*960,y*900);
     return t.toDataURL('image/webp',.87)
    }""",[x,y])
    key=f"v1/{f['id']}/{x}_{y}.webp"
    save(dest/key,tile)
    if args.upload:
     subprocess.run(['wrangler','r2','object','put',args.upload+'/'+key,'--file',str(dest/key),'--remote','--content-type','image/webp'],check=True)
  # Use a binary browser download for full colour PNG without large JSON strings.
  with p.expect_download(timeout=60000) as dl:
   p.evaluate("""()=>{full.toBlob(blob=>{const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='terrain.png';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500)})}""")
  dl.value.save_as(folder/'terrain.png')
  assert (folder/'terrain.png').stat().st_size>10000
  save(dest/'atlas.webp',p.evaluate("document.querySelector('#all').toDataURL('image/webp',.95)"))
 assert len(unique)==40
 browser.close()
print('40 fields, 960 WebP tiles, 40 full PNG backgrounds')
