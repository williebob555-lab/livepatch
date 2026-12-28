#!/bin/sh
# Builds one version of LivePatch, core and window, into target/livepatch, as
# crates/lp-start expects it, and packs it as an update into target/update.
set -eu
cd "$(dirname "$0")/.."
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
grep -q "\"version\": \"$version\"" apps/desktop/package.json || { echo "apps/desktop/package.json has another version than Cargo.toml"; exit 1; }
cargo build --release --locked -p lp-core -p lp-start
(cd apps/desktop && npm ci --no-audit --no-fund && node node_modules/electron/install.js && npm test)

out=target/livepatch
rm -rf $out target/update
mkdir -p $out/window target/update
echo "$version" >$out/version
install -m755 target/release/livepatch-core $out/core
cp -r apps/desktop/node_modules/electron/dist/. $out/window
mv $out/window/electron $out/window/livepatch-window
rm $out/window/resources/default_app.asar
find $out/window/locales -type f ! -name en-US.pak -delete
app=$out/window/resources/app
mkdir -p $app/dist
for file in package.json main.cjs preload.cjs icon.png; do cp apps/desktop/$file $app; done
cp -r apps/desktop/dist/page apps/desktop/dist/update.cjs $app/dist
chmod -R u=rwX,go=rX $out
tar -czf "target/update/livepatch-$version-x86_64.tar.gz" --owner=0 --group=0 -C $out .
