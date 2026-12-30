"""Register private testing on the current Phase 164 router without replacing it."""
import argparse, os, re, tempfile
from pathlib import Path

def main():
    a=argparse.ArgumentParser()
    a.add_argument('--apply',action='store_true')
    args=a.parse_args()
    root=Path(__file__).resolve().parent.parent
    file=root/'ai-label-creator/router.js'
    if not all(p.is_file() for p in [file,root/'ai-label-creator/test-router.js',root/'ai-label-creator/test-policy.js']):
        raise SystemExit('STOP: Phase 164 backend must already exist. No files changed.')
    before=file.read_bytes().decode('utf-8')
    mount="router.use('/test',require('./test-router'));"
    if mount in before:
        print('Phase 164A private test route already installed.');return
    if re.search(r"router\.use\(\s*['\"]/test['\"]",before):
        raise SystemExit('STOP: Another test route exists. No files changed.')
    anchors=list(re.finditer(r'(?m)^router\.use\(\(req,res,next\)=>wrap\(async\(req,res\)=>\{\r?$',before))
    if len(anchors)!=1 or "account.authenticate" not in before:
        raise SystemExit('STOP: Current Phase 164 auth anchor changed. Share ai-label-creator/router.js. No files changed.')
    nl='\r\n' if '\r\n' in before else '\n'
    at=anchors[0].start()
    after=before[:at]+"// Private, expiring QA access. Separate from customer authentication."+nl+mount+nl+nl+before[at:]
    print('Ready: add one test-only route before customer auth. Existing routes unchanged.')
    if not args.apply:
        print('Preview only. Run again with --apply.');return
    if file.read_bytes().decode('utf-8')!=before:
        raise SystemExit('STOP: Router changed since preview. No files changed.')
    fd,tmp=tempfile.mkstemp(prefix='.phase164a-',dir=file.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(after.encode('utf-8'))
        os.chmod(tmp,file.stat().st_mode)
        os.replace(tmp,file)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
    print('Installed. Test route remains OFF until Render environment variables are set.')
if __name__=='__main__':main()
