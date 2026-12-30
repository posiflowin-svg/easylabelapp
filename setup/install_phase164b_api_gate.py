"""Repair ONLY the AI Label Creator customer/test GET endpoint dispatch."""
import argparse
import os
import re
import tempfile
from pathlib import Path

MARKER = '// Phase 164B: creator endpoints verify their own bearer session or private test code.'
RULE = "if(m==='GET' && /^\\/api\\/ai\\/label-creator\\/(?:test\\/)?(?:balance|jobs\\/[a-f0-9]{32})$/.test(p)) return next();"

def stop(reason):
    raise SystemExit('STOP: '+reason+' No existing file changed.')

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--apply',action='store_true')
    args=parser.parse_args()
    root=Path(__file__).resolve().parent.parent
    security=root/'middleware/adminSecurity.js'
    required=[security,root/'routes/ai.js',root/'ai-label-creator/router.js',
              root/'ai-label-creator/test-router.js',root/'ai-label-creator/test-policy.js']
    if not all(f.is_file() for f in required):
        stop('Phase 164 and 164A backend files must be installed first.')
    before=security.read_bytes().decode('utf-8')
    ai_routes=required[1].read_text(encoding='utf-8')
    creator=required[2].read_text(encoding='utf-8')
    private=required[3].read_text(encoding='utf-8')
    policy=required[4].read_text(encoding='utf-8')
    if not re.search(r"router\.use\(\s*['\"]/label-creator['\"]\s*,\s*require\(",ai_routes):
        stop('AI Label Creator router is not mounted; run the Phase 164 installer.')
    if not re.search(r"router\.use\(\s*['\"]/test['\"]\s*,\s*require\(",creator):
        stop('Private test router is not mounted; run the Phase 164A installer.')
    if ('account.authenticate' not in creator or 'mobileVerified' not in creator or
        'policy.authorize' not in private or 'timingSafeEqual' not in policy or
        'AI_LABEL_CREATOR_TEST_ENABLED' not in policy):
        stop('Creator authentication markers are missing. Share the current backend source.')
    if MARKER in before and RULE in before:
        print('Phase 164B API gate already repaired.');return
    if MARKER in before or RULE in before:
        stop('Partial prior repair found. Review middleware/adminSecurity.js.')
    pattern=r"(?m)^([ \t]*)if\s*\(\s*starts\(\s*['\"]/api/ai['\"]\s*\)\s*&&\s*m\s*===\s*['\"]GET['\"]\s*\)\s*return\s+requireAdmin\(req,\s*res,\s*next\);[ \t]*\r?$"
    anchors=list(re.finditer(pattern,before))
    if len(anchors)!=1:
        stop('The current global AI administrator GET guard was not uniquely found. Share middleware/adminSecurity.js.')
    a=anchors[0]
    indent=a.group(1)
    newline='\r\n' if '\r\n' in before else '\n'
    after=before[:a.start()]+indent+MARKER+newline+indent+RULE+newline+before[a.start():]
    print('Ready: delegate only 4 authenticated creator GET route patterns to their routers; all administrator routes retain the gate.')
    if not args.apply:
        print('Preview only. Run again with --apply.');return
    if security.read_bytes().decode('utf-8')!=before:
        stop('adminSecurity.js changed during installation.')
    fd,tmp=tempfile.mkstemp(prefix='.phase164b-',dir=security.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(after.encode('utf-8'))
        os.chmod(tmp,security.stat().st_mode)
        os.replace(tmp,security)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
    print('Installed. Existing middleware retained. Run the regression tests before pushing.')

if __name__=='__main__':main()
