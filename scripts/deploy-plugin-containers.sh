#!/usr/bin/env bash
set -euo pipefail

plugin_repo="${WP_PLUGIN_REPO:-/mnt/d/03-src/AI/geweb-ai-search}"
remote_host="${WP_DEPLOY_HOST:-grmt@rechtspreker.nl}"
remote_rsp_container="${WP_REMOTE_RSP_CONTAINER:-scripts-wordpress-rsp-1}"
remote_kb_container="${WP_REMOTE_KB_CONTAINER:-scripts-wordpress-kb-1}"
remote_rsp_dir="${WP_REMOTE_RSP_PLUGIN_DIR:-/var/www/html/wp-content/plugins/geweb-ai-search}"
remote_kb_dir="${WP_REMOTE_KB_PLUGIN_DIR:-/var/www/html/wp-content/plugins/geweb-ai-search}"
started_at_ms="$(date +%s%3N)"

log_step() {
  printf '[deploy] %s\n' "$1" >&2
}

if [[ ! -f "$plugin_repo/geweb-ai-search.php" ]]; then
  echo "Could not find plugin bootstrap file at $plugin_repo/geweb-ai-search.php" >&2
  exit 1
fi

rsync_excludes=(
  --exclude '.git'
  --exclude '.github'
  --exclude '.DS_Store'
  --exclude '__MACOSX'
  --exclude '.gitignore'
  --exclude '.node-version'
  --exclude '.nvmrc'
  --exclude '*.log'
  --exclude '*.zip'
  --exclude 'package.json'
  --exclude 'package-lock.json'
  --exclude 'playwright.config.js'
  --exclude 'node_modules'
  --exclude '.vscode'
  --exclude 'vscode-extension'
  --exclude 'playwright-report'
  --exclude 'test-results'
  --exclude '.env'
  --exclude '.env.example'
  --exclude 'scripts'
  --exclude 'tests'
)

deploy_one() {
  local label="$1"
  local remote_container="$2"
  local remote_dir="$3"
  local remote_stage_dir

  remote_stage_dir="$(ssh "$remote_host" "mktemp -d /tmp/geweb-ai-search-${label}.XXXXXX")"
  log_step "Staging $label at $remote_host:$remote_stage_dir"
  rsync -a --delete "${rsync_excludes[@]}" "$plugin_repo/" "$remote_host:$remote_stage_dir/"
  log_step "Copying $label into $remote_container"
  ssh "$remote_host" "docker cp '$remote_stage_dir/.' '$remote_container:$remote_dir/'"
  ssh "$remote_host" "docker exec -u 2000:2000 '$remote_container' sh -lc 'find \"$remote_dir\" -path \"*/.*\" -prune -o -type d -exec chmod 755 {} + && find \"$remote_dir\" -path \"*/.*\" -prune -o -type f -exec chmod 644 {} +'"
  ssh "$remote_host" "rm -rf '$remote_stage_dir'"
  log_step "Synced $label"
}

deploy_one "rsp" "$remote_rsp_container" "$remote_rsp_dir"
deploy_one "kb" "$remote_kb_container" "$remote_kb_dir"

ended_at_ms="$(date +%s%3N)"
duration="$(awk "BEGIN { printf \"%.1fs\", (${ended_at_ms} - ${started_at_ms}) / 1000 }")"

log_step "Deployment finished in $duration"
printf '__GEWEB_DEPLOY_META__\t%s\t%s\n' "$ended_at_ms" "$duration"
