"""Expected runtime identifiers for local game checks."""
from pathlib import Path
import re


def markers():
    source = (Path(__file__).resolve().parents[1]/'plugin/Editor.cs').read_text()
    version, = re.findall(r'^\[assembly: AssemblyVersion\("([0-9.]+)"\)\]$', source, re.M)
    return ('1.13.0.11134', 'ROUnified v'+version, 'Firmament v', 'RealismOverhaul v')
