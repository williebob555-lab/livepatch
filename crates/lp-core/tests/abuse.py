#!/usr/bin/env python3
"""Does to the core what no interface should: nonsense, floods, windows that stop
reading, damaged files, a full disk, huge patches, a killed core. Afterwards it has
to work as before. Wants a PipeWire of its own, as system.py does:

    XDG_RUNTIME_DIR=/tmp/test LIVEPATCH_TEST=1 crates/lp-core/tests/abuse.py target/release/livepatch-core
"""
import json, os, random, signal, socket, struct, subprocess, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import system
from system import Core, block, cable, check, sh, until, ENV

STATE = ENV['LIVEPATCH_STATE']


def raw():
    s = socket.socket(socket.AF_UNIX)
    s.connect(ENV['LIVEPATCH_SOCKET'])
    return s


def frame(content, kind=0):
    return struct.pack('<IB', len(content) + 1, kind) + content


def refused(core, command, **more):
    reply = core.ask(command, **more)
    return 'error' in reply and 'ok' not in reply


def memory(core):
    status = open(f'/proc/{core.process.pid}/status').read()
    return int(status.split('VmRSS:')[1].split()[0]) / 1024


def threads(core):
    return len(os.listdir(f'/proc/{core.process.pid}/task'))


def processor(core, seconds=1.0):
    def used():
        fields = open(f'/proc/{core.process.pid}/stat').read().rsplit(')', 1)[1].split()
        return (int(fields[11]) + int(fields[12])) / os.sysconf('SC_CLK_TCK')
    before = used()
    time.sleep(seconds)
    return (used() - before) / seconds


def end(core):
    core.process.send_signal(signal.SIGTERM)
    return core.process.wait(5)


def nonsense(core):
    for bytes in [b'', b'\0\0\0\0', b'\xff' * 9, frame(b'{'), frame(b'[]'), frame(b'\xff\xfe'), frame(b'{"id":1}'),
                  frame(b'[' * 100_000), frame(b'{}', 7), frame(b'x' * 100)[:50], os.urandom(5000)]:
        s = raw()
        s.sendall(bytes)
        s.close()
    s = raw()
    s.sendall(frame(json.dumps({'id': 5, 'command': 'quit'}).encode()))
    time.sleep(0.2)
    check('a window that did not say hello can not end it', core.process.poll(), None)
    check('nor can one with another protocol', refused(core, 'hello', protocol=999), True)
    bad = [
        {'edit': 'removeBlock', 'id': 'nobody'}, block('', 'app-in', 'x'), block('a/b', 'app-in', 'x'),
        block('a', 'app-in', '  '), block('a', 'app-in', 'x' * 10_000), block('a', 'app-in', 'two\nlines'),
        block('a', 'nothing', 'x'), cable('c', 'a', 'a'), {'edit': 'setParam', 'id': 'a', 'param': '', 'value': 1e308},
    ]
    check('edits that make no sense', all(refused(core, 'edit', edits=[e]) for e in bad), True)
    check('settings that are impossible',
          [refused(core, 'setSettings', settings=s) for s in [{'rate': 0}, {'quantum': 1}, {'rate': 4_000_000_000}]], [True] * 3)
    check('nothing is left of all that', Core(start=False).welcome['patch']['blocks'], {})


def odd_names(core):
    names = ['Müzik 🎧', '"; } ] {', '%s%n$HOME', "x' = true", '日本語' * 33, 'livepatch.output.', '../../x', 'Same', 'same', 'Same 2']
    core.edit(*[block(f'n{i}', 'app-in' if i % 2 else 'app-out', name) for i, name in enumerate(names)],
              *[block(f'm{i}', 'app-in', 'Same') for i in range(3)])
    count = lambda: sum(n['info']['props'].get('node.name', '').startswith('livepatch.')
                        for n in json.loads(sh('pw-dump')) if n['type'].endswith('Node') and n['info'])
    check('devices with odd names', until(lambda: count() == 13), True)
    shown = {n['info']['props'].get('node.description') for n in json.loads(sh('pw-dump')) if n['type'].endswith('Node') and n['info']}
    check('they are shown as written', [n for n in names if n not in shown and n != 'same'], [])
    core.edit(*[{'edit': 'removeBlock', 'id': f'n{i}'} for i in range(10)], *[{'edit': 'removeBlock', 'id': f'm{i}'} for i in range(3)])
    check('and go again', until(lambda: count() == 0), True)


