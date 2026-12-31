#!/usr/bin/env python3
"""The knobs of a MIDI controller against a real PipeWire. Runs in one of its own, as
system.py does and with what that needs:

    XDG_RUNTIME_DIR=/tmp/test LIVEPATCH_TEST=1 crates/lp-core/tests/controls.py target/debug/livepatch-core

The controller is pw-midiplay with a file, which PipeWire shows as an app.
"""
import select
from system import *


def tape(name, messages, apart=0.05):
    """One message after the other, `apart` seconds. 960 ticks are a second."""
    long = lambda n: bytes([0x80 | n >> 7, n & 0x7F])
    track = b''.join(long(int(apart * 960)) + bytes(m) for m in messages) + b'\0\xff\x2f\0'
    path = f'{TMP}/{name}.mid'
    with open(path, 'wb') as file:
        file.write(b'MThd' + struct.pack('>IHHH', 6, 0, 1, 480) + b'MTrk' + struct.pack('>I', len(track)) + track)
    return path


def controller(name, messages, apart=0.05):
    player = subprocess.Popen(['pw-midiplay', '--target', '0', '-P', f'{{node.name={name} node.description={name}}}', tape(name, messages, apart)],
                              stdout=subprocess.DEVNULL)
    players.append(player)
    return player


def events(core, name, seconds):
    """What the core tells by itself in this time."""
    found, end = [], time.time() + seconds
    while (left := end - time.time()) > 0 and select.select([core.socket], [], [], left)[0]:
        frame = core.read(struct.unpack('<I', core.read(4))[0])
        message = json.loads(frame[1:]) if frame[0] == 0 else {}
        if message.get('event') == name:
            found.append(message)
    return found


def main():
    device('test_828_out', 'Audio/Sink', 2)
    core = Core()
    param = lambda: Core(start=False).welcome['patch']['blocks']['q'].get('params', {}).get('low')
    sweep = [(0xB0, 21, v % 128) for v in range(600)]
    try:
        core.edit(block('q', 'eq', 'EQ'))
        check('it sleeps while nothing is to be heard', until(lambda: not core.status()['running']), True)
        player = controller('nano', sweep)
        check('the controller is found', until(lambda: len(Core(start=False).welcome['keyboards']) == 1), True)
        device_id = Core(start=False).welcome['keyboards'][0]['id']
        core.ask('learn', on=True)
        heard = events(core, 'moved', 1.5)
        check('a window that learns is told what moves', heard[0]['control'] if heard else None,
              {'device': device_id, 'channel': 1, 'sends': {'type': 'controller', 'number': 21}})
        check('about as often as it moves', len(heard), lambda n: 12 <= n <= 30)
        core.ask('learn', on=False)
        check('and then no more', len(events(core, 'moved', 0.5)), 0)
        check('and it sleeps again', until(lambda: not core.status()['running']), True)
        core.edit({'edit': 'addBinding', 'id': 'k', 'binding': {'control': heard[0]['control'], 'block': 'q', 'param': 'low'}})
        first = until(lambda: param() is not None) and param()
        check('the knob turns the parameter, though nothing sounds', until(lambda: param() not in (None, first)), True)
        check('and other windows see it', len(events(core, 'edited', 1)), lambda n: n >= 10)
        player.kill()
        check('unplugged, the core sleeps', until(lambda: not core.status()['running']), True)
        stays = param()
        player = controller('nano', [(0xB0, 21, 0)] + [(0xB0, 21, 127)] * 200)
        check('plugged in again it turns again', until(lambda: param() not in (stays, None)), True)
        core.edit({'edit': 'removeBinding', 'id': 'k'})
        check('without a binding the core sleeps', until(lambda: not core.status()['running']), True)
        core.ask('quit')
        check('it ends when told to', core.process.wait(3), 0)
    finally:
        core.process.kill()
        for player in players:
            player.kill()
        destroy('test_828_out')
    import system
    print('failures', system.failures)
    return system.failures


if __name__ == '__main__':
    sys.exit(main() > 0)
