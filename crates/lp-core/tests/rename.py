#!/usr/bin/env python3
"""Apps stay with a device whose block gets another name, whichever way they came
to it, and nobody hears it. Like system.py, and needs pipewire-pulse too.
"""
import array, json, math, os, signal, subprocess, sys, time
import system
from system import Core, block, cable, check, sh, until


def listed(kind):
    return json.loads(sh('pactl', '-f', 'json', 'list', kind) or '[]')


def sinks(kind='sinks'):
    """Index, name and title of the devices as apps get them."""
    return [(d['index'], d['name'], d['description']) for d in listed(kind)
            if d['name'].startswith('livepatch.')]


def where(name):
    """The title of the device that the app `name` plays into or records from."""
    for streams, key, kind in ('sink-inputs', 'sink', 'sinks'), ('source-outputs', 'source', 'sources'):
        titles = {index: title for index, _, title in sinks(kind)}
        for stream in listed(streams):
            if stream['properties'].get('application.name') == name:
                return titles.get(stream[key], 'elsewhere')
    return 'gone'


def app(program, name, *more, **how):
    return subprocess.Popen([program, '--raw', '--format=float32le', '--rate=48000', '--channels=2',
                             '--latency-msec=50', f'--client-name={name}', *more], **how)


def rename(core, id, name):
    started = time.time()
    core.edit({'edit': 'renameBlock', 'id': id, 'name': name})
    until(lambda: [title for _, _, title in sinks() + sinks('sources')].count(name) == 1, 5)
    time.sleep(0.5)
    return started


def main(core):
    core.edit(block('a', 'app-in', 'Audio In', channels=2), block('b', 'app-in', 'Game', channels=2),
              block('m', 'app-out', 'Mic', channels=2), cable('1', 'a', 'm'))
    until(lambda: len(sinks()) == 2 and len(sinks('sources')) == 1, 10)
    first = sinks()
    names = {title: name for _, name, title in first}
    sh('pactl', 'set-default-sink', names['Audio In'])
    sh('pactl', 'set-sink-volume', names['Audio In'], '50%')
    tone = f'{system.TMP}/tone'
    with open(tone, 'wb') as file:
        file.write(array.array('f', [0.5 * math.sin(i * math.pi / 50) for i in range(48000) for _ in 'LR']).tobytes() * 300)
    apps = [app('pacat', 'by default', '-p', tone), app('pacat', 'by name', '-p', '-d', names['Audio In'], '/dev/zero'),
            app('pacat', 'moved', '-p', '-d', names['Game'], '/dev/zero')]
    until(lambda: all(where(name) != 'gone' for name in ('by default', 'by name', 'moved')), 10)
    moved = next(s['index'] for s in listed('sink-inputs')
                 if s['properties'].get('application.name') == 'moved')
    sh('pactl', 'move-sink-input', str(moved), names['Audio In'])
    record = open(f'{system.TMP}/record', 'wb')
    apps.append(app('parec', 'recorder', '-d', 'livepatch.microphone.mic', stdout=record))
    everyone = ('by default', 'by name', 'moved')
    check('all are where they were sent', until(lambda: [where(n) for n in everyone] == ['Audio In'] * 3, 5) or [where(n) for n in everyone], True)
    time.sleep(1)

    rename(core, 'a', 'Music')
    check('the device has the new name', sorted(title for _, _, title in sinks()), ['Game', 'Music'])
    check('and is the same one to apps', {title: name for _, name, title in sinks()}['Music'], names['Audio In'])
    check('all apps have stayed', until(lambda: [where(n) for n in everyone] == ['Music'] * 3, 5) or [where(n) for n in everyone], True)
    check('it is still the default', sh('pactl', 'get-default-sink').strip(), names['Audio In'])
    check('and as loud as before', '50%' in sh('pactl', 'get-sink-volume', names['Audio In']), True)
    rename(core, 'm', 'Voice')
    check('the recorder has stayed', until(lambda: where('recorder') == 'Voice', 5) or where('recorder'), True)
    core.edit(block('n', 'app-in', 'Audio In', channels=2))
    until(lambda: len(sinks()) == 3, 5)
    check('a new one with the old name is another device', len({name for _, name, _ in sinks()}), 3)
    check('and takes no app', [where(n) for n in everyone], ['Music'] * 3)
    time.sleep(0.5)
    apps[-1].send_signal(signal.SIGTERM)
    apps[-1].wait()
    sound = array.array('f', open(f'{system.TMP}/record', 'rb').read())[0::2]
    peaks = [max(sound[i:i + 480]) for i in range(24000, len(sound) - 480, 480)]
    loud = max(peaks)
    print('gaps in 10 ms:', [round(i / 100, 2) for i, peak in enumerate(peaks) if peak < loud / 2], 'of', len(peaks) / 100, 's, peak', round(loud, 3))

    before = sorted((name, title) for _, name, title in sinks())
    time.sleep(1.2)  # It saves within a second.
    core.process.kill()
    core.process.wait()
    core = Core()
    check('after a restart all have the same names', until(lambda: sorted((n, t) for _, n, t in sinks()) == before, 10) or sinks(), True)
    check('and the apps are back', until(lambda: [where(n) for n in everyone] == ['Music'] * 3, 5) or [where(n) for n in everyone], True)
    for one in apps:
        one.kill()
    core.process.terminate()
    print('ALL OK' if not system.failures else f'{system.failures} FAILED')


try:
    main(Core())
finally:
    subprocess.run(['pkill', '-P', str(os.getpid())])
