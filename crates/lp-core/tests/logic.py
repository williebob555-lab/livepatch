#!/usr/bin/env python3
"""The Calculator against a real PipeWire. It makes no sound, so it has to run while a
window shows it, and may not keep the computer busy when none does:

    XDG_RUNTIME_DIR=/tmp/test LIVEPATCH_TEST=1 crates/lp-core/tests/logic.py target/debug/livepatch-core
"""
from system import *

PRESET = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../packages/bench/presets/calculator.json')


def state():
    """What PipeWire says of our node, without a window that asks the core."""
    nodes = [i['info'] for i in json.loads(sh('pw-dump')) if i['type'].endswith('Node')]
    return [n['state'] for n in nodes if n['props'].get('node.name') == 'LivePatch']


def main():
    device('test_828_out', 'Audio/Sink', 2)
    core = Core()
    try:
        core.ask('setSettings', settings={'rate': RATE, 'quantum': 256})
        check('with nothing to do it sleeps', until(lambda: not core.status()['running']), True)
        with open(PRESET) as file:
            preset = json.load(file)
        core.edit(*[{'edit': 'addBlock', 'id': id, 'block': b} for id, b in preset['blocks'].items()],
                  *[{'edit': 'addCable', 'id': id, 'cable': c} for id, c in preset['cables'].items()])
        check('a calculator in a window runs without any sound', until(lambda: core.status()['running']), True)
        layout = Core(start=False).welcome['layout']
        # First the load, and then the levels of cables and meters.
        before = 1 + sum(q['channels'] for q in layout['cables'] + layout['meters'])
        readings = {r['block']: before + i for i, r in enumerate(layout['readings'])}

        def shows(*wanted):
            def now():
                levels = core.ask('levels')
                return [levels[readings[id]] for id in ('showTens', 'showOnes')]
            return until(lambda: now() == list(wanted)) or now()

        for key in (7, 10, 5, 12):
            for velocity in (100, 0):
                core.ask('play', block='keys', key=key, velocity=velocity)
        check('7 + 5 = 12, typed as fast as it goes', shows(1, 2), True)
        core.socket.close()
        check('it sleeps when the window closes', until(lambda: state() and 'running' not in state(), 5), True)
        core.socket = Core(start=False).socket
        check('and wakes when one opens', until(lambda: 'running' in state()), True)
        check('with the sum still there', shows(1, 2), True)
        core.ask('quit')
        check('it ends when told to', core.process.wait(3), 0)
    finally:
        core.process.kill()
        destroy('test_828_out')
    import system
    print('failures', system.failures)
    return system.failures


if __name__ == '__main__':
    sys.exit(main() > 0)
