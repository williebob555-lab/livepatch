#!/usr/bin/env python3
"""Keyboard shortcuts for scenes, against KDE's own service. It needs a display and
a session bus of its own, and not those of somebody's desktop:

    LIVEPATCH_TEST=1 xvfb-run -a dbus-run-session -- crates/lp-core/tests/shortcuts.py target/release/livepatch-core

Needs kglobalaccel5 (Plasma 5, for X11), xdotool and gdbus. For the one of Plasma 6 set
KGLOBALACCEL to its path. On Wayland KWin is the service: a script there with
`exec kwin_wayland --x11-display $DISPLAY --no-lockscreen` (KWin 6.6.4 passed). It needs
6 seconds to start, and the pointer over its window. xdotool adds Alt to F-keys there,
so send those by number, such as 75 for F9. F13 is not on the keyboard that xvfb has:
xdotool adds it for each press, and KDE then misses one now and then.
"""
import json, os, re, shutil, socket, struct, subprocess, sys, tempfile, time

if os.environ.get('LIVEPATCH_TEST') != '1':
    sys.exit(__doc__)
BIN = os.path.abspath(sys.argv[1])
TMP = tempfile.mkdtemp()
os.environ.update(HOME=TMP, XDG_CONFIG_HOME=f'{TMP}/config', XDG_RUNTIME_DIR=TMP, LIVEPATCH_SIMULATE='1',
                  LIVEPATCH_SHORTCUTS='1', LIVEPATCH_SOCKET=f'{TMP}/core.sock', LIVEPATCH_STATE=f'{TMP}/state')
failures = 0


def check(what, good, got=''):
    global failures
    failures += not good
    print('ok  ' if good else 'FAIL', what, '' if good else got)


def kde(method, *args):
    done = subprocess.run(['gdbus', 'call', '--session', '-d', 'org.kde.kglobalaccel', '-o', '/kglobalaccel',
                           '-m', f'org.kde.KGlobalAccel.{method}', *args], capture_output=True, text=True)
    return done.stdout + done.stderr


def kde_start():
    process = subprocess.Popen([os.environ.get('KGLOBALACCEL', 'kglobalaccel5')], stderr=subprocess.DEVNULL)
    time.sleep(1.5)
    return process


def press(keys):
    subprocess.run(['xdotool', 'key', keys])
    time.sleep(0.5)


class Core:
    def __init__(self):
        self.process = subprocess.Popen([BIN])
        self.socket = socket.socket(socket.AF_UNIX)
        while self.socket.connect_ex(f'{TMP}/core.sock'):
            time.sleep(0.05)
        self.events = []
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
            if frame[0] == 0:
                message = json.loads(frame[1:])
                if 'event' not in message:
                    return message
                self.events.append(message)

    def look(self):
        time.sleep(0.4)
        fresh = socket.socket(socket.AF_UNIX)
        fresh.connect(f'{TMP}/core.sock')
        mine, self.socket = self.socket, fresh
        welcome = self.ask('hello', protocol=3)['ok']
        self.socket = mine
        fresh.close()
        return welcome

    def keys(self):
        return {s['action']: s['keys'] for s in self.look()['shortcuts']}

    def level(self, block='m'):
        return self.look()['patch']['blocks'][block].get('params', {}).get('strip.a/mix.x/level', 0)

    def edit(self, *edits):
        reply = self.ask('edit', edits=list(edits))
        assert 'ok' in reply, reply

    def end(self):
        self.process.terminate()
        self.process.wait()


def scene(at, name, level):
    return {'id': f'scene{at}', 'name': name, 'params': {'strip.a/mix.x/level': level}}


def scenes(*list, block='m'):
    return {'edit': 'setConfig', 'id': block, 'key': 'scenes', 'value': list}


def mixer(id):
    return {'edit': 'addBlock', 'id': id, 'block': {'kind': 'mixer', 'name': id, 'strips': [{'id': 'a', 'name': ''}],
                                                    'mixes': [{'id': 'x', 'name': 'Main', 'channels': 2}]}}