def odd_config(core):
    for i, (key, value) in enumerate([('channels', 'lots'), ('channels', []), ('channels', [0, -1, 1e30, 'x', None]), ('channels', list(range(1, 5000))),
                                      ('channels', [99999999]), ('device', 7), ('device', 'x' * 100_000), ('channels', [1] * 64)]):
        core.edit(block(f'h{i}', 'hardware-out', 'Odd', **{key: value}))
    core.edit(block('app', 'app-in', 'App', channels=10**15), *[cable(f'c{i}', 'app', f'h{i}') for i in range(8)])
    time.sleep(0.5)
    check('odd configurations', core.process.poll(), None)
    core.edit(*[{'edit': 'removeBlock', 'id': f'h{i}'} for i in range(8)], {'edit': 'removeBlock', 'id': 'app'})


def windows(core):
    had = threads(core), memory(core)
    deaf = [raw() for _ in range(100)]
    for s in deaf:
        s.sendall(frame(json.dumps({'id': 1, 'command': 'hello', 'protocol': 3}).encode()))
    core.edit(block('k', 'eq', 'EQ'))
    start = time.time()
    for i in range(3000):
        core.edit({'edit': 'setParam', 'id': 'k', 'param': 'low', 'value': i % 15})
    took = time.time() - start
    check('a hundred windows that do not read: 3000 turns of a knob', took, lambda t: t < 20)
    print(f'     {took:.1f} s, {memory(core):.0f} MB, {threads(core)} threads')
    for s in deaf:
        s.close()
    check('their threads end', until(lambda: threads(core) <= had[0] + 1), True)
    for _ in range(500):
        raw().close()
    check('five hundred short visits', until(lambda: threads(core) <= had[0] + 1), True)
    check('it does not grow', memory(core) - had[1], lambda mb: mb < 60)
    core.edit({'edit': 'removeBlock', 'id': 'k'})
    check('it rests when nobody asks', processor(core), lambda p: p < 0.02)


def huge(core):
    strips = [{'id': f's{i}'} for i in range(64)]
    mixes = [{'id': f'm{i}'} for i in range(12)]
    modules = [{'id': k, 'kind': k} for k in ['noise-gate', 'eq', 'compressor']]
    params = {f'strip.s{i}/mod.{m}': v for i in range(64) for m, v in [('eq/low', 3.0), ('compressor/threshold', -30.0), ('noise-gate/threshold', -50.0)]}
    start = time.time()
    core.edit({'edit': 'addBlock', 'id': 'big', 'block': {'kind': 'mixer', 'name': 'Big', 'strips': strips, 'mixes': mixes, 'modules': modules, 'params': params}},
              block('mic', 'hardware-in', 'Mic', device='test_828_in'), block('spk', 'hardware-out', 'Spk', device='test_828_out'),
              *[cable(f'i{i}', 'mic', 'big', to=f'strip.s{i}/in') for i in range(64)],
              *[cable(f'o{i}', 'big', 'spk', out=f'mix.m{i}/out') for i in range(12)])
    print(f'     64 channels with three working modules and 12 mixes: {time.time() - start:.2f} s to make')
    time.sleep(1.5)
    status = Core.status()
    core.ask('levels')
    print(f'     load {100 * core.ask("levels")[0]:.1f} %, processor {100 * processor(core):.1f} %, too slow {status["overloads"]} times')
    check('it runs', status['running'], True)
    start = time.time()
    core.edit({'edit': 'removeBlock', 'id': 'big'})
    core.edit({'edit': 'removeBlock', 'id': 'mic'}, {'edit': 'removeBlock', 'id': 'spk'})
    check('and is gone at once', time.time() - start, lambda t: t < 1)


