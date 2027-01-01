from pathlib import Path
import re, sys
profile = sys.argv[1] if len(sys.argv)>1 else 'retooled'
if profile != 'retooled':
    raise SystemExit('Expected a disposable retooled instance')
folder=Path('instances') / profile / 'Ships/VAB'
s=(folder / 'Kerbal X.craft').read_text()
def get(prefix):
    node=next(p for p in s.split('\nPART\n')[1:] if p.startswith('{\n\tpart = '+prefix+'_'))
    return dict(re.findall(r'^\t([a-zA-Z0-9]+) = (.*)$',node,re.M))
parts = [get('mk1-3pod'),get('Rockomax32.BW'),get('liquidEngine1-2')]
parts[-1]['part']=parts[-1]['part'].replace('liquidEngine1-2','RO-LR-89')
out=['ship = Propellant test',re.search(r'^version = .*$',s,re.M)[0],'type = VAB','size = 4,10,4','rot = 0,0,0,1','missionFlag = Squad/Flags/default']
for i,p in enumerate(parts):
    pos=['0,20,0','0,17.75,0','0,14.8,0'][i]
    lines=['part = '+p['part'],'partName = Part','persistentId = '+p['persistentId'],'pos = '+pos,'attPos = 0,0,0','attPos0 = 0,0,0','rot = 0,0,0,1','attRot = 0,0,0,1','attRot0 = 0,0,0,1','mir = 1,1,1','symMethod = Radial','istg = '+('0' if i==2 else '-1'),'dstg = 0','sidx = -1','attm = 0']
    if i<2: lines.extend(['link = '+parts[i+1]['part'],'attN = bottom,'+parts[i+1]['part']+'_0|-1|0'])
    if i>0: lines.append('attN = top,'+parts[i-1]['part']+'_0|1|0')
    out+=['PART','{']+['\t'+l for l in lines]+['}']
(folder / 'Propellant test.craft').write_text('\n'.join(out)+'\n')
(folder / 'Pressurant test.craft').write_text('\n'.join(out).replace('Propellant test','Pressurant test').replace('RO-LR-89','ROAerobeeSustainer')+'\n')