core = Core()
core.edit(mixer('m'), scenes(scene(1, 'Gaming', -10), scene(2, 'Night', -30)))
check('without KDE there are no keys', core.keys() == {}, core.keys())
server = kde_start()
wanted = {'scene-1': 'Meta+Ctrl+1', 'scene-2': 'Meta+Ctrl+2', 'next': 'Meta+Ctrl+PgDown', 'previous': 'Meta+Ctrl+PgUp'}
check('KDE comes later: every scene has a key', core.keys() == wanted, core.keys())
press('super+ctrl+2')
check('a press recalls its scene', core.level() == -30, core.level())
press('super+ctrl+Next')
check('next', core.level() == -10, core.level())
press('super+ctrl+Prior')
check('previous', core.level() == -30, core.level())

core.ask('setShortcut', action='scene-1', keys='F9')
check('another key', core.keys()['scene-1'] == 'F9', core.keys())
press('F9')
check('it works', core.level() == -10, core.level())
press('super+ctrl+2')
press('super+ctrl+1')
check('the old one no longer does', core.level() == -30, core.level())
core.ask('setShortcut', action='scene-1', keys='Meta+Ctrl+2')
check('one that is taken changes nothing', core.keys()['scene-1'] == 'F9', core.keys())
core.ask('setShortcut', action='scene-1', keys='Hyper+Nonsense')
check('nor does nonsense', core.keys()['scene-1'] == 'F9', core.keys())
core.ask('setShortcut', action='next', keys='')
check('none', core.keys()['next'] == '', core.keys())

kde('setForeignShortcutKeys', "['livepatch','scene-2','LivePatch','Scene 2']", f'[([{0x14000000 + ord("7")},0,0,0],)]')
check('changed in the settings of KDE', core.keys()['scene-2'] == 'Meta+Ctrl+7', core.keys())
check('KDE shows the names', 'Scene 1: Gaming' in kde('allActionsForComponent', "['livepatch','','LivePatch','']"),
      kde('allActionsForComponent', "['livepatch','','LivePatch','']"))

core.edit(scenes(scene(1, 'Gaming', -10), None, scene(3, 'Music', -5)))
check('a scene goes and one comes', set(core.keys()) == {'scene-1', 'scene-3', 'next', 'previous'}, core.keys())
press('super+ctrl+3')
check('the new one works', core.level() == -5, core.level())
core.edit(mixer('a'), scenes(scene(1, 'Other', -20), block='a'), {'edit': 'setConfig', 'id': 'm', 'key': 'keys', 'value': True})
press('F9')
check('with two mixers, the chosen one', (core.level(), core.level('a')) == (-10, 0), (core.level(), core.level('a')))
core.edit({'edit': 'removeBlock', 'id': 'a'}, scenes(scene(1, 'Gaming', -10), scene(2, 'Night', -30)))
time.sleep(1.2)

server.terminate()
server.wait()
check('KDE is gone', core.keys() == {}, core.keys())
server = kde_start()
press('F9')
kept = {'scene-1': 'F9', 'scene-2': 'Meta+Ctrl+7', 'next': '', 'previous': 'Meta+Ctrl+PgUp'}
check('it is back with the chosen keys', core.keys() == kept, core.keys())
press('super+ctrl+7')
check('and they work', core.level() == -30, core.level())
core.end()
active = subprocess.run(['gdbus', 'call', '--session', '-d', 'org.kde.kglobalaccel', '-o', '/component/livepatch',
                         '-m', 'org.kde.kglobalaccel.Component.isActive'], capture_output=True, text=True).stdout
check('other apps get the keys while the core is off', 'false' in active, active)
core = Core()
check('and it has them again afterwards', core.keys() == kept, core.keys())
press('F9')
check('and they work again', core.level() == -10, core.level())
core.end()
server.terminate()
shutil.rmtree(TMP, ignore_errors=True)
print('failed', failures)
sys.exit(failures > 0)
