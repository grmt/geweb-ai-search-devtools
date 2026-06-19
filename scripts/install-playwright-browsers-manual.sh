#!/usr/bin/env bash
set -euo pipefail

cache_root="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Missing required command: $1" >&2
    exit 1
  fi
}

install_zip() {
  local name="$1"
  local url="$2"
  local target_dir="$3"
  local zip_path="$tmp_dir/$name.zip"

  echo "[manual-install] Downloading $name"
  curl --fail --location --show-error --progress-bar "$url" --output "$zip_path"

  echo "[manual-install] Extracting $name to $target_dir"
  rm -rf "$target_dir"
  mkdir -p "$target_dir"
  unzip -q "$zip_path" -d "$target_dir"
  touch "$target_dir/INSTALLATION_COMPLETE"
}

require_cmd curl
require_cmd unzip

mkdir -p "$cache_root"

install_zip \
  "chromium-1208" \
  "https://cdn.playwright.dev/builds/cft/145.0.7632.6/linux64/chrome-linux64.zip" \
  "$cache_root/chromium-1208"

install_zip \
  "chromium-headless-shell-1208" \
  "https://cdn.playwright.dev/builds/cft/145.0.7632.6/linux64/chrome-headless-shell-linux64.zip" \
  "$cache_root/chromium_headless_shell-1208"

install_zip \
  "ffmpeg-1011" \
  "https://cdn.playwright.dev/dbazure/download/playwright/builds/ffmpeg/1011/ffmpeg-linux.zip" \
  "$cache_root/ffmpeg-1011"

echo "[manual-install] Playwright browser cache ready at $cache_root"
