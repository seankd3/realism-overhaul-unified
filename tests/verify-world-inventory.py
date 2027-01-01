"""Check a live Retooled body inventory against the targeted RSS profile."""
import csv
from math import isfinite
from pathlib import Path
import sys


def check(capture):
    with (Path(__file__).resolve().parents[1]/'worlds'/'coverage.csv').open() as file:
        expected = {row['body']: row['parent'] for row in csv.DictReader(file)}
    with capture.open(encoding='utf-8-sig') as file:
        rows = list(csv.DictReader(file))
    names = {r['body']: r['parent'] for r in rows}
    if names != expected or len(rows) != len(expected):
        raise SystemExit(f'Unexpected RSS hierarchy. Missing {expected.items()-names.items()}, '
                         f'extra {names.items()-expected.items()}, records {len(rows)}')
    if len({int(r['index']) for r in rows}) != len(rows):
        raise SystemExit('Duplicate flight globals index')
    if [r['body'] for r in rows if r['home'] == 'True'] != ['Earth']:
        raise SystemExit('Expected Earth as the only home')
    for r in rows:
        radius, top = float(r['radius_m']), float(r['atmosphere_m'])
        if not (isfinite(radius) and radius > 0 and isfinite(top) and top >= 0):
            raise SystemExit('Invalid dimensions for '+r['body'])
        if r['body'] == 'Earth' and (radius != 6371000 or top != 140000):
            raise SystemExit('Unexpected Earth dimensions')
        if r['body'] in ('Earth', 'Moon') and (r['terrain'] != 'True' or r['scaled'] != 'True'):
            raise SystemExit('Missing terrain or scaled object on '+r['body'])
    print(f'{len(rows)} RSS bodies and parents, unique indices, Earth dimensions and Earth/Moon objects verified')
    print('Object presence does not establish visual quality.')


if __name__ == '__main__':
    check(Path(sys.argv[1]))
