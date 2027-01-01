"""Require a cold start of the packaged RO + Retooled sandbox and a quiet inspector."""
from pathlib import Path
import subprocess
import sys

base = Path(sys.argv[1])
log = (base/'checks.txt').read_text().splitlines()
game = Path(sys.argv[2]).read_text(errors='replace')
subprocess.run([sys.executable, str(Path(__file__).with_name('verify-run.py')), str(base/'checks.txt')],check=True)
expected = ['Engine: RO-LR-89 fuels = Ethanol90, LqdOxygen',
            'Catalog dockingPort2 = NASA Docking System, End Port',
            'Catalog dockingPortLateral = NASA Docking System, Side Port',
            "Catalog kv2Pod = KV-2 Reentry Vehicle (2 seats)",
            "Catalog kv3Pod = KV-3 Reentry Vehicle (3 seats)",
            "Catalog ServiceModule25 = Service Bay [4m], Jettison Panels",
            'autoOpenEngineGUI = False','showPopup = False','Toolbar tour = False','Focus tour = False',
            'Auto-opened setup = False','Manual setup = True',
            'Feed label = Tank feed','Condition label = Pressure and settling','Selector = Engine setup',
            'Engine collapsed = False','Details collapsed = True','Details open = True']
errors = ['Missing '+entry for entry in expected if entry not in log]
for entry in ['1.13.0.11134','ROUnified v0.3.0.0','Firmament v','RealismOverhaul v',
              'Game State Saved to saves/rou-sandbox','[ROUnified] Catalog labels']:
    if entry not in game:
        errors.append('No game log evidence for '+entry)
for line in game.splitlines():
    if line.lstrip().startswith(('ROUnified.', 'at ROUnified.')):
        errors.append('Plugin exception '+line[:140])
visit = (base/'first-visit.txt').read_text().splitlines()
for entry in ['ToolbarControl_NS.IntroWindowClass showHelp = False',
              'autoOpenEngineGUI = False', 'showPopup = False']:
    if entry not in visit:
        errors.append("Missing confirmation at first visit for "+entry)
for row in visit:
    if not row.endswith(' = False'):
        errors.append('Unexpected automatic tour at the space center '+row)
for entry in ['[ROUnified] New game default autoOpenEngineGUI = false',
              '[ROUnified] New game default showPopup = false']:
    if entry not in game:
        errors.append('Missing initial preference '+entry)
for shot in ['first-visit','first-open', 'full','empty','details','manual-setup']:
    file = base/(shot+'.png')
    if not file.exists() or file.stat().st_size < 5000:
        errors.append('Missing screenshot '+shot)
if errors:
    raise SystemExit('\n'.join(errors))
print('Cold Retooled editor, catalog labels, defaults and manual engine setup passed')
