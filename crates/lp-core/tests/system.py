#!/usr/bin/env python3
"""The core against a real PipeWire, with a simulated 828: 22 channels in and 24
out at 96 kHz. It makes devices and plays test signals, so it wants a PipeWire of
its own and not the one somebody listens to:

    XDG_RUNTIME_DIR=/tmp/test LIVEPATCH_TEST=1 crates/lp-core/tests/system.py target/release/livepatch-core

Needs pipewire and wireplumber running there, pw-cat, pw-cli, pw-link and pw-dump.
"""
import array, json, os, signal, socket, struct, subprocess, sys, tempfile, time, wave

if os.environ.get('LIVEPATCH_TEST') != '1':
    sys.exit(__doc__)
BIN = os.path.abspath(sys.argv[1])
TMP = tempfile.mkdtemp()
ENV = {**os.environ, 'LIVEPATCH_SOCKET': f'{TMP}/core.sock', 'LIVEPATCH_STATE': f'{TMP}/state'}
RATE = 96000
RAW = ['--raw'] if '--raw' in subprocess.run(['pw-cat', '--help'], capture_output=True, text=True).stdout else []
failures = 0
players = []


def check(what, got, wanted):
    global failures
    good = wanted(got) if callable(wanted) else got == wanted
    failures += not good
    print('ok  ' if good else 'FAIL', what, '' if good else got)


def sh(*args):
    return subprocess.run(args, capture_output=True, text=True).stdout


def until(true, seconds=3):
    end = time.time() + seconds
    while time.time() < end:
        if true():
            return True
        time.sleep(0.05)
    return False


class Core:
    def __init__(self, start=True):
        self.process = subprocess.Popen([BIN], env=ENV) if start else None
        self.socket = socket.socket(socket.AF_UNIX)
        until(lambda: self.socket.connect_ex(ENV['LIVEPATCH_SOCKET']) == 0)
        self.welcome = self.ask('hello', protocol=3)['ok']

    def read(self, count):
        data = b''
        while len(data) < count:
            data += self.socket.recv(count - len(data)) or sys.exit('the core hung up')
        return data

    def ask(self, command, **more):
        content = json.dumps({'id': 1, 'command': command, **more}).encode()
        self.socket.sendall(struct.pack('<IB', len(content) + 1, 0) + content)
        while True:
            frame = self.read(struct.unpack('<I', self.read(4))[0])
            if frame[0] == 1:
                return struct.unpack(f'<{(len(frame) - 5) // 4}f', frame[5:])
            message = json.loads(frame[1:])
            if 'event' not in message:
                return message

    def edit(self, *edits):
        reply = self.ask('edit', edits=list(edits))
        assert 'ok' in reply, reply

    @staticmethod
    def status():
        return Core(start=False).welcome['status']


def block(id, kind, name, **config):
    return {'edit': 'addBlock', 'id': id, 'block': {'kind': kind, 'name': name, 'config': config}}


def cable(id, a, b, out='out', to='in'):
    return {'edit': 'addCable', 'id': id,
            'cable': {'from': {'block': a, 'port': out}, 'to': {'block': b, 'port': to}}}


def aux(count):
    return ','.join(f'AUX{i}' for i in range(count))


def device(name, kind, channels):
    sh('pw-cli', 'create-node', 'adapter',
       f'{{ factory.name=support.null-audio-sink node.name={name} node.description={name} media.class={kind} '
       f'audio.rate={RATE} audio.channels={channels} audio.position=[{aux(channels)}] '
       f'object.linger=true priority.session=1000 }}')
    until(lambda: name in sh('pw-link', '-i'))


def destroy(name):
    for item in json.loads(sh('pw-dump')):
        if item['type'].endswith('Node') and item['info']['props'].get('node.name') == name:
            sh('pw-cli', 'destroy', str(item['id']))


def link(a, b):
    """Until it is there: a link to a node that is only just arriving can get lost."""
    def there():
        sh('pw-link', a, b)
        lines = sh('pw-link', '-l', '-o').splitlines()
        return any(line == a and f'|-> {b}' in ''.join(lines[i:i + 9]) for i, line in enumerate(lines))
    until(there)