def random_edits(core):
    dice = random.Random(7)
    word = lambda: dice.choice(['a', 'b', 'c', 'strip.a/in', 'mix.a/out', 'strip.a/mod.a/low', 'out', 'in', 'mixer', 'eq', 'app-in', 'hardware-out', 'low', '', 'strip.', 'mix.a/mix.a/level'])
    number = lambda: dice.choice([0, 1, -1, 0.5, 1e9, 5])
    names = ['a', 'b', 'c']
    did = 0
    for _ in range(4000):
        id = dice.choice(names)
        edit = dice.choice([
            lambda: {'edit': 'addBlock', 'id': id, 'block': {'kind': dice.choice(['mixer', 'eq', 'compressor', 'app-in', 'app-out', 'hardware-out', 'hardware-in']), 'name': word()}},
            lambda: {'edit': 'removeBlock', 'id': id},
            lambda: {'edit': 'addCable', 'id': dice.choice(names), 'cable': {'from': {'block': dice.choice(names), 'port': word()}, 'to': dice.choice([{'block': id, 'port': word()}, {'block': id, 'param': word()}]), 'amount': dice.choice([None, number()])}},
            lambda: {'edit': 'removeCable', 'id': id},
            lambda: {'edit': 'addStrip', 'id': id, 'strip': {'id': dice.choice(names)}, 'index': dice.choice([0, 1, 99])},
            lambda: {'edit': 'removeStrip', 'id': id, 'strip': dice.choice(names)},
            lambda: {'edit': 'moveStrip', 'id': id, 'strip': dice.choice(names), 'index': dice.choice([0, 1, 99])},
            lambda: {'edit': 'addMix', 'id': id, 'mix': {'id': dice.choice(names)}, 'index': 0},
            lambda: {'edit': 'removeMix', 'id': id, 'mix': dice.choice(names)},
            lambda: {'edit': 'addModule', 'id': id, 'module': {'id': dice.choice(names), 'kind': dice.choice(['eq', 'compressor', 'noise-gate', 'mixer'])}, 'index': 0},
            lambda: {'edit': 'removeModule', 'id': id, 'module': dice.choice(names)},
            lambda: {'edit': 'setParam', 'id': id, 'param': word(), 'value': dice.choice([None, number()])},
            lambda: {'edit': 'setConfig', 'id': id, 'key': 'channels', 'value': dice.choice([None, 1, [1, 2], [3], 8])},
        ])
        edits = [edit()]
        before = Core(start=False).welcome['patch'] if did % 40 == 0 else None
        reply = core.ask('edit', edits=edits)
        if 'ok' in reply:
            did += 1
            if before is not None:
                core.edit(*reply['ok']['undo'])
                check('taken back it is as before', Core(start=False).welcome['patch'], before) if Core(start=False).welcome['patch'] != before else None
                core.edit(*edits)
    check('random edits', did, lambda n: n > 300)
    print(f'     {did} of 4000 made sense')
    empty = {'format': 'livepatch', 'version': 1, 'blocks': {}, 'cables': {}}
    check('an empty patch', 'ok' in core.ask('load', patch=empty), True)


def files():
    patch, settings = f'{STATE}/patch.json', f'{STATE}/settings.json'
    good = json.load(open(patch))
    good['blocks'] = {'eq': {'kind': 'eq', 'name': 'EQ', 'params': {'low': 99, 'what': 1}}, 'x': {'kind': 'tape', 'name': 'Tape'}}
    good['cables'] = {}
    for text, wanted in [('', {}), ('{"format"', {}), ('\0' * 4096, {}), ('{"format":"other","version":1}', {}),
                         (json.dumps({**good, 'version': 99}), {}), (json.dumps(good), {'eq'})]:
        open(patch, 'w').write(text)
        core = Core()
        check(f'a patch file with {text[:20]!r}', set(core.welcome['patch']['blocks']), lambda got: got == set(wanted))
        end(core)
    check('all of them are kept', len([f for f in os.listdir(STATE) if f.endswith(('unreadable', 'before'))]), 6)
    open(settings, 'w').write('{"rate": 1, "quantum": 1}')
    core = Core()
    check('settings that would stop all sound', core.welcome['settings'], {'rate': None, 'quantum': None, 'leave': []})
    core.edit(block('keep', 'eq', 'Keep'))
    # Saving is not possible while there is a folder in the way.
    os.mkdir(f'{STATE}/patch.new')
    core.edit(block('keep2', 'eq', 'Keep'))
    check('it says when it can not save', until(lambda: 'unsaved' in Core.status(), 4), True)
    os.rmdir(f'{STATE}/patch.new')
    core.edit({'edit': 'renameBlock', 'id': 'keep', 'name': 'Kept'})
    check('and when it can again', until(lambda: 'unsaved' not in Core.status(), 4), True)
    core.process.kill()
    core.process.wait()
    core = Core()
    check('a killed core comes back with everything', core.welcome['patch']['blocks']['keep']['name'], 'Kept')
    second = subprocess.run([system.BIN], env=ENV, capture_output=True, text=True, timeout=5)
    check('a second core does not start', second.returncode, lambda code: code != 0)
    check('and the first goes on', 'ok' in core.ask('edit', edits=[{'edit': 'removeBlock', 'id': 'keep'}]), True)
    end(core)


def main():
    system.device('test_828_out', 'Audio/Sink', 24)
    system.device('test_828_in', 'Audio/Source/Virtual', 22)
    core = Core()
    core.ask('setSettings', settings={'rate': 96000, 'quantum': 256})
    for step in [nonsense, odd_names, odd_config, windows, huge, random_edits]:
        step(core)
        check(f'alive after {step.__name__}', core.process.poll(), None)
    check('it ends when told', end(core), 0)
    files()
    for name in ('test_828_out', 'test_828_in'):
        system.destroy(name)
    print('ALL OK' if system.failures == 0 else f'{system.failures} FAILED')
    sys.exit(system.failures > 0)


if __name__ == '__main__':
    main()
