"""Check local flight evidence against both saves and the actual KSP log."""
import argparse
from pathlib import Path
from runtime_profile import markers
import re


def require(ok, message):
    if not ok:
        raise ValueError(message)


def verify(folder, save, game, expected):
    trace = (folder / (save.name + '.txt')).read_text().splitlines()
    def values(label):
        prefix = label + ' = '
        return [line[len(prefix):] for line in trace if line.startswith(prefix)]

    def one(label):
        items = values(label)
        require(len(items) == 1, f'Expected one {label} observation, got {len(items)}')
        return items[0]

    body, radius, edge = one('Body').split(' / ')
    require(body == expected, f'Expected {expected}, got {body}')
    if body == 'Earth':
        require(float(radius) == 6371000 and float(edge) == 140000, 'Wrong RSS Earth dimensions')
        lat, lon = map(float, one('Pad').split(' / '))
        require(abs(lat - 28.608389) < 0.1 and abs((lon + 80.604333 + 180) % 360 - 180) < 0.1,
                'Expected Cape Canaveral')
    require(one('Armed') == 'True' and not one('Pad sample'), 'Expected empty sampler at launch')
    readings = values('Trace')
    require(len(readings) == 2, 'Expected two atmospheric readings')
    low, high = [line.split(' / ') for line in readings]
    require(low[0] == high[0] == 'FLYING' and 0 < float(low[1]) < 30000 <= float(high[1]) < float(edge),
            'Expected flight across the sampling threshold')
    require(float(low[2]) > float(high[2]) > 0 and low[3] == '', 'Check pressure and low-altitude lockout')
    sample = one('Restored')
    require(sample and sample == high[3], 'Sample changed on reload')
    launch, instrument, world, altitude, pressure = sample.split('|')
    require(one('Instrument') == launch+' / '+instrument and int(launch) > 0 and int(instrument) > 0,
            'Wrong recorder identity')
    require(world == body and 30000 <= float(altitude) < float(edge) and 0 < float(pressure) < float(low[2]),
            'Invalid sealed measurement')
    require(one('Landing').split(' / ')[0] in ('LANDED', 'SPLASHED'), 'No landing')
    title = 'Bring the air back' if body == 'Earth' else 'Practice sample recovered'
    require(one('Reports') == one('Reports after reload') == '1' and one('Title') == title, 'Unexpected recovery report')
    for filename, key in [('sample', 'sealedSample'), ('after-return', 'firstReturn')]:
        data = (save / (filename+'.sfs')).read_text(errors='replace')
        require(re.findall(r'^\s*'+key+r' = (.+)$', data, re.M) == [sample],
                f'{filename} must contain a single matching {key}')
    require(re.search(r'^\s*notified = True$', data, re.M), 'Report delivery not saved')
    log = game.read_text(errors='replace')
    for marker in markers():
        require(marker in log, f'No log evidence for {marker}')
    for action in ('Sealed', 'Recovered'):
        require(log.count(f'[ROUnified] {action} atmospheric sample {sample}') == 1,
                f'Expected one {action} event')
    require(not re.search(r'^\s*(?:at )?ROUnified\.', log, re.M), 'Plugin exception')
    print(f'{body} / {title} / {altitude} m / {pressure} kPa / matching flight and recovery saves')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    parser.add_argument('save', type=Path)
    parser.add_argument('game_log', type=Path)
    parser.add_argument('body', choices=['Kerbin', 'Earth'])
    args = parser.parse_args()
    verify(args.folder, args.save, args.game_log, args.body)
