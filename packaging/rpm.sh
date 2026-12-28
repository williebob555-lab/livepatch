#!/bin/sh
# Builds the .rpm of LivePatch, core and window, into target/rpm. Argument: the release number.
set -eu
cd "$(dirname "$0")/.."
sh packaging/build.sh
version=$(cat target/livepatch/version)
rpmbuild -bb --quiet --define "_topdir $PWD/target/rpmbuild" --define "_rpmdir $PWD/target/rpm" \
  --define "lp_root $PWD" --define "lp_version $version" --define "lp_release ${1:-1}" packaging/livepatch-core.spec
find target/rpm -name '*.rpm'
