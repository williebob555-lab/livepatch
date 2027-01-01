#!/usr/bin/env python3
"""The system's default output follows the Audio In that plays, for the volume keys,
and no app moves with it. Like system.py it wants a PipeWire of its own:

    XDG_RUNTIME_DIR=/tmp/test LIVEPATCH_TEST=1 crates/lp-core/tests/volume.py target/release/livepatch-core

Needs pipewire, pipewire-pulse and wireplumber running there, pacat and pactl.
Takes about a minute and a half, as it is about who plays for how long.
"""
import json, math, os, signal, socket, struct, subprocess, sys, tempfile, threading, time

if os.environ.get('LIVEPATCH_TEST') != '1':
    sys.exit(__doc__)
TMP = tempfile.mkdtemp()
ENV = {**os.environ, 'LIVEPATCH_SOCKET': f'{TMP}/core.sock', 'LIVEPATCH_STATE': f'{TMP}/state'}
DESK, MUSIC, VOICE = (f'livepatch.output.{name}' for name in ('desk', 'music', 'voice'))
failures = 0


def check(what, good, got=''):
    global failures
    failures += not good
    print('ok  ' if good else 'FAIL', what, '' if good else got, flush=True)


def until(true, seconds):
    end = time.time() + seconds
    while time.time() < end:
        if true():
            return True
        time.sleep(0.05)
    return False


def pactl(*args):
    return subprocess.run(['pactl', *args], capture_output=True, text=True).stdout


def default():
    return pactl('get-default-sink').strip()


def goes_to(app):
    """The devices that the streams of this app play to."""
    names = {line.split('\t')[0]: line.split('\t')[1] for line in pactl('list', 'short', 'sinks').splitlines()}
    found = json.loads(pactl('-f', 'json', 'list', 'sink-inputs') or '[]')
    return [names.get(str(one['sink'])) for one in found if one['properties'].get('application.name') == app]


class Core:
    def __init__(self):
        self.process = subprocess.Popen([os.path.abspath(sys.argv[1])], env=ENV)
        assert until(self.connects, 5), 'no core'
        self.ask('hello', protocol=3)

    def connects(self):
        self.line = socket.socket(socket.AF_UNIX)
        return self.line.connect_ex(ENV['LIVEPATCH_SOCKET']) == 0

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

    def end(self, how=signal.SIGTERM):
        self.process.send_signal(how)
        self.process.wait()


TONE = b''.join(struct.pack('<hh', *[int(8000 * math.sin(i * math.tau / 96))] * 2) for i in range(4800))


class App:
    """Plays a tone while `loud`, and otherwise silence, as a browser with an open tab does."""

    def __init__(self, name, device=None, loud=False):
        self.name, self.loud = name, loud
        self.process = subprocess.Popen(['pacat', '--raw', '--rate=48000', '--latency-msec=100', f'--client-name={name}',
                                         *([f'--device={device}'] if device else [])], stdin=subprocess.PIPE)
        threading.Thread(target=self.feed, daemon=True).start()

    def feed(self):
        try:
            while self.loud is not None:
                self.process.stdin.write(TONE if self.loud else bytes(len(TONE)))
                self.process.stdin.flush()
        except (BrokenPipeError, ValueError):
            pass

    def end(self):
        self.loud = None
        self.process.kill()
        self.process.wait()


def app_in(id, name):
    return {'edit': 'addBlock', 'id': id, 'block': {'kind': 'app-in', 'name': name, 'config': {'channels': 2}}}


STAY = [[DESK], [MUSIC], [VOICE]]
places = lambda: [goes_to(app) for app in ('Loose', 'Player', 'Talker')]
core = Core()
core.ask('edit', edits=[app_in('d', 'Desk'), app_in('m', 'Music'), app_in('v', 'Voice')])
assert until(lambda: 'voice' in pactl('list', 'short', 'sinks'), 5)
pactl('set-default-sink', DESK)
until(lambda: default() == DESK, 2)
loose = App('Loose')
# As somebody does it in the desktop's list, which it remembers for the app.
music, voice = App('Player', MUSIC), App('Talker')
time.sleep(1)
of = lambda app: next(str(one['index']) for one in json.loads(pactl('-f', 'json', 'list', 'sink-inputs')) if one['properties'].get('application.name') == app)
# pactl's wish gets lost about once in 30 times, also beside a core from before all this.
until(lambda: pactl('move-sink-input', of('Talker'), VOICE) or goes_to('Talker') == [VOICE], 3)
check('at first', until(lambda: places() == STAY, 2), places())

