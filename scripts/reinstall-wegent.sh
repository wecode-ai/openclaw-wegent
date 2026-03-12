#!/usr/bin/env bash
set -euo pipefail

log() {
  printf '[reinstall-wegent] %s\n' "$*"
}

if ! command -v openclaw >/dev/null 2>&1; then
  log "openclaw command not found in PATH"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
STATE_DIR="${OPENCLAW_STATE_DIR:-$HOME/.openclaw}"
CONFIG_PATH="${OPENCLAW_CONFIG_PATH:-$STATE_DIR/openclaw.json}"
EXT_PATH="$STATE_DIR/extensions/wegent-openclaw"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
WEGENT_CACHE_PATH="$(mktemp "${TMPDIR:-/tmp}/openclaw-wegent-cache.XXXXXX")"

if [[ ! -f "$PLUGIN_DIR/openclaw.plugin.json" ]]; then
  log "plugin manifest not found: $PLUGIN_DIR/openclaw.plugin.json"
  exit 1
fi

log "uninstalling wegent plugin"
if ! openclaw plugins uninstall wegent-openclaw --force; then
  log "uninstall returned non-zero, continuing"
fi

if [[ -d "$EXT_PATH" ]]; then
  log "removing extension directory: $EXT_PATH"
  rm -rf "$EXT_PATH"
else
  log "extension directory does not exist: $EXT_PATH"
fi

if [[ -f "$CONFIG_PATH" ]]; then
  BACKUP_PATH="${CONFIG_PATH}.bak.${TIMESTAMP}"
  cp "$CONFIG_PATH" "$BACKUP_PATH"
  log "backed up config to: $BACKUP_PATH"

  node - "$CONFIG_PATH" "$WEGENT_CACHE_PATH" <<'NODE'
const fs = require('fs');

const configPath = process.argv[2];
const cachePath = process.argv[3];
const raw = fs.readFileSync(configPath, 'utf8');
let cfg;

try {
  cfg = JSON.parse(raw);
} catch (error) {
  console.error(`[reinstall-wegent] failed to parse JSON: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

if (cfg && typeof cfg === 'object' && cfg.channels && typeof cfg.channels === 'object' && !Array.isArray(cfg.channels)) {
  if (Object.prototype.hasOwnProperty.call(cfg.channels, 'wegent-openclaw')) {
    fs.writeFileSync(cachePath, JSON.stringify(cfg.channels['wegent-openclaw'], null, 2), 'utf8');
    console.log(`[reinstall-wegent] cached channels.wegent-openclaw to ${cachePath}`);
  }
  delete cfg.channels['wegent-openclaw'];
  if (Object.keys(cfg.channels).length === 0) {
    delete cfg.channels;
  }
}

fs.writeFileSync(configPath, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
console.log(`[reinstall-wegent] removed channels.wegent-openclaw from ${configPath} (if it existed)`);
NODE
else
  log "config file not found, skip cleanup: $CONFIG_PATH"
fi

log "installing plugin from: $PLUGIN_DIR"
(
  cd "$PLUGIN_DIR"
  openclaw plugins install .
)

if [[ -s "$WEGENT_CACHE_PATH" ]]; then
  log "restoring cached channels.wegent-openclaw to config"
  node - "$CONFIG_PATH" "$WEGENT_CACHE_PATH" <<'NODE'
const fs = require('fs');

const configPath = process.argv[2];
const cachePath = process.argv[3];

let cfg = {};
if (fs.existsSync(configPath)) {
  const raw = fs.readFileSync(configPath, 'utf8');
  if (raw.trim()) {
    try {
      cfg = JSON.parse(raw);
    } catch (error) {
      console.error(`[reinstall-wegent] failed to parse config before restore: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    }
  }
}

if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
  cfg = {};
}
if (!cfg.channels || typeof cfg.channels !== 'object' || Array.isArray(cfg.channels)) {
  cfg.channels = {};
}

let cached;
try {
  cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
} catch (error) {
  console.error(`[reinstall-wegent] failed to parse cached channels.wegent-openclaw: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

cfg.channels['wegent-openclaw'] = cached;
fs.writeFileSync(configPath, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
console.log('[reinstall-wegent] restored channels.wegent-openclaw');
NODE
else
  log "no cached channels.wegent-openclaw to restore"
fi

rm -f "$WEGENT_CACHE_PATH"
log "reinstall completed"
