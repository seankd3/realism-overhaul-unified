"""Fail if the actual registered report or right-click readout failed to update."""
from pathlib import Path
import sys, re

log=Path(sys.argv[1]).read_text()
if 'Registered supply checks = 1\n' not in log:
    raise SystemExit("Expected one registered Engineer's Report test")
expected={'full':('Connected',False), 'half':('runs out first',False),
          'empty':('empty',True),'locked':('feed',True),'refilled':('Connected',False)}
for key,(value,alert) in expected.items():
    item=re.search(r'^'+key+r' = (.*) / highlighted = (\w+) / PAW rows = (\d+)$',log,re.MULTILINE)
    if not item or value not in item[1] or item[2]!=str(alert) or item[3]!='1':
        raise SystemExit(f'{key} failed, got {item[0] if item else "no record"}')
    print(f'{key} passed')
if "Supply group = ModuleEnginesRF\n" not in log:
    raise SystemExit("Supply readout outside RealFuels engine group")
if "group = ROUEngineDetails" in log:
    if "Details collapsed = True" not in log or "Details open = True" not in log:
        raise SystemExit("Secondary readouts did not collapse and reopen")
    print("Engine details passed")
if "Engine: RO-LR-89 " in log:
    for term, expected in [('xlr43-na-3',True),('xlr43na3',True),('unrelatednomatch991',False)]:
        if f"Editor search {term} = {expected}" not in log:
            raise SystemExit(f'Catalog check failed for {term}')
    print("Editor search passed")