def play(samples, channels, to):
    """Repeats one second of samples into the channels of the device `to`."""
    path = f'{TMP}/play.wav'
    with wave.open(path, 'wb') as file:
        file.setparams((channels, 2, RATE, 0, 'NONE', ''))
        file.writeframes(samples.tobytes() * 60)
    player = subprocess.Popen(['pw-cat', '-p', '--target', '0', '--channel-map', aux(channels),
                               '-P', '{node.name=feeder}', path])
    players.append(player)
    until(lambda: sh('pw-link', '-o').count('feeder:') == channels)
    for i in range(channels):
        link(f'feeder:output_AUX{i}', f'{to}:input_AUX{i}')
    return player


def record(ports, seconds=0.5):
    path = f'{TMP}/tape.wav'
    recorder = subprocess.Popen(['pw-cat', '-r', '--target', '0', '--rate', str(RATE), '--channels', str(len(ports)),
                                 '--channel-map', aux(len(ports)), '--format', 'f32', *RAW, '-P', '{node.name=taper}', '-' if RAW else path],
                                stdout=open(path, 'wb') if RAW else None)
    until(lambda: sh('pw-link', '-i').count('taper:') == len(ports))
    for i, port in enumerate(ports):
        link(port, f'taper:input_AUX{i}')
    time.sleep(seconds)
    recorder.send_signal(signal.SIGINT)
    recorder.wait()
    data = open(path, 'rb').read()
    # Raw to a named file goes to nowhere useful with 1.4.7.
    if not RAW:
        data = data[data.index(b'data') + 8:]
    samples = array.array('f')
    samples.frombytes(data[:len(data) // (4 * len(ports)) * 4 * len(ports)])
    return [samples[i::len(ports)] for i in range(len(ports))]


def levels(ports):
    return [round(channel[-300], 3) for channel in record(ports)]


def main():
    device('test_828_out', 'Audio/Sink', 24)
    device('test_828_in', 'Audio/Source/Virtual', 22)
    outputs = [f'test_828_out:monitor_AUX{i}' for i in range(24)]
    steps = [round((i + 1) / 40, 3) for i in range(22)]
    constant = array.array('h', [round(s * 32768) for s in steps] * RATE)
    core = Core()
    try:
        core.ask('setSettings', settings={'rate': RATE, 'quantum': 256})
        player = play(constant, 22, 'test_828_in')
        everything = list(range(1, 23))
        core.edit(block('in', 'hardware-in', 'In', device='test_828_in', channels=everything),
                  block('out', 'hardware-out', 'Out', device='test_828_out', channels=everything), cable('1', 'in', 'out'))
        time.sleep(0.3)
        check('all 22 inputs arrive in order', levels(outputs), steps + [0, 0])
        status = core.status()
        check('at 96 kHz and the buffer that was set', (status['rate'], status['quantum']), (RATE, 256))
        core.edit(block('rev', 'hardware-out', 'Reversed', device='test_828_out', channels=list(range(24, 2, -1))),
                  {'edit': 'removeBlock', 'id': 'out'}, cable('2', 'in', 'rev'))
        time.sleep(0.3)
        check('reversed', levels(outputs), [0, 0] + steps[::-1])

        core.edit({'edit': 'removeBlock', 'id': 'rev'}, block('mic', 'hardware-in', 'Mic', device='test_828_in', channels=[5]),
                  block('d', 'app-out', 'Discord Mic'), cable('3', 'mic', 'd'))
        names = lambda: [n for n in sh('pw-dump').split('"') if n in ('Discord Mic', 'Stream Mic')]
        check('a block is a device with its name', until(lambda: 'Discord Mic' in names()), True)
        # pw-cat itself can fall silent when another device begins to set the pace.
        player.kill()
        until(lambda: 'feeder' not in sh('pw-link', '-o'))
        player = play(constant, 22, 'test_828_in')
        microphone = [f'livepatch.microphone.discord_20mic:capture_{c}' for c in ('FL', 'FR')]
        check('one channel reaches both sides of the microphone', levels(microphone), [steps[4]] * 2)
        # Two microphones into a mixer, one mix for the room and one for Discord.
        desk = block('desk', 'mixer', 'Mixer')
        desk['block'] |= {'strips': [{'id': 'a'}, {'id': 'b'}], 'mixes': [{'id': 'room'}, {'id': 'voice'}],
                          'params': {'strip.a/mix.room/level': -90, 'strip.b/mix.voice/level': -90}}
        core.edit({'edit': 'removeCable', 'id': '3'}, desk, block('mic2', 'hardware-in', 'Mic 2', device='test_828_in', channels=[9]),
                  block('room', 'hardware-out', 'Room', device='test_828_out', channels=[1, 2]),
                  cable('m1', 'mic', 'desk', to='strip.a/in'), cable('m2', 'mic2', 'desk', to='strip.b/in'),
                  cable('m3', 'desk', 'd', out='mix.voice/out'), cable('m4', 'desk', 'room', out='mix.room/out'))
        time.sleep(0.3)
        check('the mixer sends each mix its own way', levels(outputs[:4]) + levels(microphone), [steps[8]] * 2 + [0, 0] + [steps[4]] * 2)
        # Scenes, as a keyboard shortcut recalls them: the microphones change places.
        swap = {'strip.a/mix.room/level': 0, 'strip.b/mix.room/level': -90,
                'strip.a/mix.voice/level': -90, 'strip.b/mix.voice/level': 0}
        core.edit({'edit': 'setConfig', 'id': 'desk', 'key': 'scenes', 'value': [
            {'id': 's1', 'name': 'One', 'params': desk['block']['params'] | {'strip.b/mix.room/level': 0, 'strip.a/mix.voice/level': 0}},
            None, {'id': 's3', 'name': 'Swap', 'params': swap}]})
        run = lambda *args: subprocess.run([BIN, '--scene', *args], env=ENV, capture_output=True, text=True).returncode
        check('a scene by the number of its key', run('3'), 0)
        time.sleep(0.6)
        check('it sounds', levels(outputs[:4]) + levels(microphone), [steps[4]] * 2 + [0, 0] + [steps[8]] * 2)
        check('the next scene, of a mixer by name', run('Mixer', 'next'), 0)
        time.sleep(0.6)
        check('that one too', levels(outputs[:4]) + levels(microphone), [steps[8]] * 2 + [0, 0] + [steps[4]] * 2)
        check('no such scene', run('2'), 1)
        core.edit(*({'edit': 'removeBlock', 'id': id} for id in ('desk', 'mic2', 'room')), cable('3', 'mic', 'd'))
        player.kill()
        check('it sleeps when nobody records', until(lambda: not core.status()['running']), True)
        core.edit({'edit': 'renameBlock', 'id': 'd', 'name': 'Stream Mic'})
        check('renamed', until(lambda: set(names()) == {'Stream Mic'}), True)

        core.edit(block('o', 'hardware-out', 'Out', device='test_tv'), cable('4', 'mic', 'o'))
        missing = lambda: [p['code'] for p in core.status()['problems']]
        check('a missing device is reported', missing(), ['deviceMissing'])
        device('test_tv', 'Audio/Sink', 2)
        check('and used when it arrives', until(lambda: not missing() and '|<- LivePatch' in sh('pw-link', '-l', '-i')), True)
        destroy('test_tv')
        check('and reported when it leaves', until(lambda: missing() == ['deviceMissing']), True)

        # A click per second through the core, and beside it.
        clicks = array.array('h', [0, 0] * RATE)
        clicks[1000] = 30000
        core.edit({'edit': 'setConfig', 'id': 'mic', 'key': 'channels', 'value': [1]},
                  {'edit': 'setConfig', 'id': 'o', 'key': 'device', 'value': 'test_828_out'})
        player = play(clicks, 2, 'test_828_in')
        link('test_828_in:capture_AUX0', 'test_828_out:playback_AUX9')
        core_side, beside = record([outputs[0], outputs[9]], 1.5)
        at = lambda channel: [i for i, s in enumerate(channel) if s > 0.4]
        check('the core adds no delay', (at(core_side), len(at(beside)) > 0), (at(beside), True))
        player.kill()

        core.process.send_signal(signal.SIGKILL)
        core.process.wait()
        core = Core()
        check('the patch is still there after a crash', sorted(core.welcome['patch']['blocks']), ['d', 'in', 'mic', 'o'])
        second = subprocess.run([BIN], env=ENV, capture_output=True, text=True)
        check('a second core does not start', (second.returncode, 'running already' in second.stderr), (1, True))
        core.ask('quit')
        check('it ends when told to', core.process.wait(3), 0)
        check('and leaves the clock as it was', [line for line in sh('pw-metadata', '-n', 'settings').splitlines() if 'force-' in line],
              lambda lines: len(lines) == 2 and all("value:'0'" in line for line in lines))
        check('and takes its devices along', until(lambda: not names()), True)
    finally:
        for process in [core.process, *players]:
            process.kill()
        for name in ('test_828_out', 'test_828_in', 'test_tv'):
            destroy(name)
    sys.exit(failures > 0)


if __name__ == '__main__':
    main()
