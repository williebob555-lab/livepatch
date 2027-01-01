#!/usr/bin/env python3
"""Files and recordings of the Sampler, through the socket of a core with a simulated
sound card. Needs no PipeWire:

    crates/lp-core/tests/samples.py target/release/livepatch-core
"""
import array, json, math, os, shutil, socket, struct, subprocess, sys, tempfile, time

HOME = tempfile.mkdtemp(prefix='livepatch-samples-')
ENV = {**os.environ, 'LIVEPATCH_SIMULATE': '1', 'LIVEPATCH_SOCKET': f'{HOME}/core.sock', 'LIVEPATCH_STATE': f'{HOME}/state'}
RATE = 48_000
failures = 0


def check(what, is_, wanted):
    global failures
    good = wanted(is_) if callable(wanted) else is_ == wanted
    failures += not good
    print('ok  ' if good else 'FAIL', what, '' if good else f'- it is {is_!r}')


def until(true, seconds=5):
    end = time.time() + seconds
    while not (found := true()) and time.time() < end:
        time.sleep(0.02)
    return found


class Window:
    def __init__(self):
        self.socket, self.last, self.events = socket.socket(socket.AF_UNIX), 0, []
        self.socket.settimeout(5)
        until(lambda: self.socket.connect_ex(ENV['LIVEPATCH_SOCKET']) == 0)
        self.welcome = self.ask('hello', protocol=3)['ok']
        self.layout, self.patch = self.welcome['layout'], self.welcome['patch']

    def read(self, count):
        data = b''
        while len(data) < count:
            data += self.socket.recv(count - len(data)) or sys.exit('the core is gone')
        return data

    def frame(self):
        content = self.read(struct.unpack('<I', self.read(4))[0])
        if content[0]:
            return content[1:]
        message = json.loads(content[1:])
        if message.get('event') == 'layout':
            self.layout = message['layout']
        if 'patch' in message:
            self.patch = message['patch']
        return message

    def answer(self, id):
        while not isinstance(message := self.frame(), dict) or message.get('id') != id:
            pass
        return message

    def send(self, content, kind=0):
        self.socket.sendall(struct.pack('<IB', len(content) + 1, kind) + content)

    def ask(self, command, **more):
        self.last += 1
        self.send(json.dumps({'id': self.last, 'command': command, **more}).encode())
        return self.answer(self.last)

    def edit(self, *edits):
        answer = self.ask('edit', edits=list(edits))
        return answer['ok']['undo'] if 'ok' in answer else sys.exit(f'refused: {answer}')

    def sample(self, name, sound):
        self.last += 1
        text = name.encode()
        self.send(struct.pack('<III', self.last, RATE, len(text)) + text + sound.tobytes(), 2)
        return self.answer(self.last)

    def trace(self, block='s'):
        """State, seconds and slices."""
        self.send(json.dumps({'id': 0, 'command': 'levels'}).encode())
        while isinstance(content := self.frame(), dict):
            pass
        if struct.unpack('<I', content[:4])[0] != self.layout['id']:
            return self.trace(block)
        numbers = array.array('f', content[8:])
        at = len(numbers) - sum(t['count'] for t in self.layout['traces'])
        for trace in self.layout['traces']:
            if trace['block'] == block:
                return numbers[at:at + 3].tolist()
            at += trace['count']


def drums(count, every=0.2):
    sound = array.array('f')
    for i in range(int(count * every * RATE)):
        t = i / RATE % every
        sound.extend([0.7 * math.sin(2 * math.pi * 180 * t) * math.exp(-t * 30)] * 2)
    return sound


def config(key, value):
    return {'edit': 'setConfig', 'id': 's', 'key': key, 'value': value}


def param(name, value):
    return {'edit': 'setParam', 'id': 's', 'param': name, 'value': value}


def start():
    return subprocess.Popen([os.path.abspath(sys.argv[1])], env=ENV)


def main():
    core = start()
    try:
        w = Window()
        w.edit({'edit': 'addBlock', 'id': 's', 'block': {'kind': 'sampler', 'name': 'S', 'params': {'mode': 1}}},
               {'edit': 'addBlock', 'id': 'i', 'block': {'kind': 'hardware-in', 'name': 'I', 'config': {'channels': [1, 2]}}},
               {'edit': 'addCable', 'id': 'c', 'cable': {'from': {'block': 'i', 'port': 'out'}, 'to': {'block': 's', 'port': 'in'}}})
        check('a new one is empty', w.trace()[0], 0)
        four = w.sample('Four: drums.wav', drums(4))['ok']['sample']
        check('a file gets a name of its own', four, lambda n: n.startswith('Four drums wav-') and n.endswith('.wav'))
        eight = w.sample('Eight', drums(8))['ok']['sample']
        check('a file without sound is refused', w.sample('None', array.array('f')), lambda a: 'error' in a)
        undo = w.edit(config('sample', four))
        check('its hits are found', until(lambda: w.trace()[0] == 1 and w.trace()[2] == 4), True)
        check('and how long it is', w.trace()[1], lambda s: abs(s - 0.8) < 0.001)
        w.edit(config('sample', eight))
        check('another takes its place', until(lambda: w.trace()[2] == 8), True)
        w.edit(config('cuts', [0, 0.5, 0.75]), param('cut', 5))
        check('cuts by hand', until(lambda: w.trace()[2] == 3), True)
        check('a file that is gone is said to be', (w.edit(config('sample', 'gone.wav')), until(lambda: w.trace()[0] == 4))[1], True)
        w.edit(*undo)
        check('undo takes all of it out', until(lambda: w.trace()[0] == 0), True)

        w.edit(config('sample', four), param('start', 20))
        until(lambda: w.trace()[2] > 0)
        w.edit(param('record', 1))
        check('it records', until(lambda: w.trace()[0] == 2), True)
        time.sleep(0.7)
        w.edit(param('record', 0))
        new = until(lambda: w.trace() and w.patch['blocks']['s'].get('config', {}).get('sample') not in (four, None) and w.patch['blocks']['s'])
        check('the recording is a file', new and new['config']['sample'], lambda n: n and n.startswith('Recording-') and os.path.exists(f'{HOME}/state/samples/{n}'))
        check('and what belonged to the one before is reset', new and ('cuts' in new['config'], sorted(new['params'])), (False, ['mode']))
        check('it is on the tape still', w.trace(), lambda t: t[0] == 1 and 0.2 < t[1] < 1.5)
        long = w.trace()[1]
        w.edit(param('record', 1))
        w.edit(param('record', 0))
        time.sleep(0.5)
        check('a slip of the finger is no recording', w.trace(), lambda t: t[0] == 1 and abs(t[1] - long) < 0.001)
        check('a key on the screen is taken', 'ok' in w.ask('play', block='s', key=60, velocity=100), True)
        time.sleep(1.2)
        w.ask('quit')
        check('it ends when told to', core.wait(3), 0)

        core = start()
        w = Window()
        check('after a restart it is there again', until(lambda: abs(w.trace()[1] - long) < 0.001), True)
        big = array.array('f', bytes(8 * RATE * 310))
        big[0] = big[-1] = 0.5
        before = time.time()
        sample = w.sample('Long', big)['ok']['sample']
        check('a long one arrives within 3 s', time.time() - before, lambda s: s < 3)
        w.edit(config('sample', sample))
        check('and ends after 5 minutes', until(lambda: w.trace()[1] == 300, 15), True)
        w.ask('quit')
        core.wait(3)
    finally:
        core.kill()
        shutil.rmtree(HOME)
    print('failures', failures)
    return failures


if __name__ == '__main__':
    sys.exit(main() > 0)
