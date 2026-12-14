#!/usr/bin/env bash
# Builds the Linux bundles (.deb, .rpm, AppImage). Runs inside an ubuntu:22.04 container
# started by scripts/build-linux.ts: /src = the repo (read-only), /out = where bundles go.
# /root and /build are Docker volumes, so the toolchain and Cargo cache survive between runs.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

echo "== apt packages"
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  ca-certificates curl wget git unzip file xdg-utils build-essential pkg-config \
  libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev \
  libssl-dev libxdo-dev patchelf >/dev/null

echo "== rust + bun"
if [ ! -x "$HOME/.cargo/bin/cargo" ]; then
  curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal >/dev/null
fi
source "$HOME/.cargo/env"
rustup update stable --no-self-update >/dev/null
if [ ! -x "$HOME/.bun/bin/bun" ]; then
  curl -fsSL https://bun.sh/install | bash >/dev/null
fi
export PATH="$HOME/.bun/bin:$PATH"
rustc --version
echo "bun $(bun --version)"

echo "== source (committed HEAD of the checkout)"
git config --global --add safe.directory '*'
rm -rf /build/app
git clone -q /src /build/app
cd /build/app
git log --oneline -1

# The OCR models are platform-independent: reuse the host's copies when it has them.
if ls /src/src-tauri/resources/ocr/*.onnx >/dev/null 2>&1; then
  cp /src/src-tauri/resources/ocr/*.onnx src-tauri/resources/ocr/
fi
bun install --frozen-lockfile
bun run fetch-ocr-models
bun run fetch-pdfium --target=linux-x64

echo "== build"
export CARGO_TARGET_DIR=/build/target
export APPIMAGE_EXTRACT_AND_RUN=1 # no FUSE in Docker
export NO_STRIP=1                 # linuxdeploy's bundled strip fails on newer ELF sections
bun tauri build

echo "== copy bundles"
rm -rf /out/*
find "$CARGO_TARGET_DIR/release/bundle" -maxdepth 2 -type f \
  \( -name '*.deb' -o -name '*.rpm' -o -name '*.AppImage' \) -exec cp {} /out/ \;
ls -la /out
