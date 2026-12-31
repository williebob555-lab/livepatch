#!/usr/bin/env python3
"""Apps with sockets of their own, such as Ableton with an ASIO driver, against a
real PipeWire. Runs like system.py, which it takes its helpers from. The app is
two pw-cat, one that plays and one that records, with the properties PipeASIO has.
"""
import json, subprocess, time

from system import RATE, RAW, TMP, Core, aux, array, block, cable, check, destroy, device, levels, link, play, sh, until, wave
import system

apps = []


def app(name, *more):
    apps.append(subprocess.Popen(['pw-cat', '--target', '0', '--rate', str(RATE), '--channels', '4', '--channel-map', aux(4),
                                  '-P', f'{{node.name={name} media.role=DSP media.category=Duplex}}', *more], stdout=subprocess.DEVNULL))


def wires():
    """Every link as (from, to)."""
    found, at = [], ''
    for line in sh('pw-link', '-l', '-o').splitlines():
        if '|->' in line:
            found.append((at, line.split('|-> ')[1]))
        elif not line.startswith(' '):
            at = line
    return found


def main():
    device('test_828_out', 'Audio/Sink', 24)
    device('test_828_in', 'Audio/Source/Virtual', 22)
    core = Core()
    try:
        core.ask('setSettings', settings={'rate': RATE, 'quantum': 256})
        steps = [0.1, 0.2, 0.3, 0.4]
        path = f'{TMP}/app.wav'
        with wave.open(path, 'wb') as file:
            file.setparams((4, 2, RATE, 0, 'NONE', ''))
            file.writeframes(array.array('h', [round(s * 32768) for s in steps] * RATE).tobytes() * 60)
        core.edit(block('from', 'app-in', 'From Live', app='live.out', appChannels=[3, 4]),
                  block('to', 'app-out', 'To Live', app='live.in', appChannels=[2]),
                  block('in', 'hardware-in', 'In', device='test_828_in', channels=[7]),
                  block('out', 'hardware-out', 'Out', device='test_828_out', channels=[5, 6]),
                  cable('1', 'from', 'out'), cable('2', 'in', 'to'))
        check('an app that is not there is told', until(lambda: 'not running' in json.dumps(core.status())), True)
        app('live.out', '-p', path)
        app('live.in', '-r', '--format', 'f32', *RAW, '-' if RAW else f'{TMP}/live.wav')
        names = lambda: sorted((a['id'], a['direction'], len(a['channels'])) for a in Core(start=False).welcome['apps'])
        check('it is listed', until(lambda: names() == [('live.in', 'output', 4), ('live.out', 'input', 4)]) or names(), True)
        check('and connected', until(lambda: 'not running' not in json.dumps(core.status())), True)
        play(array.array('h', [round((i + 1) / 40 * 32768) for i in range(22)] * RATE), 22, 'test_828_in')
        ear = [f'test_828_out:monitor_AUX{i}' for i in range(4, 6)]
        time.sleep(0.3)
        check('two of its channels come through us', levels(ear), [0.3, 0.4])
        into = lambda: [a for a, b in wires() if b.startswith('live.in:')]
        check('the hardware reaches the one it should', [(a.split(':')[0], b) for a, b in wires() if b.startswith('live.in:')], [('LivePatch', 'live.in:input_AUX1')])

        core.edit(*[{'edit': 'setConfig', 'id': i, 'key': 'direct', 'value': True} for i in ('from', 'to')])
        check('straight from the hardware', until(lambda: into() == ['test_828_in:capture_AUX6']) or into(), True)
        outs = lambda: sorted(a for a, b in wires() if b in ('test_828_out:playback_AUX4', 'test_828_out:playback_AUX5'))
        check('and straight to it', until(lambda: outs() == ['live.out:output_AUX2', 'live.out:output_AUX3']) or outs(), True)
        check('with the same sound, once', levels(ear), [0.3, 0.4])

        # What the app connects by itself would be heard twice.
        sh('pw-link', 'live.out:output_AUX2', 'test_828_out:playback_AUX4')
        sh('pw-link', 'live.out:output_AUX2', 'test_828_out:playback_AUX0')
        doubled = lambda: [b for a, b in wires() if a == 'live.out:output_AUX2' and b.startswith('test_828_out')]
        check('its own cable to the hardware is taken away', until(lambda: doubled() == ['test_828_out:playback_AUX4']) or doubled(), True)

        # When it is started again there is no way through us in the meantime.
        apps[0].kill()
        apps[0].wait()
        time.sleep(0.5)
        check('nothing waits in its place', outs(), [])
        app('live.out', '-p', path)
        check('it comes back', until(lambda: outs() == ['live.out:output_AUX2', 'live.out:output_AUX3']) or outs(), True)
        # PipeWire marks the link that closes a circle, and never looks at it again. One
        # that kept the mark without its circle has stopped all sound (`drop_stale`).
        off_and_on = lambda value: core.edit(*[{'edit': 'setConfig', 'id': i, 'key': 'direct', 'value': value} for i in ('from', 'to')])
        marked = lambda: [x for x in json.loads(sh('pw-dump')) if x['type'].endswith('Link') and x['info']['props'].get('link.feedback')]
        off_and_on(None)
        until(lambda: {a.split(':')[0] for a in outs() + into()} == {'LivePatch'})
        # The last link has to be one of ours, so the hardware comes after the loop.
        core.edit({'edit': 'removeBlock', 'id': 'in'})
        until(lambda: 'test_828_in:capture_AUX6' not in [a for a, b in wires()])
        link('test_828_out:monitor_AUX5', 'test_828_in:input_AUX7')
        core.edit(block('in', 'hardware-in', 'In', device='test_828_in', channels=[7]), cable('2', 'in', 'to'))
        check('a circle is marked', until(lambda: len(marked()) > 0), True)
        off_and_on(True)
        check('and the mark goes with the circle', until(lambda: not marked(), 6) or [x['info']['props'] for x in marked()], True)

        core.edit(*[{'edit': 'setConfig', 'id': i, 'key': 'direct', 'value': None} for i in ('from', 'to')])
        check('and back through us', until(lambda: {a.split(':')[0] for a in outs() + into()} == {'LivePatch'}) or outs() + into(), True)
        time.sleep(0.3)
        check('which sounds the same', levels(ear), [0.3, 0.4])
    finally:
        core.ask('quit')
        core.process.wait(3)
        for one in apps + system.players:
            one.kill()
        destroy('test_828_out')
        destroy('test_828_in')
    print('failed:', system.failures)
    return system.failures


if __name__ == '__main__':
    raise SystemExit(main() and 1)
