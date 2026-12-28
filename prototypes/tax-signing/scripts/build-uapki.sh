#!/usr/bin/env bash
# Збирає vendor/uapki/uapki.{js,wasm} з UAPKI. Потрібен активований Emscripten 6.0.1.
set -euo pipefail
COMMIT=db2da76d5bd0649040662b7a30fc552d6a98defc
here="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
curl -fsSL "https://codeload.github.com/specinfo-ua/UAPKI/tar.gz/$COMMIT" | tar xz -C "$work" --strip-components=1
# Додаємо до офіційної збірки Node.js і формат ES-модуля.
sed -i 's/-sENVIRONMENT=web,worker/-sENVIRONMENT=web,worker,node/; s/"-sEXPORT_NAME=createUapkiModule"/& "-sEXPORT_ES6=1"/' \
  "$work/library/wasm/CMakeLists.txt"
emcmake cmake -S "$work/library" -B "$work/build" -DCMAKE_BUILD_TYPE=MinSizeRel \
  -DUAPKI_LIBS_TYPE=STATIC -DUAPKI_CM_PKCS12_LIB_TYPE=STATIC -DUAPKI_DISABLE_COPY=ON
cmake --build "$work/build" -j"$(nproc)"
install -m 644 "$work/build/wasm/uapki.js" "$work/build/wasm/uapki.wasm" "$work/LICENSE" "$here/vendor/uapki/"
