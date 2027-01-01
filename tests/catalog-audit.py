"""Read-only review list from effective KSP ModuleManager part records."""
from collections import Counter, defaultdict
import csv
from pathlib import Path
import re
import sys


def catalog(data):
    for block in data.split('\nUrlConfig\n'):
        if '\n\tPART\n' not in block:
            continue
        fields = dict(re.findall(r'^\t\t([a-zA-Z0-9_]+) = (.*)$', block, re.M))
        modules = []
        for node in re.findall(r'^\t\tMODULE\n\t\t\{\n(.*?)^\t\t\}', block, re.M | re.S):
            name = re.search(r'^\t\t\tname = (.+)$', node, re.M)
            if name:
                modules.append(name[1])
        fields['source'] = re.search(r'parentUrl = (.+)', block)[1]
        fields['modules'] = modules
        fields['models'] = re.findall(r'^\t\t\tmodel = (.+)$', block, re.M)
        fields['configs'] = re.findall(r'\n\t\t\tCONFIG\n\t\t\t\{\s*name = (.+)', block)
        fields['variants'] = re.findall(r'^\t{3}VARIANT\n\t{3}\{\n(?:\t{4}[^\n]*\n)*?\t{4}displayName = (.+)$', block, re.M)
        yield fields


def candidate(part):
    return (part.get('category','').strip().lower() not in ('none','hidden','-1','')
            and all(part.get(key,'').lower() != 'true' for key in ('TechHidden','RODeprecated')))


def related_parts(pool, destination):
    # Compare complete lists, keeping repeated entries. Many engines share one
    # revision, and many procedural parts share a placeholder. Neither is proof
    # that the two parts can be interchanged.
    stats = []
    keys = ['name','title','source','TechRequired','cost','entryCost','attachRules',
            'models','configs','variants','modules']
    with (destination/'related-parts.csv').open('w', newline='') as stream:
        writer = csv.writer(stream)
        writer.writerow(['match','group'] + keys)
        for field in ('models', 'configs'):
            groups = defaultdict(list)
            for p in pool:
                if not p[field]:
                    continue
                if field == 'configs' and 'ModuleEnginesRF' not in p['modules']:
                    continue
                groups[tuple(sorted(p[field]))].append(p)
            count = records = 0
            for signature, entries in sorted(groups.items()):
                if len({p.get('title','').strip() for p in entries}) < 2:
                    continue
                count += 1
                records += len(entries)
                for p in entries:
                    writer.writerow([field,count] + [' | '.join(p[k]) if isinstance(p.get(k),list)
                                                      else p.get(k,'') for k in keys])
            label = 'MODEL paths' if field == 'models' else 'CONFIG names on RealFuels engines'
            stats.append(f'{count} groups with different titles and matching {label} ({records} records)')
    return stats


def audit(cache, destination):
    parts = list(catalog(cache.read_text(encoding='utf-8-sig')))
    pool = [p for p in parts if candidate(p)]
    if not pool:
        raise SystemExit("No categorized parts found")
    destination.mkdir(parents=True, exist_ok=True)
    groups = defaultdict(list)
    for p in pool:
        if p.get('title','').strip():
            groups[p['title'].strip()].append(p)
    same = {title: entries for title, entries in groups.items() if len(entries)>1}
    features = ['ModulePartVariants','ModuleB9PartSwitch','KSPTextureSwitch','SSTURecolorGUI',
                'TUPartVariant','ModuleROTank','ProceduralPart','WingProcedural','ModuleFuelTanks']
    columns = ['title','name','category','TechRequired','source','models','attachRules',
               'node_stack_top','node_stack_bottom','rescaleFactor','configs','modules']
    with (destination/'same-title.csv').open('w', newline='') as stream:
        writer=csv.writer(stream)
        writer.writerow(columns)
        for title, entries in sorted(same.items()):
            for p in entries:
                writer.writerow([' | '.join(p[k]) if isinstance(p.get(k), list) else p.get(k,'') for k in columns])
    stats=[f'{len(parts)} total PART records',f'{len(pool)} categorized candidates',
           f'{len(groups)} distinct nonempty titles in candidate pool',
           f'{len(same)} repeated titles on {sum(map(len,same.values()))} candidates',
           f'{sum(bool(re.search("deprecated", p.get("title",""), re.I)) for p in pool)} candidate titles marked deprecated',
           f'{sum("From " in p.get("description","") and " mod</color>" in p["description"] for p in pool)} candidate descriptions matching source-mod credit pattern',
           'Candidate part counts by module (overlap allowed)']
    stats += [f'{key} {sum(key in p["modules"] for p in pool)}' for key in features]
    stats += related_parts(pool, destination)
    stats += ['Candidate part counts by source folder']
    stats += [f'{name} {count}' for name,count in Counter(p['source'].split('/')[0] for p in pool).most_common()]
    (destination/'catalog.txt').write_text('\n'.join(stats)+'\n')
    print('\n'.join(stats))


if __name__ == '__main__':
    audit(Path(sys.argv[1]), Path(sys.argv[2]))