targets = lambda: subprocess.run(['pw-metadata'], capture_output=True, text=True).stdout
pactl('set-sink-volume', MUSIC, '30%')
music.loud = True
began = time.time()
check('what plays gets the keys', until(lambda: default() == MUSIC, 5), default())
print(f'     {time.time() - began:.1f} s after it began, at 30%')
time.sleep(0.5)
check('no app moves along', places() == STAY, places())
pactl('set-sink-volume', '@DEFAULT_SINK@', '+5%')
check('and the keys turn that one', '35%' in pactl('get-sink-volume', MUSIC), pactl('get-sink-volume', MUSIC))

late = App('Late')
check('an app that comes later goes where it would have gone', until(lambda: goes_to('Late') == [DESK], 3), goes_to('Late'))
late.loud = True
time.sleep(1)
late.loud = False
check('a short sound takes nothing', not until(lambda: default() != MUSIC, 2), default())

voice.loud = True
check('the one that begins last has them', until(lambda: default() == VOICE, 5), default())
voice.loud = False
check('and still nobody moves', places() == STAY, places())
check('not back at once', not until(lambda: default() != VOICE, 6), default())
check('but after a while', until(lambda: default() == MUSIC, 8), default())

pactl('set-sink-mute', MUSIC, '1')
loose.loud = True
check('another one begins while it is muted', until(lambda: default() == DESK, 5), default())
check('which is the one that somebody had picked, so nothing is held any more', until(lambda: f"value:'{DESK}'" not in targets(), 2), targets())
loose.loud = False
pactl('set-sink-mute', MUSIC, '0')
check('and back', until(lambda: default() == MUSIC, 14), default())

pactl('set-default-sink', VOICE)
check('picked by hand, apps that follow the default go there', until(lambda: goes_to('Loose') == [VOICE] == goes_to('Late'), 3), (goes_to('Loose'), goes_to('Late'), targets()))
check('and it stays', not until(lambda: default() != VOICE, 4), default())
music.loud = False
time.sleep(1)
pactl('set-default-sink', DESK)
until(lambda: goes_to('Loose') == [DESK], 2)
voice.loud = True
check('until something begins', until(lambda: default() == VOICE, 35), default())

core.ask('setSettings', settings={'rate': None, 'quantum': None, 'leave': [], 'followSound': False})
check('switched off, it goes back', until(lambda: default() == DESK and goes_to('Loose') == [DESK], 3), default())
voice.loud = False
time.sleep(0.5)
core.ask('setSettings', settings={'rate': None, 'quantum': None, 'leave': [], 'followSound': True})
voice.loud = True
check('and on again', until(lambda: default() == VOICE, 35), default())
time.sleep(1.5)

core.end(signal.SIGKILL)
subprocess.run([os.path.abspath(sys.argv[1]), '--put-back'], env=ENV)
chosen = lambda: subprocess.run(['pw-metadata', '0', 'default.configured.audio.sink'], capture_output=True, text=True).stdout
check('after a crash it is given back', DESK in chosen(), chosen())
music.loud = True
core = Core()
check('the next start', until(lambda: default() == DESK, 2), default())
check('apps that went on meanwhile are where they were', until(lambda: places() == STAY, 2), places())
for app in (loose, music, voice, late):
    app.end()
for name, where in (('Loose', DESK), ('Talker', VOICE), ('Late', DESK)):
    app = App(name)
    check(f'{name} is remembered as it was', until(lambda: goes_to(name) == [where], 3) and not until(lambda: goes_to(name) != [where], 0.5), goes_to(name))
    app.end()
core.end()
print('failed', failures, flush=True)
sys.exit(failures > 0)
