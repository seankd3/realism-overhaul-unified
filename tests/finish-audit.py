"""Compare both procedural fairing records before proposing a shared picker."""
from pathlib import Path
import csv
import re
import sys

cache = Path(sys.argv[1]).read_text(encoding='utf-8-sig')
ids = ('KzProcFairingSide1','KzProcFairingSide1_TU')
def value(body, key, depth):
    values = re.findall(r'^'+'\t'*depth + re.escape(key) + r' = (.*)$', body, re.M)
    if len(values) != 1 or not values[0]:
        raise SystemExit(f'Expected a single {key} at depth {depth}')
    return values[0]

def children(body, key, depth):
    indent = '\t'*depth
    return re.findall(r'^'+indent+key+'\n'+indent+r'\{\n(.*?)^'+indent+r'\}$',body,re.M|re.S)

def part(name):
    parts = [block for block in cache.split('\nUrlConfig\n') if '\n\tPART\n' in block
             and '\n\t\tname = '+name+'\n' in block]
    if len(parts)!=1:
        raise SystemExit(f'Expected one {name} record')
    body = parts[0]
    fields = {key:value(body,key,2) for key in ['mass','cost','entryCost','TechRequired','attachRules','node_stack_connect']}
    fields['MODEL'] = tuple(children(body,'MODEL',2))
    if not fields['MODEL']:
        raise SystemExit('No model')
    modules = children(body,'MODULE',2)
    for key in ['ProceduralFairingSide','ProceduralFairingDecoupler','ModuleToolingPFSide',
                'ModuleToggleCrossfeed','ModuleAnimateGeneric','ModuleSeeThroughObject','FARAeroPartModule','ModulePartVariants']:
        selected = [m for m in modules if '\t\t\tname = '+key+'\n' in m]
        if len(selected)!=1:
            raise SystemExit(f'Expected one {key} module on {name}')
        fields[key] = selected[0]
    selector = fields.pop('ModulePartVariants')
    variants = {}
    for variant in children(selector, 'VARIANT', 3):
        key = value(variant,'name',4)
        if key in variants:
            raise SystemExit(f'Duplicate variant {key}')
        variants[key] = value(variant,'displayName',4)
    return fields, variants

(a, fixed), (b, paint) = map(part, ids)
for key in a:
    if a[key] != b[key]:
        raise SystemExit(f'Difference requires review in {key}')
if not fixed or not paint:
    raise SystemExit('Empty variant list')
paired = {name:name+'TU' for name in fixed if name+'TU' in paint}
print(f'Checked {len(a)} shared fields, model and module records on {" and ".join(ids)}')
print(f'{len(fixed)} fixed finishes, {len(paint)} recolorable finishes, {len(paired)} pairs by key')
print('Candidate families only. Verify pattern alignment, tooling, hinge, decoupling and flight before grouping.')
with Path(sys.argv[2]).open('w',newline='') as f:
    writer = csv.writer(f)
    writer.writerow(['fixed ID','label','recolor ID','recolor label'])
    for name,label in fixed.items():
        key = paired.get(name,'')
        writer.writerow([name,label,key,paint.get(key,'')])
    for name,label in paint.items():
        if name not in paired.values():
            writer.writerow(['','',name,label])
