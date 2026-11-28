# Maintainer: nessuno (pacchetto VCS, costruito dal checkout locale)
#
# Pacchetto VCS: compila l'ultimo commit (HEAD) del checkout in cui sta questo PKGBUILD.
# Le modifiche non committate NON entrano nel pacchetto.
#
# Versione: derivata da git, mai dalla `version` dei package.json.
#   pkgver  = <tag senza v>.r<commit dal tag>.g<hash corto>   es. 26.3.2.r0.ga6b162b
#   semver  = <tag>+r<commit dal tag>.g<hash>                 es. 26.3.2+r0.ga6b162b
# La semver viene passata a electron-builder (extraMetadata.version): diventa la versione
# dell'app (app.getVersion() e interfaccia). Il build metadata `+...` per semver non cambia
# l'ordinamento: electron-updater non considera 26.3.2+r0 più nuova di 26.3.2.
#
# Niente funzione pkgver(): makepkg riscriverebbe la riga pkgver= del PKGBUILD versionato a
# ogni build. Il calcolo è qui, a livello globale, con $startdir (il checkout del PKGBUILD).

pkgname=webeep-desktop-git
_pkgname=webeep-desktop
pkgdesc="Client desktop per WeBeep, il Moodle del Politecnico di Milano (build da git)"
pkgrel=1
arch=('x86_64')
url='https://github.com/gioelerosana/webeep-desktop'
license=('MIT')

# Librerie che il binario Electron carica (NEEDED in readelf, o dlopen): GTK, NSS, ALSA,
# CUPS, AT-SPI, mesa (libgbm), libsecret per il keyring di safeStorage, libnotify per le
# notifiche, xdg-open per aprire i link. Le altre (cairo, pango, X11...) le porta GTK.
depends=(
  'alsa-lib'
  'at-spi2-core'
  'gtk3'
  'libcups'
  'libnotify'
  'libsecret'
  'mesa'
  'nss'
  'xdg-utils'
)
# Senza un provider Secret Service la cifratura di safeStorage non è disponibile: il token
# resta solo in memoria e a ogni avvio bisogna rifare il login. Basta uno dei due.
optdepends=(
  'gnome-keyring: salvataggio cifrato della sessione (provider Secret Service, GNOME e simili)'
  'kwallet: salvataggio cifrato della sessione (provider Secret Service, KDE)'
)
makedepends=('git' 'nodejs' 'pnpm')
provides=("$_pkgname")
conflicts=("$_pkgname")
# Electron ha simboli e binari già pronti: lo strip li rovinerebbe senza beneficio.
options=('!strip' '!debug')

_commit=$(git -C "$startdir" rev-parse HEAD)
_short=$(git -C "$startdir" rev-parse --short=7 HEAD)
# Tag v* più vicino: `v26.3.2-3-gHASH`. `--match` evita tag non di versione.
if _describe=$(git -C "$startdir" describe --long --tags --abbrev=7 --match 'v[0-9]*' 2>/dev/null); then
  _tag=${_describe%-*-g*}
  _since=${_describe#"$_tag"-}
  _since=${_since%%-g*}
  _base=${_tag#v}
else
  # Nessun tag: niente versione di riferimento, si conta da zero.
  _since=$(git -C "$startdir" rev-list --count HEAD)
  _base=0.0.0
fi
# pkgver non ammette trattini: nel tag (se mai ci fosse un -rc) diventano punti.
pkgver=${_base//-/.}.r${_since}.g${_short}
_semver=${_base//-/.}+r${_since}.g${_short}

source=("$_pkgname::git+file://${startdir}#commit=${_commit}")
# Sorgente fissata a un commit: il checksum non serve, il commit è già l'identità.
sha256sums=('SKIP')

build() {
  cd "$srcdir/$_pkgname"

  # pnpm: il repo fissa pnpm@12.9.1 in `packageManager`; il pnpm di Arch (12.23) si allinea
  # da solo a quella versione. Le cache (store pnpm, Electron in ~/.cache/electron,
  # electron-builder in ~/.cache/electron-builder) restano nelle cache dell'utente, così i
  # rebuild non riscaricano Electron. node_modules sta in $srcdir e viene ricreato a ogni build.
  pnpm install --frozen-lockfile

  pnpm --filter @webeep/desktop build

  # Solo cartella (non AppImage): l'output va in apps/desktop/release/linux-unpacked.
  # extraMetadata.version sovrascrive `version` nel package.json impacchettato, senza toccarlo.
  cd apps/desktop
  pnpm exec electron-builder --linux dir --x64 --publish never \
    -c.extraMetadata.version="$_semver"
}

package() {
  local _app="$srcdir/$_pkgname/apps/desktop"
  local _unpacked="$_app/release/linux-unpacked"

  # App intera (binario Electron, resources/app.asar, librerie): in /opt, non in /usr/lib,
  # perché Electron cerca resources/ accanto al proprio binario.
  install -dm755 "$pkgdir/opt/$_pkgname"
  cp -a "$_unpacked/." "$pkgdir/opt/$_pkgname/"
  # electron-builder lascia i file a 777: niente permessi di scrittura per gli altri utenti.
  # chrome-sandbox resta 755, senza setuid: Electron prova allora i user namespace.
  chmod -R u=rwX,go=rX "$pkgdir/opt/$_pkgname"

  # Lancio da PATH: il symlink va bene perché Electron risolve il proprio percorso con
  # /proc/self/exe (quindi trova resources/ in /opt). Niente wrapper da mantenere.
  install -dm755 "$pkgdir/usr/bin"
  ln -s "/opt/$_pkgname/webeep-desktop" "$pkgdir/usr/bin/webeep-desktop"

  # Voce di menu: il nome del file è il `desktopName` di apps/desktop/package.json.
  install -dm755 "$pkgdir/usr/share/applications"
  cat > "$pkgdir/usr/share/applications/webeep-desktop.desktop" <<'EOF'
[Desktop Entry]
Name=WeBeep Desktop
Comment=Client desktop per WeBeep, il Moodle del Politecnico di Milano
Exec=webeep-desktop %U
Icon=webeep-desktop
Terminal=false
Type=Application
Categories=Education;
StartupWMClass=webeep-desktop
EOF

  # Icone dalle risorse del repo: la scalabile e i due PNG già presenti.
  install -Dm644 "$_app/build/icon.svg" \
    "$pkgdir/usr/share/icons/hicolor/scalable/apps/webeep-desktop.svg"
  install -Dm644 "$_app/build/icon.png" \
    "$pkgdir/usr/share/icons/hicolor/1024x1024/apps/webeep-desktop.png"
  install -Dm644 "$_app/resources/icon.png" \
    "$pkgdir/usr/share/icons/hicolor/512x512/apps/webeep-desktop.png"

  install -Dm644 "$srcdir/$_pkgname/LICENSE" "$pkgdir/usr/share/licenses/$pkgname/LICENSE"
}
