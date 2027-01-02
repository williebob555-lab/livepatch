#!/usr/bin/env python3
"""The tray icon against KDE's own list of icons. It needs a session bus of its own,
and not that of somebody's desktop:

    LIVEPATCH_TEST=1 xvfb-run -a dbus-run-session -- crates/lp-core/tests/tray.py target/release/livepatch-core

Needs kded6 with plasma-workspace, and gdbus.
"""
import json, os, re, shutil, socket, struct, subprocess, sys, tempfile, time

if os.environ.get('LIVEPATCH_TEST') != '1':
    sys.exit(__doc__)
TMP = tempfile.mkdtemp()
os.environ.update(HOME=TMP, XDG_RUNTIME_DIR=TMP, PATH=f'{TMP}/bin:{os.environ["PATH"]}', LIVEPATCH_SIMULATE='1', LIVEPATCH_TRAY='1',
                  LIVEPATCH_SOCKET=f'{TMP}/core.sock', LIVEPATCH_STATE=f'{TMP}/state', XDG_CURRENT_DESKTOP='KDE')
os.mkdir(f'{TMP}/bin')
with open(f'{TMP}/bin/systemd-run', 'w') as file:
    file.write(f'#!/bin/sh\necho "$@" > {TMP}/opened\n')
os.chmod(f'{TMP}/bin/systemd-run', 0o755)
failures = 0


def check(what, good, got=''):
    global failures
    failures += not good
    print('ok  ' if good else 'FAIL', what, '' if good else got)


def call(to, path, method, *args):
    done = subprocess.run(['gdbus', 'call', '--session', '-d', to, '-o', path, '-m', method, '--', *args], capture_output=True, text=True)
    return done.stdout + done.stderr


def until(what, seconds=5):
    end = time.time() + seconds
    while not what() and time.time() < end:
        time.sleep(0.1)
    return what()


WATCHER = 'org.kde.StatusNotifierWatcher'


def icon():
    all = call(WATCHER, '/StatusNotifierWatcher', 'org.freedesktop.DBus.Properties.Get', WATCHER, 'RegisteredStatusNotifierItems')
    found = re.findall(r"'(:[\d.]+)/StatusNotifierItem'", all)
    return found[0] if len(found) == 1 else None


def desktop():
    process = subprocess.Popen(['kded6'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    until(lambda: 'true' in call('org.kde.kded6', '/kded', 'org.kde.kded6.loadModule', 'statusnotifierwatcher'))
    return process


def menu():
    """Number, name and whether it is on, of each line."""
    layout = call(icon(), '/MenuBar', 'com.canonical.dbusmenu.GetLayout', '0', '-1', '[]')
    lines = re.findall(r"<\((\d+), (\{.*?\}), @av \[\]\)>", layout)
    name = lambda look: (re.search(r"'label': <'(.*?)'>", look) or [0, '-'])[1]
    return [(int(id), name(look), "'toggle-state': <1>" in look) for id, look in lines]


def shown():
    return [name + (' *' if on else '') for _, name, on in menu()]


def click(name):
    id = next(id for id, label, _ in menu() if label == name)
    call(icon(), '/MenuBar', 'com.canonical.dbusmenu.Event', str(id), 'clicked', '<0>', '0')
    time.sleep(0.4)


def tip():
    return call(icon(), '/StatusNotifierItem', 'org.freedesktop.DBus.Properties.Get', 'org.kde.StatusNotifierItem', 'ToolTip')


line = socket.socket(socket.AF_UNIX)


def ask(command, **more):
    def read(count):
        data = b''
        while len(data) < count:
            data += line.recv(count - len(data)) or sys.exit('the core hung up')
        return data
    content = json.dumps({'id': 1, 'command': command, **more}).encode()
    line.sendall(struct.pack('<IB', len(content) + 1, 0) + content)
    while True:
        frame = read(struct.unpack('<I', read(4))[0])
        message = json.loads(frame[1:]) if frame[0] == 0 else {'event': ''}
        if 'event' not in message:
            assert 'ok' in message, message
            time.sleep(0.3)
            return message['ok']


def scene(at, name, level):
    return {'id': f'scene{at}', 'name': name, 'params': {'strip.a/mix.x/level': level}}


def mixer(id, name, *scenes):
    block = {'kind': 'mixer', 'name': name, 'strips': [{'id': 'a', 'name': ''}], 'mixes': [{'id': 'x', 'name': 'Main', 'channels': 2}]}
    return {'edit': 'addBlock', 'id': id, 'block': {**block, 'config': {'scenes': scenes}}}


def level(value, block='m'):
    ask('edit', edits=[{'edit': 'setParam', 'id': block, 'param': 'strip.a/mix.x/level', 'value': value}])


core = subprocess.Popen([os.path.abspath(sys.argv[1])])
until(lambda: line.connect_ex(f'{TMP}/core.sock') == 0)
ask('hello', protocol=3)
kde = desktop()
time.sleep(0.5)
check('no icon without scenes', icon() is None, icon())
ask('edit', edits=[mixer('m', 'Mixer', scene(1, 'Gaming', -10), None, scene(3, 'Late_night', -30))])
check('it comes with the first one', until(icon))
check('the menu, and none is on', shown() == ['Gaming', 'Late__night', '-', 'Open Mixer in a window', 'Open LivePatch'], shown())
click('Late__night')
check('a click recalls it and marks it', shown()[:2] == ['Gaming', 'Late__night *'], shown())
check('the tip says which one is on', 'Late_night' in tip(), tip())
level(-20)
check('a moved fader: none is on', shown()[:2] == ['Gaming', 'Late__night'], shown())
level(-10)
check('back by hand', shown()[:2] == ['Gaming *', 'Late__night'], shown())
ask('edit', edits=[mixer('n', 'A < B', scene(1, 'Quiet', -50))])
check('two mixers', shown() == ['Mixer', 'Gaming *', 'Late__night', 'A &lt; B'.replace('&lt;', '<'), 'Quiet', '-', 'Open Mixer in a window', 'Open A < B in a window', 'Open LivePatch'], shown())
click('Quiet')
check('each for its own', shown()[1] == 'Gaming *' and shown()[4] == 'Quiet *', shown())
check('nothing in the tip counts as HTML', 'Mixer: Gaming<br>A &lt; B: Quiet' in tip(), tip())
click('Open LivePatch')
opened = open(f'{TMP}/opened').read().split() if os.path.exists(f'{TMP}/opened') else []
check('it opens the window, apart from the core', opened[:1] == ['--user'] and opened[-1:] == ['livepatch-window'], opened)
click('Open A < B in a window')
opened = open(f'{TMP}/opened').read().split()
check('and a mixer alone', opened[-2:] == ['livepatch-window', '--mixer=n'], opened)
ask('edit', edits=[{'edit': 'removeBlock', 'id': 'm'}, {'edit': 'removeBlock', 'id': 'n'}])
check('it goes with the last scene', until(lambda: not icon()), icon())
ask('edit', edits=[mixer('m', 'Mixer', scene(1, 'Gaming', -10))])
check('and comes back', until(icon))
kde.terminate()
kde.wait()
kde = desktop()
check('also when the desktop starts again', until(icon))
core.terminate()
check('the core ends quickly', core.wait(3) == 0)
check('and the icon goes', until(lambda: not icon()), icon())
kde.terminate()
shutil.rmtree(TMP, ignore_errors=True)
print('failed', failures)
sys.exit(failures > 0)
