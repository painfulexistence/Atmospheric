#!/bin/bash
# Builds the engine as a JavaScript library: Engine/frontends/js becomes the
# complete npm package @atmospheric/js (dist/ and engine/).
#
#   ./scripts/buildJs.sh                 all four engine modules
#   ./scripts/buildJs.sh webgl           only the named ones, of:
#                                        webgl webgl-threads webgpu webgpu-threads
#
# Needs an activated emsdk ($EMSDK) and Node 20 or newer.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PACKAGE="$ROOT/Engine/frontends/js"
BUILD="$ROOT/build-wasm/js"
VCPKG="${VCPKG_ROOT:-$ROOT/vcpkg}"

if [ -z "${EMSDK:-}" ]; then
    echo "error: \$EMSDK is not set. Activate emsdk $("$ROOT/scripts/checkEmscriptenVersion.sh" --print-primary-version) first (source emsdk_env.sh)." >&2
    exit 1
fi
source "$EMSDK/emsdk_env.sh" > /dev/null 2>&1

if [ ! -x "$VCPKG/vcpkg" ]; then
    [ -f "$VCPKG/bootstrap-vcpkg.sh" ] || git -C "$ROOT" submodule update --init vcpkg
    "$VCPKG/bootstrap-vcpkg.sh" -disableMetrics
fi

VARIANTS=("$@")
[ ${#VARIANTS[@]} -gt 0 ] || VARIANTS=(webgl webgl-threads webgpu webgpu-threads)

for VARIANT in "${VARIANTS[@]}"; do
    WEBGPU=OFF
    THREADS=OFF
    case "$VARIANT" in
        webgl) ;;
        webgl-threads) THREADS=ON ;;
        webgpu) WEBGPU=ON ;;
        webgpu-threads) WEBGPU=ON; THREADS=ON ;;
        *) echo "error: unknown module '$VARIANT'" >&2; exit 1 ;;
    esac

    echo "==> $VARIANT"
    # One set of vcpkg libraries serves all four.
    cmake -G Ninja -B "$BUILD/$VARIANT" -S "$ROOT" \
        -DCMAKE_TOOLCHAIN_FILE="$VCPKG/scripts/buildsystems/vcpkg.cmake" \
        -DVCPKG_OVERLAY_TRIPLETS="$ROOT/triplets" \
        -DVCPKG_TARGET_TRIPLET=wasm32-emscripten \
        -DVCPKG_INSTALLED_DIR="$BUILD/vcpkg_installed" \
        -DCMAKE_BUILD_TYPE=Release \
        -DCMAKE_CXX_FLAGS=-msimd128 \
        -DAE_BUILD_EXAMPLES=OFF \
        -DAE_USE_TINYUSDZ=OFF \
        -DAE_USE_WEBGPU=$WEBGPU \
        -DAE_WEB_THREADS=$THREADS
    cmake --build "$BUILD/$VARIANT" --target AtmosJs --parallel

    mkdir -p "$PACKAGE/engine/$VARIANT"
    cp "$BUILD/$VARIANT"/AtmosJs/atmos.{js,wasm,data} "$PACKAGE/engine/$VARIANT/"
done

echo "==> TypeScript"
cd "$PACKAGE"
npm ci
npm run build
echo "Done: $PACKAGE is ready to install (npm install $PACKAGE)."
