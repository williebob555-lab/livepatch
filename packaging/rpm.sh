#!/bin/sh
# Builds the .rpm of LivePatch, core and window, into target/rpm. Argument: the release number.
set -eu
cd "$(dirname "$0")/.."
cargo build --release --locked -p lp-core
(cd apps/desktop && npm ci --no-audit --no-fund && node node_modules/electron/install.js && npm run page)
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
rpmbuild -bb --quiet --define "_topdir $PWD/target/rpmbuild" --define "_rpmdir $PWD/target/rpm" \
  --define "lp_root $PWD" --define "lp_version $version" --define "lp_release ${1:-1}" packaging/livepatch-core.spec
find target/rpm -name '*.rpm'
