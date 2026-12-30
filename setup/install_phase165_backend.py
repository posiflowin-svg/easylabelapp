"""Patch only the two existing generation calls, keeping auth/credits untouched."""
from pathlib import Path
import argparse
import os
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PATCHES = [
    ('ai-label-creator/router.js',
     'const generated=await provider.generateJson({prompt:d.makePrompt(input,prior)});\n    const design=d.build(generated.json,input,prior);',
     "const generated=await require('./premium-engine').generate(input,prior,{legacyProvider:provider});\n    const design=generated.design;"),
    ('ai-label-creator/test-router.js',
     'const got=await provider.generateJson({prompt:d.makePrompt(input,prior)});\n    const result=d.build(got.json,input,prior);',
     "const got=await require('./premium-engine').generate(input,prior,{legacyProvider:provider});\n    const result=got.design;"),
]

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    changes = []
    for name, old, new in PATCHES:
        path = ROOT / name
        if not path.is_file():
            raise SystemExit(f'STOP: {name} missing. Install Phase 164A first. No files changed.')
        original = path.read_bytes().decode('utf-8')
        normalized = original.replace('\r\n', '\n')
        if normalized.count(new) == 1 and normalized.count(old) == 0:
            continue
        if normalized.count(old) != 1 or new in normalized:
            raise SystemExit(f'STOP: {name} has changed unexpectedly. No files changed.')
        replacement = normalized.replace(old, new)
        if '\r\n' in original:
            replacement = replacement.replace('\n','\r\n')
        changes.append((path, replacement.encode('utf-8')))
    for required in ['premium-engine.js','premium-layout.js','domain.js','icon.js']:
        if not (ROOT / 'ai-label-creator' / required).is_file():
            raise SystemExit(f'STOP: missing {required}. No files changed.')
    if not changes:
        print('Phase 165 generation integration already installed.')
        return
    print('Ready: replace only AI Label Creator generation calls. Account, legacy routes, credit and private test gates unchanged.')
    if not args.apply:
        print('Dry run only. Run again with --apply to install.')
        return
    for path, content in changes:
        fd,tmp = tempfile.mkstemp(prefix='.phase165-',dir=path.parent)
        try:
            with os.fdopen(fd,'wb') as f:
                f.write(content)
            os.chmod(tmp, path.stat().st_mode)
            os.replace(tmp,path)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
    print('Phase 165 installed. Select the OpenAI provider using server environment variables.')

if __name__ == '__main__':
    main()
