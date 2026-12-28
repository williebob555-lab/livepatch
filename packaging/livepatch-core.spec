# Built by packaging/rpm.sh. Only packs what cargo has built.
Name: livepatch-core
Version: %{lp_version}
Release: %{lp_release}
# No file may be called as one of the package "livepatch" (the app from before).
Summary: LivePatch's sound core, with a plain window to try it
License: LicenseRef-Proprietary
Requires: pipewire wireplumber systemd
# The window opens these while it runs, so rpm cannot find them by itself.
Requires: libglvnd-egl libwayland-client libwayland-cursor libwayland-egl libxkbcommon
Recommends: libxkbcommon-x11 pipewire-utils
# Nothing here may stop or replace a running core by itself.
%global debug_package %{nil}
%global __strip /bin/true
%global _build_id_links none

%description
The service that will carry LivePatch's sound, a plain window to try it, and
livepatch-test for the terminal.
It does not start by itself.

%install
install -Dm755 %{lp_root}/target/release/livepatch-core %{buildroot}/usr/bin/livepatch-core
install -Dm755 %{lp_root}/target/release/livepatch-test %{buildroot}/usr/bin/livepatch-test
install -Dsm755 %{lp_root}/target/release/livepatch-window %{buildroot}/usr/bin/livepatch-window
install -Dm644 %{lp_root}/packaging/desktop/livepatch-window.desktop %{buildroot}/usr/share/applications/livepatch-window.desktop
install -Dm644 %{lp_root}/packaging/desktop/livepatch-window.svg %{buildroot}/usr/share/icons/hicolor/scalable/apps/livepatch-window.svg
install -Dm644 %{lp_root}/crates/lp-core/systemd/livepatch-core.service %{buildroot}/usr/lib/systemd/user/livepatch-core.service

%files
/usr/bin/livepatch-core
/usr/bin/livepatch-test
/usr/bin/livepatch-window
/usr/share/applications/livepatch-window.desktop
/usr/share/icons/hicolor/scalable/apps/livepatch-window.svg
/usr/lib/systemd/user/livepatch-core.service
