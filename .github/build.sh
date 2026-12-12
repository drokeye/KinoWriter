#!/usr/bin/env bash
# Build, test, install and launch. Results are annotations, readable without signing in.
set -uo pipefail

report() { # notice|error, message
  printf '::%s title=%s::%s\n' "$1" "$RUNNER_OS" "$(printf '%s\n' "$2" | sed 's/%/%25/g' | awk '{printf "%s%%0A", $0}')"
}
step() {
  echo "== $*"
  if ! "$@" >step.log 2>&1; then
    cat step.log
    report error "failed: $*
$(tail -n 40 step.log)"
    exit 1
  fi
  tail -n 5 step.log
}
# The app imports a first-release script.json into its library, so that file appearing
# proves the window loaded, the interface ran and it can write to disk.
launch() { # label, command...
  local label=$1
  shift
  rm -rf "$data"
  mkdir -p "$data"
  echo '{"version":1,"lines":[]}' >"$data/script.json"
  "$@" >app.log 2>&1 &
  local pid=$!
  for _ in $(seq 90); do
    [ -f "$data/library/My Project/Untitled.kwr" ] && break
    sleep 1
  done
  if [ -f "$data/library/My Project/Untitled.kwr" ] && kill -0 "$pid" 2>/dev/null; then
    report notice "$label: started, loaded its interface and saved a script"
  else
    report error "$label: did not start properly
$(tail -n 30 app.log)"
    failed=1
  fi
  kill "$pid" 2>/dev/null
  pkill -x kinowriter 2>/dev/null
  sleep 2
}

failed=0
step npm ci
step npm test
step npm run build
step cargo test --manifest-path src-tauri/Cargo.toml
step npx tauri build "$@"

case $RUNNER_OS in
  macOS)
    data="$HOME/Library/Application Support/org.kinowriter.desktop"
    app=$(ls -d src-tauri/target/universal-apple-darwin/release/bundle/macos/*.app)
    step codesign --verify --deep "$app"
    launch app "$app/Contents/MacOS/kinowriter"
    ;;
  Linux)
    data="$HOME/.local/share/org.kinowriter.desktop"
    export WEBKIT_DISABLE_DMABUF_RENDERER=1
    step sudo apt-get install -y ./src-tauri/target/release/bundle/deb/*.deb
    launch deb xvfb-run -a dbus-run-session -- kinowriter
    export APPIMAGE_EXTRACT_AND_RUN=1
    launch AppImage xvfb-run -a dbus-run-session -- ./src-tauri/target/release/bundle/appimage/*.AppImage
    ;;
  Windows)
    data="$APPDATA/org.kinowriter.desktop"
    msi=$(cygpath -w "$(ls src-tauri/target/release/bundle/msi/*.msi)")
    step msiexec //i "$msi" //qn
    launch msi "$PROGRAMFILES/KinoWriter/kinowriter.exe"
    taskkill //IM kinowriter.exe //F >/dev/null 2>&1
    step msiexec //x "$msi" //qn
    report notice "msi: installed and uninstalled"
    ;;
esac
exit $failed
