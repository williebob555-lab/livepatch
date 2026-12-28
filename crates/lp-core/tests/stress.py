#!/usr/bin/env python3
"""Changes the patch at random, as fast as nobody would, against a real PipeWire
with a simulated 828 at 96 kHz, and listens to every sample that comes out:

    XDG_RUNTIME_DIR=/tmp/test LIVEPATCH_TEST=1 crates/lp-core/tests/stress.py target/release/livepatch-core SECONDS [SEED]

- After every change, all 24 outputs have to play what the patch says. That finds
  outputs that stay silent although everything looks connected.
- One path is never touched. It must not have a single sample that differs. Beside
  it runs one without the core, to tell our faults from those of PipeWire.

Needs the same as system.py, and pipewire-pulse, parec, pacat and numpy.
"""
import json, os, random, socket, struct, subprocess, sys, tempfile, threading, time
import numpy as np

if os.environ.get('LIVEPATCH_TEST') != '1' or len(sys.argv) < 3:
    sys.exit(__doc__)
BIN, SECONDS = os.path.abspath(sys.argv[1]), float(sys.argv[2])
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else random.randrange(10**6)
TMP = tempfile.mkdtemp()
ENV = {**os.environ, 'LIVEPATCH_SOCKET': f'{TMP}/core.sock', 'LIVEPATCH_STATE': f'{TMP}/state'}
RATE, INS, OUTS = 96000, 22, 24
STEP = [(i + 1) / 64 for i in range(INS)]
running = []


def aux(count, prefix='AUX', start=0):
    return ','.join(f'{prefix}{i + start}' for i in range(count))


def pw(*args):
    return subprocess.run(args, capture_output=True, text=True).stdout


def device(name, kind, channels):
    pw('pw-cli', 'create-node', 'adapter',
       f'{{ factory.name=support.null-audio-sink node.name={name} media.class={kind} audio.rate={RATE} '
       f'audio.channels={channels} audio.position=[{aux(channels)}] object.linger=true priority.session=1000 }}')


class Core:
    def __init__(self):
        self.process = subprocess.Popen([BIN], env=ENV)
        self.socket = socket.socket(socket.AF_UNIX)
        while self.socket.connect_ex(ENV['LIVEPATCH_SOCKET']):
            time.sleep(0.05)
        self.ask('hello', protocol=3)

    def read(self, count):
        data = b''
        while len(data) < count:
            data += self.socket.recv(count - len(data)) or sys.exit('the core is gone')
        return data

    def ask(self, command, **more):
        content = json.dumps({'id': 1, 'command': command, **more}).encode()
        self.socket.sendall(struct.pack('<IB', len(content) + 1, 0) + content)
        while True:
            frame = self.read(struct.unpack('<I', self.read(4))[0])
            if frame[0] == 1:
                return struct.unpack(f'<I{len(frame) // 4 - 1}f', frame[1:])
            message = json.loads(frame[1:])
            if message.get('event') == 'status':
                self.status = message['status']
            if 'event' not in message:
                assert 'ok' in message, (command, more, message)
                return message['ok']

    def edit(self, *edits):
        return self.ask('edit', edits=list(edits))


class Ear(threading.Thread):
    """Hears a whole device, and keeps the newest samples and every fault on one channel."""

    def __init__(self, source, channels, steady=None, value=0.0):
        super().__init__(daemon=True)
        self.channels, self.steady, self.value = channels, steady, value
        self.now, self.faults, self.heard, self.begun = np.zeros(channels), [], 0, False
        self.beside = 0
        # By a name that starts with "pw-" the core lets it see other devices.
        maps = aux(channels, 'aux')
        self.process = subprocess.Popen(
            ['parec', '--client-name=pw-ear', '-d', source, '--format=float32le', f'--rate={RATE}', f'--channels={channels}',
             f'--channel-map={maps}', '--latency-msec=30', '--raw'], stdout=subprocess.PIPE)
        running.append(self.process)
        self.start()

    def run(self):
        size, rest = 4 * self.channels, b''
        while data := self.process.stdout.read1(1 << 18):
            data = rest + data
            whole = len(data) // size * size
            rest, data = data[whole:], data[:whole]
            if not data:
                continue
            block = np.frombuffer(data, '<f4').reshape(-1, self.channels)
            if self.steady is not None:
                bad = np.abs(block[:, self.steady] - self.value) > 1e-3
                self.begun |= not bad[-1]
                if self.begun and bad.any():
                    also = np.abs(block[bad][:, -2] - STEP[INS - 2]) > 1e-3
                    self.beside += also.all()
                    self.faults.append((self.heard + int(bad.argmax()), int(bad.sum()), time.time()))
            self.heard += len(block)
            self.now = block[-1].copy()


