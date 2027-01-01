#!/usr/bin/env python3
"""A mixer that follows the calls of an app, with streams on a real PipeWire that say
what those of Discord say. Like system.py it wants a PipeWire of its own:

    XDG_RUNTIME_DIR=/tmp/test LIVEPATCH_TEST=1 crates/lp-core/tests/calls.py target/release/livepatch-core

Needs pipewire, pipewire-pulse and wireplumber running there, pacat and parec.
"""
import json, os, signal, socket, struct, subprocess, sys, tempfile, time

if os.environ.get('LIVEPATCH_TEST') != '1':
    sys.exit(__doc__)
TMP = tempfile.mkdtemp()
ENV = {**os.environ, 'LIVEPATCH_SOCKET': f'{TMP}/core.sock', 'LIVEPATCH_STATE': f'{TMP}/state'}
LEVEL = 'strip.a/mix.x/level'
failures = 0


def check(what, good, got=''):
    global failures
    failures += not good
    print('ok  ' if good else 'FAIL', what, '' if good else got, flush=True)


class Core:
    def __init__(self):
        self.process = subprocess.Popen([os.path.abspath(sys.argv[1])], env=ENV)
        end = time.time() + 5
        while True:
            self.line = socket.socket(socket.AF_UNIX)
            if self.line.connect_ex(ENV['LIVEPATCH_SOCKET']) == 0:
                break
            assert time.time() < end, 'no core'
            time.sleep(0.05)
        self.hello()

    def hello(self):
        self.welcome = self.ask('hello', protocol=3)
        return self.welcome

    def ask(self, command, **more):
        def read(count):
            data = b''
            while len(data) < count:
                data += self.line.recv(count - len(data)) or sys.exit('the core hung up')
            return data
        content = json.dumps({'id': 1, 'command': command, **more}).encode()
        self.line.sendall(struct.pack('<IB', len(content) + 1, 0) + content)
        while True:
            message = json.loads(read(struct.unpack('<I', read(4))[0])[1:])
            if 'event' not in message:
                assert 'ok' in message, message
                return message['ok']

    def edit(self, *edits, **more):
        return self.ask('edit', edits=list(edits), **more)

    def level(self):
        return self.hello()['patch']['blocks']['m'].get('params', {}).get(LEVEL, 0)

    def becomes(self, level, seconds):
        end = time.time() + seconds
        while self.level() != level and time.time() < end:
            time.sleep(0.05)
        return self.level() == level

    def stays(self, level, seconds):
        end = time.time() + seconds
        while time.time() < end:
            if self.level() != level:
                return False
            time.sleep(0.1)
        return True

    def end(self):
        self.process.send_signal(signal.SIGTERM)
        self.process.wait()


def stream(tool, name, binary, *more):
    return subprocess.Popen([tool, '--raw', f'--client-name={name}', f'--property=application.process.binary={binary}', *more,
                             *(['/dev/zero'] if tool == 'pacat' else [])], stdout=subprocess.DEVNULL)


def stop(*all):
    for one in all:
        one.kill()
        one.wait()


def follow(**then):
    return {'edit': 'setConfig', 'id': 'm', 'key': 'follow', 'value': [{'app': 'discord', 'name': 'Discord', 'scene': 'calls', **then}]}


def move(level):
    return {'edit': 'setParam', 'id': 'm', 'param': LEVEL, 'value': level}


scene = lambda id, level: {'id': id, 'name': id, 'params': {LEVEL: level}}
voice = lambda tool: stream(tool, 'WEBRTC VoiceEngine', 'Discord')
core = Core()
core.edit({'edit': 'addBlock', 'id': 'm', 'block': {
    'kind': 'mixer', 'name': 'Mixer', 'strips': [{'id': 'a', 'name': 'A'}], 'mixes': [{'id': 'x', 'name': 'X', 'channels': 2}],
    'config': {'scenes': [scene('main', -10), scene('calls', -30), scene('music', -5)]}}},
    {'edit': 'addBlock', 'id': 'mic', 'block': {'kind': 'app-out', 'name': 'Mic', 'config': {'channels': 1}}},
    {'edit': 'addBlock', 'id': 'out', 'block': {'kind': 'app-in', 'name': 'Apps', 'config': {'channels': 2}}},
    follow(then='main'))
core.ask('recallScene', block='m', scene='main')
time.sleep(1)

sounds = stream('pacat', 'Chromium', 'Discord')
meter = stream('parec', 'Volume Control', 'Discord', '--property=stream.monitor=true')
check('Discord runs and plays a sound, without a call', core.stays(-10, 2))
check('and is in the list', core.hello()['programs'] == [{'id': 'discord', 'name': 'Discord', 'calls': False}], core.welcome['programs'])
stop(meter)

mic, voices = voice('parec'), voice('pacat')
began = time.time()
check('a call brings its scene, at once', core.becomes(-30, 0.7), core.level())
print(f'     {time.time() - began:.2f} s after the app opened its streams')
stop(mic)
check('muted it is still one', core.stays(-30, 2.5), core.level())
stop(voices)
time.sleep(0.4)
mic = voice('parec')
check('so is one that reconnects', core.stays(-30, 2.5), core.level())
core.edit(move(-28))
stop(mic)
check('the end brings Main, also after a fader was moved', core.becomes(-10, 1.8), core.level())

# What the window does on a click: edits of its own, and then a hand on the fader.
mic = voice('parec')
core.becomes(-30, 3)
core.edit(move(-5), seconds=0.26)
core.edit(move(-7))
stop(mic)
check('another scene picked during the call stays', core.stays(-7, 2.5), core.level())

core.edit(follow(), move(-17))
mic = voice('parec')
check('again', core.becomes(-30, 3), core.level())
core.end()
stop(mic)
core = Core()
check('a call that ends while LivePatch is off: as it was before', core.level() == -30 and core.becomes(-17, 3), core.level())
mic = voice('parec')
core.becomes(-30, 3)
core.end()
core = Core()
check('one that goes on meanwhile', core.stays(-30, 2.5), core.level())
stop(mic)
check('ends as usual', core.becomes(-17, 3), core.level())
core.edit({**follow(), 'value': None})
mic = voice('parec')
check('nothing without a rule', core.stays(-17, 1.5), core.level())
core.edit(follow())
check('a rule made during a call counts for that call', core.becomes(-30, 1), core.level())
stop(mic)
check('and for its end', core.becomes(-17, 3), core.level())
stop(sounds)
core.end()
print('failed', failures)
sys.exit(failures > 0)
