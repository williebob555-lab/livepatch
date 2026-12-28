#!/usr/bin/env python3
"""While the core runs, the sound cards are its alone, and whatever ends it gives
them back. That needs real cards for the kernel, so this wants a machine of its
own, such as a virtual one, with two cards of `snd-aloop` (what plays into device
0 comes out of device 1), a session bus, PipeWire, WirePlumber and pipewire-pulse:

    LIVEPATCH_TEST=1 takeover.py livepatch-core
"""
import array, math, os, random, signal, subprocess, sys, time
import system
from system import Core, block, cable, check, sh, until

random.seed(int(sys.argv[2]) if len(sys.argv) > 2 else 1)


def visible():
    """What apps and the desktop see."""
    names = [line.split('\t')[1] for kind in ('sinks', 'sources', 'cards')
             for line in sh('pactl', 'list', 'short', kind).splitlines()]
    return sorted(name for name in names if not name.endswith('.monitor'))


def plays_into():
    sinks = {line.split('\t')[0]: line.split('\t')[1] for line in sh('pactl', 'list', 'short', 'sinks').splitlines()}
    return [sinks.get(line.split('\t')[1], '?') for line in sh('pactl', 'list', 'short', 'sink-inputs').splitlines()]


OURS = ['livepatch.microphone.mic', 'livepatch.output.music']


def patch(core):
    core.ask('load', patch={'format': 'livepatch', 'version': 2, 'blocks': {}, 'cables': {}})
    core.edit(block('music', 'app-in', 'Music', channels=2), block('mic', 'app-out', 'Mic', channels=2),
              block('out', 'hardware-out', 'Out', device='', channels=[5, 6]),
              block('in', 'hardware-in', 'In', device='hardware.input.platform-snd_aloop.0.1', channels=[5, 6]),
              cable('a', 'music', 'out'), cable('b', 'in', 'mic'))


def flows(core):
    """What plays comes through the card, the right channels."""
    core.ask('levels')
    time.sleep(1)
    peaks = core.ask('levels')
    return [round(peak, 2) for peak in peaks[1:5]] if len(peaks) >= 5 else peaks


def end(core, how):
    core.process.send_signal(how)
    core.process.wait()
    if how == signal.SIGKILL:
        # As the systemd unit says.
        subprocess.run([system.BIN, '--put-back'])


def plug(how):
    with open(f'/sys/bus/platform/drivers/snd_aloop/{how}', 'w') as file:
        file.write('snd_aloop.0')


