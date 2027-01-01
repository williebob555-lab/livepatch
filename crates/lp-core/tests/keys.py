#!/usr/bin/env python3
"""A keyboard, a synth and a loudspeaker against a real PipeWire, and nothing else
that plays. Runs in a PipeWire of its own, as system.py does and with what that needs:

    XDG_RUNTIME_DIR=/tmp/test LIVEPATCH_TEST=1 crates/lp-core/tests/keys.py target/debug/livepatch-core

The keyboard is pw-midiplay with a file. With other work on the computer the pitches can
be a little off, as PipeWire then leaves gaps in the recording.
"""
from system import *


def song(name, notes, seconds=0.5):
    """Each note as long as that, one after the other. 960 ticks are a second."""
    long = lambda n: bytes([0x80 | n >> 7, n & 0x7F])
    ticks = long(int(seconds * 960))
    track = b''.join(b'\0' + bytes([0x90, note, 100]) + ticks + bytes([0x80, note, 0]) for note in notes) + b'\0\xff\x2f\0'
    path = f'{TMP}/{name}.mid'
    with open(path, 'wb') as file:
        file.write(b'MThd' + struct.pack('>IHHH', 6, 0, 1, 480) + b'MTrk' + struct.pack('>I', len(track)) + track)
    return path


def keys(name, notes, seconds=0.5):
    player = subprocess.Popen(['pw-midiplay', '--target', '0', '-P', f'{{node.name={name} node.description={name}}}', song(name, notes, seconds)],
                              stdout=subprocess.DEVNULL)
    players.append(player)
    return player


def hertz(channel):
    # The gate between two notes can add one, which is less than 1% too much.
    ups = [i for i in range(1, len(channel)) if channel[i - 1] < 0 <= channel[i]]
    return round((len(ups) - 1) * RATE / (ups[-1] - ups[0]), 1) if len(ups) > 2 else 0


def main():
    device('test_828_out', 'Audio/Sink', 2)
    outputs = [f'test_828_out:monitor_AUX{i}' for i in range(2)]
    core = Core()
    loud = lambda: max(map(abs, record(outputs, 0.3)[0]), default=0)
    try:
        core.ask('setSettings', settings={'rate': RATE, 'quantum': 256})
        core.edit(block('o', 'oscillator', 'Oscillator'), block('out', 'hardware-out', 'Out', device='test_828_out', channels=[1, 2]),
                  cable('1', 'o', 'out', out='sine'))
        check('a synth plays while nothing else does', until(lambda: core.status()['running']), True)
        time.sleep(0.3)
        check('at middle C', hertz(record(outputs)[0]), lambda f: abs(f - 261.6) < 0.5)
        core.edit({'edit': 'removeCable', 'id': '1'})
        check('and sleeps when it is heard nowhere', until(lambda: not core.status()['running']), True)

        player = keys('keystep', [69] * 30)
        found = lambda: [k for k in Core(start=False).welcome['keyboards']]
        check('a keyboard is found', until(lambda: len(found()) == 1), True)
        print('    ', found())
        core.edit(block('m', 'midi-in', 'Keys', keyboard=found()[0]['id']), block('v', 'vca', 'VCA'), cable('1', 'o', 'v', out='sine'),
                  cable('2', 'v', 'out'), cable('3', 'm', 'o', out='pitch', to='pitch'), cable('4', 'm', 'v', out='gate', to='cv'))
        time.sleep(0.5)
        check('its keys play', hertz(record(outputs, 0.4)[0]), lambda f: abs(f - 440) < 6)
        player.kill()
        check('unplugged with a key down, it falls silent', until(lambda: loud() < 0.001), True)
        check('and is gone from the list', until(lambda: not found()), True)
        player = keys('keystep', [57] * 30)
        time.sleep(1)
        check('plugged in again it plays again', hertz(record(outputs, 0.4)[0]), lambda f: abs(f - 220) < 3)
        core.edit({'edit': 'setConfig', 'id': 'm', 'key': 'keyboard', 'value': ''})
        check('what an app sends is not heard unless it is picked', until(lambda: loud() < 0.001), True)
        core.edit(block('k', 'keyboard', 'Keyboard'), {'edit': 'removeCable', 'id': '3'}, {'edit': 'removeCable', 'id': '4'},
                  cable('5', 'k', 'o', out='pitch', to='pitch'), cable('6', 'k', 'v', out='gate', to='cv'))
        time.sleep(0.5)
        core.ask('play', block='k', key=57, velocity=100)
        time.sleep(0.1)
        check('the keyboard on the bench plays', hertz(record(outputs, 0.4)[0]), lambda f: abs(f - 220) < 3)
        core.ask('play', block='k', key=57, velocity=0)
        check('until its key is let go', until(lambda: loud() < 0.001), True)
        other = Core(start=False)
        other.ask('play', block='k', key=57, velocity=100)
        check('another window plays it too', until(lambda: loud() > 0.1), True)
        other.socket.close()
        check('and lets go of its keys when it closes', until(lambda: loud() < 0.001), True)
        core.ask('quit')
        check('it ends when told to', core.process.wait(3), 0)
    finally:
        core.process.kill()
        for player in players:
            player.kill()
        destroy('test_828_out')
    print('failures', failures_now())


def failures_now():
    import system
    return system.failures


if __name__ == '__main__':
    main()
    sys.exit(failures_now() > 0)
