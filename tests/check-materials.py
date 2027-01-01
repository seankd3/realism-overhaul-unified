"""A known RO vernier fallback must be visible without rejecting deliberate masks."""
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import runpy

report = runpy.run_path(str(Path(__file__).resolve().parents[1]/'tools/check-materials.py'))['report']
header = "part,loaded,renderer,mesh,material,shader,slot,texture,width,height,state\n"
example = 'RO-KTDU5A,RO-KTDU5A,obj_body,bell,metal,KSP/Diffuse,_MainTex,vernier,16,16,bound\n'
repaired = example.replace('16,16','256,256')
missing = 'optional,,,,,,,,,,missing part\n'
out = StringIO()
with redirect_stdout(out):
    report(StringIO(header + example + repaired + missing))
    for data in (header,header + missing,header + example.replace('16,16','0,16'),example):
        try:
            report(StringIO(data))
        except ValueError:
            continue
        raise SystemExit('Invalid material report passed')
assert '16x16' in out.getvalue() and '256x256' not in out.getvalue()
print("Material audit distinguishes a 16px placeholder from the 256px repair")
