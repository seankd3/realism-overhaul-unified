"""Apply the built plugin's catalog rules to real, fully patched part data."""
from pathlib import Path
import re
import collections
import csv
import runpy
import subprocess
import tempfile
import sys

audit = runpy.run_path(str(Path(__file__).with_name('catalog-audit.py')))
cache, runner, output = map(Path, sys.argv[1:4])
parts = [p for p in audit['catalog'](cache.read_text(encoding='utf-8-sig')) if audit['candidate'](p)]
if not parts:
    raise SystemExit('No parts found')
def clean(text):
    return text.replace('\t', ' ').replace('\r','').replace('\n','\\n')
text = ''.join('\t'.join(clean(p.get(key,'')) for key in ('name','title','description'))+'\n' for p in parts)
with tempfile.TemporaryDirectory() as tmp:
    observed = Path(tmp)/'observed.tsv'
    result = subprocess.run(['mono',str(runner),str(observed)],input=text,text=True,capture_output=True)
    if result.returncode:
        raise SystemExit(result.stderr)
    rows = observed.read_text().rstrip('\n').split('\n')
if len(rows) != len(parts):
    raise SystemExit('Part count changed')
def repeats(names):
    return {k for k,n in collections.Counter(names).items() if k and n>1}
before = repeats(p.get('title') for p in parts)
after = repeats(row.split('\t')[0] for row in rows)
renamed, credits = [], 0
for part, row in zip(parts,rows):
    title, body = row.split('\t')
    old = part.get('title','')
    if old != title:
        renamed.append([part['name'],old,title])
    original = clean(part.get('description',''))
    if original != body:
        credits += 1
        def visible(s):
            return ' '.join(re.sub(r'</?(?:b|i|color(?:=green)?)>', '', s.replace('\\n',' ')).split())
        distinct = re.sub(r'(<b><color=green>From [^<>]+ mod</color></b>)( +\1)+', r'\1', original)
        if visible(distinct) != visible(body):
            raise SystemExit(f'Credit content changed on {part["name"]}')
    if 'deprecated' in old.lower() and 'deprecated' not in title.lower():
        raise SystemExit(f'Lost legacy marker on {part["name"]}')
print(f'{len(parts)} categorized records tested. {len(renamed)} names clarified. {credits} credits restyled.')
print(f'Repeated titles before {len(before)}, after {len(after)}')
if after:
    raise SystemExit('Review remaining or new collisions: '+str(sorted(after)))
if not renamed:
    raise SystemExit('No supported part labels were exercised')
with output.open('w',newline='') as f:
    writer=csv.writer(f)
    writer.writerow(['id','original','display'])
    writer.writerows(renamed)