class Player:
    """Constant levels into the simulated 828, a different one on each channel."""

    def __init__(self):
        # What plays into the default device follows when that becomes another one.
        pw('pactl', 'set-default-sink', 'stress_tv')
        self.process = subprocess.Popen(
            # By this name the core lets it see other devices.
            ['pacat', '--client-name=pw-feeder', '-d', 'stress_feed', '--format=float32le', f'--rate={RATE}', f'--channels={INS}',
             f'--channel-map={aux(INS, "aux")}', '--latency-msec=100', '--raw'], stdin=subprocess.PIPE)
        running.append(self.process)
        threading.Thread(target=self.feed, daemon=True).start()
        # An app can not play into a source, so it takes the way through a sink.
        for i in range(INS):
            pw('pw-link', f'stress_feed:monitor_AUX{i}', f'stress_in:input_AUX{i}')

    def feed(self):
        second = np.tile(np.array(STEP, '<f4'), (RATE // 10, 1)).tobytes()
        try:
            while True:
                self.process.stdin.write(second)
        except (BrokenPipeError, ValueError):
            pass


def main():
    print('seed', SEED, flush=True)
    dice = random.Random(SEED)
    device('stress_out', 'Audio/Sink', OUTS)
    device('stress_tv', 'Audio/Sink', 2)
    device('stress_in', 'Audio/Source/Virtual', INS)
    device('stress_feed', 'Audio/Sink', INS)
    time.sleep(1)
    core = Core()
    running.append(core.process)
    core.ask('setSettings', settings={'rate': RATE, 'quantum': 256})
    Player()
    block = lambda id, kind, name, config, **more: {
        'edit': 'addBlock', 'id': id, 'block': {'kind': kind, 'name': name, 'config': config, **more}}
    cable = lambda id, a, b, out='out', to='in': {
        'edit': 'addCable', 'id': id, 'cable': {'from': {'block': a, 'port': out}, 'to': {'block': b, 'port': to}}}
    core.edit(block('steady_in', 'hardware-in', 'Steady', {'device': 'stress_in', 'channels': [INS]}),
              block('steady_out', 'hardware-out', 'Steady', {'device': 'stress_out', 'channels': [OUTS]}),
              cable('steady', 'steady_in', 'steady_out'))
    pw('pw-link', f'stress_in:capture_AUX{INS - 2}', f'stress_out:playback_AUX{OUTS - 2}')
    ear = Ear('stress_out.monitor', OUTS, OUTS - 1, STEP[INS - 1])
    source = Ear('stress_in', INS, INS - 1, STEP[INS - 1])
    for _ in range(50):
        time.sleep(0.1)
        if np.abs(source.now - STEP).max() < 1e-3 and ear.begun:
            break
    else:
        sys.exit(f'no test signal: {source.now}, {ear.now}')

    # The model: strips {id: (first input, {mix: on}, muted)}, mixes {id: (device, first output)}.
    strips, mixes, apps, count = {}, {}, {}, 0
    core.edit(block('desk', 'mixer', 'Mixer', {}))
    silent, slowest, changes, end = 0, 0.0, 0, time.time() + SECONDS

    def new():
        nonlocal count
        count += 1
        return f'n{count}'

    def set_param(path, value):
        return {'edit': 'setParam', 'id': 'desk', 'param': path, 'value': value}

    def change():
        what = dice.randrange(12)
        if (what == 0 or not strips) and len(strips) < 8:
            id, first = new(), dice.randrange(INS - 2)
            strips[id] = [first, {}, False]
            return [block(id, 'hardware-in', id, {'device': 'stress_in', 'channels': [first + 1, first + 2]}),
                    {'edit': 'addStrip', 'id': 'desk', 'strip': {'id': id}, 'index': dice.randrange(9)},
                    cable(id, id, 'desk', to=f'strip.{id}/in')]
        free = [o for o in range(0, OUTS - 2, 2) if ('stress_out', o) not in mixes.values()]
        if (what == 1 or not mixes) and len(mixes) < 5:
            id = new()
            mixes[id] = ('stress_out', dice.choice(free))
            return [{'edit': 'addMix', 'id': 'desk', 'mix': {'id': id}, 'index': dice.randrange(6)}, out(id),
                    cable(id, 'desk', id, out=f'mix.{id}/out')]
        if what == 2 and len(strips) > 1:
            id = dice.choice(list(strips))
            del strips[id]
            return [{'edit': 'removeBlock', 'id': id}, {'edit': 'removeStrip', 'id': 'desk', 'strip': id}]
        if what == 3 and len(mixes) > 1:
            id = dice.choice(list(mixes))
            del mixes[id]
            return [{'edit': 'removeBlock', 'id': id}, {'edit': 'removeMix', 'id': 'desk', 'mix': id}]
        if what in (4, 5, 6) and mixes:
            # Elsewhere on the same device, or to the TV and back.
            id = dice.choice(list(mixes))
            tv = ('stress_tv', 0)
            mixes[id] = tv if what == 6 and tv not in mixes.values() else ('stress_out', dice.choice(free))
            to, first = mixes[id]
            return [{'edit': 'setConfig', 'id': id, 'key': 'device', 'value': to},
                    {'edit': 'setConfig', 'id': id, 'key': 'channels', 'value': [first + 1, first + 2]}]
        if what == 7 and strips and mixes:
            strip, mix = dice.choice(list(strips)), dice.choice(list(mixes))
            strips[strip][1][mix] = not strips[strip][1].get(mix, True)
            return [set_param(f'strip.{strip}/mix.{mix}/level', 0 if strips[strip][1][mix] else -90)]
        if what == 8 and strips:
            strip = dice.choice(list(strips))
            strips[strip][2] = not strips[strip][2]
            return [set_param(f'strip.{strip}/mute', int(strips[strip][2]))]
        if what == 9 and len(apps) < 4:
            id = new()
            apps[id] = dice.choice(['app-in', 'app-out'])
            return [block(id, apps[id], f'App {id}', {})]
        if what == 10 and apps:
            id = dice.choice(list(apps))
            del apps[id]
            return [{'edit': 'removeBlock', 'id': id}]
        if what == 11 and apps:
            return [{'edit': 'renameBlock', 'id': dice.choice(list(apps)), 'name': f'App {new()}'}]
        return []

    def out(id):
        to, first = mixes[id]
        return block(id, 'hardware-out', id, {'device': to, 'channels': [first + 1, first + 2]})

    def expected():
        level = np.zeros(OUTS)
        level[OUTS - 1] = STEP[INS - 1]
        level[OUTS - 2] = STEP[INS - 2]
        for id, (to, first) in mixes.items():
            if to == 'stress_out':
                for start, sends, muted in strips.values():
                    if sends.get(id, True) and not muted:
                        level[first] += STEP[start]
                        level[first + 1] += STEP[start + 1]
        return level

    said = time.time()
    while time.time() < end:
        burst = [edits for edits in (change() for _ in range(dice.choice([1, 1, 2, 5]))) if edits]
        for edits in burst:
            core.edit(*edits)
            changes += 1
            time.sleep(dice.choice([0, 0, 0.004, 0.03]))
        begun = time.time()
        right = lambda: np.abs(ear.now - expected()).max() < 1e-3
        while not right() and time.time() - begun < 4:
            time.sleep(0.01)
        slowest = max(slowest, time.time() - begun)
        if not right():
            if np.abs(source.now - STEP).max() > 1e-3:
                sys.exit(f'the test signal itself is gone: {source.now}')
            silent += 1
            print('WRONG after', json.dumps(burst), '\n  is    ', ear.now.round(3).tolist(),
                  '\n  should', expected().round(3).tolist(), flush=True)
        if time.time() - said > 30:
            said = time.time()
            core.ask('hello', protocol=3)
            print(f'{changes} changes, {silent} wrong, {len(ear.faults)} faults on the steady path '
                  f'({len(source.faults)} in the test signal), slowest {slowest:.2f} s', flush=True)
    status = core.ask('hello', protocol=3)['status']
    print(f'{changes} changes in {SECONDS:.0f} s. Wrong afterwards: {silent}. Slowest: {slowest:.2f} s. '
          f'Overloads: {status["overloads"]}. Skipped by PipeWire: {status["skipped"]}. Problems: {status["problems"]}')
    print('faults on the steady path (sample, how many):', [f[:2] for f in ear.faults][:20])
    print(f'of these also beside the core: {ear.beside} of {len(ear.faults)}')
    print('faults in the test signal:', [f[:2] for f in source.faults][:20])
    core.ask('quit')
    return silent or [f for f in ear.faults if not any(abs(f[2] - s[2]) < 0.5 for s in source.faults)]


bad = True
try:
    bad = main()
finally:
    for process in running:
        process.kill()
    # It can print a second list if something changes meanwhile.
    for item in json.JSONDecoder().raw_decode(pw('pw-dump'))[0]:
        if item['type'].endswith('Node') and item['info']['props'].get('node.name', '').startswith('stress_'):
            pw('pw-cli', 'destroy', str(item['id']))
os._exit(bool(bad))