def main():
    until(lambda: len(visible()) >= 6, 20)
    before = visible()
    print(before)
    # As if somebody had picked it.
    sh('pactl', 'set-default-sink', 'alsa_output.platform-snd_aloop.0.analog-stereo')
    second = array.array('f', [0.5 * math.sin(i * math.pi / 50) for i in range(48000) for _ in 'LR'])
    with open(f'{system.TMP}/tone', 'wb') as file:
        file.write(second.tobytes() * 600)
    player = subprocess.Popen(['pacat', '-p', '--raw', '--format=float32le', '--rate=48000', '--channels=2',
                               '--client-name=player', f'{system.TMP}/tone'])
    until(lambda: plays_into(), 10)
    home = plays_into()
    print('plays into', home)

    # As a loudspeaker in the network is to PipeWire: no sound card.
    speaker = subprocess.Popen(['pw-cli', '-m', 'create-node', 'adapter', '{ factory.name=support.null-audio-sink '
                                'node.name=raop_sink.speaker node.description=Speaker media.class=Audio/Sink '
                                'node.network=true audio.position=[FL FR] priority.session=100 }'],
                               stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    check('there is a network speaker', until(lambda: 'raop_sink.speaker' in visible(), 5), True)
    before = visible()

    core = Core()
    patch(core)
    check('only LivePatch\'s devices are left', until(lambda: visible() == OURS, 10) or visible(), True)
    check('what plays has moved over', until(lambda: plays_into() == [OURS[1]], 5) or plays_into(), True)
    devices = Core(start=False).welcome['devices']
    print([(d['id'], d['name'], len(d['channels']), d['isDefault']) for d in devices])
    check('the core has both cards with all channels', until(lambda: len(Core(start=False).welcome['devices']) == 9, 10), True)
    check('the network speaker is one of them', 'raop_sink.speaker' in [d['id'] for d in Core(start=False).welcome['devices']], True)
    check('there is nothing to complain about', Core.status()['problems'], [])
    check('sound goes out through the card and comes in again', until(lambda: min(flows(core)) > 0.4, 15) or flows(core), True)
    print(Core.status(), flows(core))
    refused = subprocess.run(['aplay', '-q', '-D', 'hw:0,0', '-f', 'S16_LE', '-c', '2', '-r', '48000', '-d', '1', '/dev/zero'], capture_output=True, text=True)
    check('an app cannot open the card past LivePatch', refused.returncode != 0 or refused.stderr, True)
    through = subprocess.Popen(['aplay', '-q', '-D', 'default', '-f', 'S16_LE', '-c', '2', '-r', '48000', '/dev/zero'], stderr=subprocess.DEVNULL)
    check('an app that uses ALSA\'s default arrives in LivePatch', until(lambda: plays_into() == [OURS[1]] * 2 or 'alsa_playback' in sh('pw-link', '-l'), 5), True)
    through.kill(), through.wait()

    cards = Core(start=False).welcome['cards']
    print(cards)
    check('it says which cards it has', [c['taken'] and 48000 in c['rates'] for c in cards], [True, True])
    settings = {'rate': None, 'quantum': None}
    core.ask('setSettings', settings={**settings, 'leave': [cards[0]['id']]})
    of_card = [d for d in before if cards[0]['id'] in d]
    check('a card that is left alone is back for others', until(lambda: set(visible()) == {*of_card, *OURS}, 10) or visible(), True)
    taken = lambda: [c['taken'] for c in Core(start=False).welcome['cards']]
    check('and it says so', until(lambda: taken() == [False, True], 5) or taken(), True)
    core.ask('setSettings', settings={**settings, 'leave': []})
    check('it can be taken again', until(lambda: visible() == OURS and taken() == [True, True], 10) or (visible(), taken()), True)
    check('and sounds again', until(lambda: min(flows(core)) > 0.4, 15) or flows(core), True)
    core.ask('setSettings', settings={**settings, 'leave': [cards[0]['id']]})
    time.sleep(1.5)

    end(core, signal.SIGKILL)
    core = Core()
    check('it is left alone from the start', until(lambda: set(visible()) == {*of_card, *OURS}, 10) or visible(), True)
    core.ask('setSettings', settings={**settings, 'leave': []})
    until(lambda: visible() == OURS, 10)
    end(core, signal.SIGKILL)
    check('after a crash everything is back', until(lambda: visible() == before, 15) or visible(), True)
    check('and what plays is where it was', until(lambda: plays_into() == home, 5) or plays_into(), True)

    for round in range(int(os.environ.get('ROUNDS', 8))):
        core = Core()
        gone = until(lambda: visible() == OURS, 10) if round % 3 else time.sleep(random.random()) or True
        crash = random.random() < 0.7
        end(core, signal.SIGKILL if crash else signal.SIGTERM)
        back = until(lambda: visible() == before and plays_into() == home, 15)
        check(f'round {round}, {"crash" if crash else "end"}', (gone, back) if (gone, back) != (True, True) else True, True)
        if not back:
            print(visible(), plays_into(), sh('busctl', '--user', 'list', '--no-legend'))

    core = Core()
    until(lambda: visible() == OURS, 10)
    check('it still sounds', until(lambda: min(flows(core)) > 0.4, 15) or flows(core), True)
    plug('unbind')
    check('a card that is unplugged is gone', until(lambda: len(Core(start=False).welcome['devices']) == 5, 10), True)
    print(Core.status()['problems'])
    plug('bind')
    seen = set()
    check('and is there again', until(lambda: seen.update(visible()) or len(Core(start=False).welcome['devices']) == 9, 10), True)
    # A program that has just started may see the speaker for a moment, until it is hidden from it.
    check('nobody else ever saw it', sorted(seen - {'raop_sink.speaker'}), OURS)
    check('the clock can be set', core.ask('setSettings', settings={'rate': 48000, 'quantum': 512}).keys() >= {'ok'}, True)
    until(lambda: "'512'" in sh('pw-metadata', '-n', 'settings', '0', 'clock.force-quantum'))
    check('and it sounds again', until(lambda: min(flows(core)) > 0.4, 15) or flows(core), True)
    end(core, signal.SIGKILL)
    clock = sh('pw-metadata', '-n', 'settings')
    check('the clock is PipeWire\'s again', [what for what in ('rate', 'quantum') if f"clock.force-{what}' value:'0'" not in clock], [])
    check('at the end everything is back', until(lambda: visible() == before, 15) or visible(), True)
    check('and what plays is where it was', until(lambda: plays_into() == home, 5) or plays_into(), True)
    player.kill(), speaker.kill()
    print('ALL OK' if not system.failures else f'{system.failures} FAILED')


main()
