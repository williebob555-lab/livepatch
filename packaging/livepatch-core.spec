# Built by packaging/rpm.sh. Only packs what cargo has built.
Name: livepatch-core
Version: %{lp_version}
Release: %{lp_release}
Summary: LivePatch's sound core, for testing without a window
License: LicenseRef-Proprietary
Requires: pipewire wireplumber systemd
# Nothing here may stop or replace a running core by itself.
%global debug_package %{nil}
%global __strip /bin/true
%global _build_id_links none

%description
The service that will carry LivePatch's sound, and livepatch-test to try it.
It does not start by itself.

%install
install -Dm755 %{lp_root}/target/release/livepatch-core %{buildroot}/usr/bin/livepatch-core
install -Dm755 %{lp_root}/target/release/livepatch-test %{buildroot}/usr/bin/livepatch-test
install -Dm644 %{lp_root}/crates/lp-core/systemd/livepatch-core.service %{buildroot}/usr/lib/systemd/user/livepatch-core.service

%files
/usr/bin/livepatch-core
/usr/bin/livepatch-test
/usr/lib/systemd/user/livepatch-core.service
