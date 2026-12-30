"""Idempotent integration of the new guide catalogue. No API/auth changes."""
from pathlib import Path
import argparse,sys,json
p=argparse.ArgumentParser();p.add_argument('--apply',action='store_true');args=p.parse_args()
root=Path(__file__).resolve().parents[1]; changes={}
def replace(name,old,new):
    if name not in changes:
        s=(root/name).read_text(encoding='utf-8-sig');changes[name]=[s,s]
    s=changes[name][1]
    if new in s:return
    if s.count(old)!=1:raise ValueError(f'{name}: expected exactly one anchor {old[:80]!r}')
    changes[name][1]=s.replace(old,new,1)
try:
    topics=json.loads((root/'posi-support/connection_topics_phase167.json').read_text(encoding='utf-8'))
    intents=json.loads((root/'posi-support/connection_intents_phase167.json').read_text(encoding='utf-8'))
    old=json.loads((root/'posi-support/catalogue.json').read_text(encoding='utf-8'))
    ids={a['id'] for a in topics}
    if len(ids)!=50 or ids.intersection(a['id'] for a in old) or any(r['id'] not in ids for r in intents['rules']):raise ValueError('Invalid new IDs or catalogue collision')
    name='posi-support/domain.js'
    replace(name,"const catalogue=require('./catalogue.json');","const catalogue=[...require('./catalogue.json'),...require('./connection_topics_phase167.json')];\nconst connectionIntents=require('./connection_intents_phase167.json');")
    replace(name,"if(/^(?:how (?:do i |to )?)?", "if(!Object.hasOwn(connectionIntents.exact,q)&&/^(?:how (?:do i |to )?)?")
    replace(name,"  return null;\n}\n// Keep selected lessons",'''  if(q==='bluetooth printer connection')return 'printer-connect';
  const exact=Object.hasOwn(connectionIntents.exact,q)?connectionIntents.exact[q]:null;
  if(exact)return exact;
  for(const r of connectionIntents.rules)if(new RegExp(r.pattern,'iu').test(q))return r.id;
  return null;
}
// Keep selected lessons''')
    replace(name,'Never claim device Bluetooth status; the app checks it locally.', 'Never claim device Bluetooth status; the app checks it locally. For explicit USB/OTG or Bluetooth setup, prefer a relevant pc- lesson; keep the existing generic, blank-label, and skip-label intent when appropriate. Do not invent USB support on phones or iOS.')
    test='tests/posiSupportPhase162.test.js'
    if (root/test).exists():replace(test,'assert.equal(catalogue.length,549);',"assert.equal(catalogue.filter(a=>!a.id.startsWith('pc-')).length,549);")
except (OSError,ValueError) as e:sys.exit('STOP: '+str(e)+'; no existing files changed.')
for name,(old,new) in changes.items():
    if old!=new:
        print('Ready:',name)
        if args.apply:(root/name).write_text(new,encoding='utf-8')
print('Installed Phase 167 backend catalogue.' if args.apply else 'Dry run only. Run again with --apply.')
