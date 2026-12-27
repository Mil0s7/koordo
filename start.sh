#!/bin/sh
# macOS i Linux, odpowiednik start.bat: otwiera program od razu, a buduje tylko wtedy,
# gdy kod zmienil sie od ostatniego budowania.
cd "$(dirname "$0")" || exit 1
# po aktualizacji: czekamy, az dzialajacy program sie zamknie
if [ "$1" = "-Wait" ]; then
    i=0
    while kill -0 "$2" 2>/dev/null && [ "$i" -lt 150 ]; do sleep 0.2; i=$((i + 1)); done
fi
# Rust z rustup nie zawsze jest w PATH programu uruchomionego z pulpitu
[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
exe=src-tauri/target/release/koordo
stamp=src-tauri/target/release/koordo.built

changed() {
    [ -n "$(find src src-tauri/src src-tauri/capabilities src-tauri/icons index.html package-lock.json vite.config.ts src-tauri/Cargo.toml src-tauri/tauri.conf.json -type f -newer "$stamp")" ]
}

build() {
    if [ ! -d node_modules ] || [ ! -f "$stamp" ] || [ -n "$(find package-lock.json -newer "$stamp")" ]; then
        npm ci || return 1
    fi
    npm run tauri build -- --no-bundle || return 1
    touch "$stamp"
}

if [ ! -x "$exe" ] || [ ! -f "$stamp" ] || changed; then
    echo "Building (a few minutes the first time)..."
    mkdir -p src-tauri/target
    # po kliknieciu "Aktualizuj" nie ma terminala, wiec przebieg zostaje w pliku
    if [ "$1" = "-Wait" ]; then build >src-tauri/target/update.log 2>&1; else build; fi
    if [ $? -ne 0 ]; then
        echo "Build failed." >&2
        # przy aktualizacji otwieramy poprzednia wersje, zeby program nie zniknal
        [ "$1" = "-Wait" ] && [ -x "$exe" ] || exit 1
    fi
fi
nohup "./$exe" >/dev/null 2>&1 &
