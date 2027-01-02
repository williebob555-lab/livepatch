# The bench with its insides in `window.t`, for these tests. Run it as `sh build.sh <folder with node_modules> <folder for the page>`;
# node_modules needs three, esbuild and links to packages/ under @livepatch. Then serve that folder with the simulated core and
# run each test with PORT set. With PANELS=1 the page has the panels too, as custom-block-place.js needs it (and dockview). Two tests at once need a server each.
set -e
packages=$(cd "$(dirname "$0")/../.." && pwd); modules=$1; page=$2; work=$(mktemp -d)
cp -r "$packages/bench" "$work/tb"; ln -s "$(cd "$modules" && pwd)" "$work/node_modules"
python3 - "$work/tb/src/index.ts" <<'P'
import sys
p=sys.argv[1]; s=open(p).read()
a="  canvas.focus();\n  mirror.open();"
assert a in s
s=s.replace(a,"  Object.assign(window, { t: { SKINS, lit, shapeOf, onPath, carry, add, shownOf: (key) => shown.get(key), up, hover: () => hover, lean: (to) => { fixed = to; touch('gear'); }, get layer(){return layer}, limb, get calm(){return calm}, get stage(){return stage}, routes: () => resting, get view(){return view}, set view(v){view=v;touch('words')}, mirror, get sockets(){return sockets}, wires: () => wires, list: () => list, survey, end, go, zoom, enter, leave, touch, floor: () => floor, get shown(){return shown}, floors, trip: () => trip, setTrip:(f)=>f(trip), hand: () => hand, frames: () => n, fit, frame } });\n"+a)
s=s.replace("    queued = 0;\n    const gap","    queued = 0; n++;\n    const gap").replace("  let queued = 0;\n","  let queued = 0; let n = 0;\n")
assert 'wanted = asks?.lean?.to ?? 0;' in s
s=s.replace('wanted = asks?.lean?.to ?? 0;','wanted = fixed ?? asks?.lean?.to ?? 0;').replace('  let wanted = 0;','  let wanted = 0; let fixed: number | null = null;')
open(p,'w').write(s)
P
cat > "$work/main.ts" <<'P'
import { openBench } from './tb/src/index.ts';
import { connect } from '@livepatch/protocol';
const core = connect(); (window as any).core = core; (window as any).bench = openBench(document.body, core);
P
if [ -n "$PANELS" ]; then cat > "$work/main.ts" <<'P'
import { openLivePatch, openMixer } from '@livepatch/panels';
import { connect } from '@livepatch/protocol';
// As apps/desktop/page.ts does it.
const mixer = new URLSearchParams(location.search).get('mixer');
const lp = mixer === null ? openLivePatch(document.body, connect()) : openMixer(document.body, connect(), mixer); Object.assign(window, { lp, bench: lp.bench });
P
fi
(cd "$work" && NODE_PATH="$work/node_modules" node_modules/.bin/esbuild main.ts --bundle --format=esm --loader:.woff2=binary --loader:.css=text --loader:.webp=dataurl --alias:@livepatch/bench=./tb/src/index.ts --outfile=app.js --log-level=warning)
mkdir -p "$page"; cp "$work/app.js" "$page/"; echo '<!doctype html><meta charset="utf-8"><body style="margin:0"><script type="module" src="app.js"></script>' > "$page/index.html"
rm -r "$work"
