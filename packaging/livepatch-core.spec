# Built by packaging/rpm.sh. Only packs what cargo and npm have built.
Name: livepatch-core
Version: %{lp_version}
Release: %{lp_release}
# No file may be called as one of the package "livepatch" (the app from before).
Summary: Patch every sound on the computer through your own gear
License: LicenseRef-Proprietary
Requires: pipewire wireplumber systemd
Recommends: pipewire-jack-audio-connection-kit
%global debug_package %{nil}
%global __strip /bin/true
%global _build_id_links none
# Electron's own libraries stay its own: nobody else may be given them, and rpm
# need not look for them elsewhere.
%global __requires_exclude ^(libffmpeg|libvk_swiftshader)\\.so
%global __provides_exclude_from ^/usr/lib/livepatch-window/

%description
LivePatch takes all sound devices of the computer while it runs, and sends every
sound where the patch in its window says. The sound goes on without the window.
Nothing starts until the window is opened for the first time.

%install
install -Dm755 %{lp_root}/target/release/livepatch-core %{buildroot}/usr/bin/livepatch-core
install -Dm644 %{lp_root}/packaging/desktop/livepatch-window.desktop %{buildroot}/usr/share/applications/livepatch-window.desktop
install -Dm644 %{lp_root}/packaging/desktop/livepatch-window.svg %{buildroot}/usr/share/icons/hicolor/scalable/apps/livepatch-window.svg
install -Dm644 %{lp_root}/crates/lp-core/systemd/livepatch-core.service %{buildroot}/usr/lib/systemd/user/livepatch-core.service
app=%{buildroot}/usr/lib/livepatch-window
mkdir -p $app
cp -r %{lp_root}/apps/desktop/node_modules/electron/dist/. $app
mv $app/electron $app/livepatch-window
rm $app/resources/default_app.asar
find $app/locales -type f ! -name en-US.pak -delete
mkdir -p $app/resources/app/dist
for file in package.json main.cjs preload.cjs icon.png; do cp %{lp_root}/apps/desktop/$file $app/resources/app; done
cp -r %{lp_root}/apps/desktop/dist/page $app/resources/app/dist
chmod -R u=rwX,go=rX $app
ln -s ../lib/livepatch-window/livepatch-window %{buildroot}/usr/bin/livepatch-window

%files
/usr/bin/livepatch-core
/usr/bin/livepatch-window
/usr/lib/livepatch-window
/usr/share/applications/livepatch-window.desktop
/usr/share/icons/hicolor/scalable/apps/livepatch-window.svg
/usr/lib/systemd/user/livepatch-core.service
