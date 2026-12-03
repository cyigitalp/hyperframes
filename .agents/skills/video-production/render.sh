#!/usr/bin/env bash
# render.sh: episode renders with the configuration measured fastest in the
# cloud session (DTD v2 Phase 1, /mnt/project-files/dtd-production-v2/benchmarks).
#
#   render.sh <project> [--final|--proxy] [--scenes s3,s7] [--out FILE] [-- extra render args]
#
#   --final   (default) full quality, full fps: the delivery render
#   --proxy   draft quality at 15 fps, for motion and timing checks only;
#             never judge text, thin lines or framing on a proxy
#   --scenes  render only these scenes (their data-start/data-duration on the
#             master timeline) to renders/seg-<id>.mp4, one after another,
#             then splice them into the previous cut with cqc.mjs splice
#
# What it sets, and why (measured on 4 cores, no GPU):
#   - --workers = cores - 1, capped by memory (~1.3 GB each); auto-calibration
#     cut E01 and the benchmark film to 1 worker. Bench film: 1.75x at 2,
#     1.9x at 3, no gain at 4. E01 scene s35: 168 s -> 86 s at 3 workers.
#   - the default browser (screenshot capture), not chrome-headless-shell:
#     BeginFrame matched it on the bench film (87.5 s vs 86 s) but stalled on
#     E01's 48-scene page (pages never ready in 45 s; with longer timeouts
#     449 s at 3 workers). RENDER_BROWSER=headless-shell opts back in.
#   - longer page-ready and protocol timeouts (240 s), because every worker
#     loads the whole film page and E01's takes over 45 s to become ready
#   - no side-by-side chunk renders: they measured no faster than one render
#     with the same total workers, and use more memory
#
# RENDER_MODE=legacy restores the original call exactly (default browser,
# auto workers, no flags). HYPERFRAMES_VERSION pins the CLI (default: the
# version in the project's package.json, else 0.9.97). Every render appends
# render-start/render-end to production/events.jsonl.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
usage() { sed -n '2,15p' "$0"; exit 2; }
[ $# -ge 1 ] || usage
PROJECT="$(cd "$1" && pwd)"; shift
MODE=final; SCENES=""; OUT=""; EXTRA=()
while [ $# -gt 0 ]; do
  case "$1" in
    --final) MODE=final ;;
    --proxy) MODE=proxy ;;
    --scenes) SCENES="$2"; shift ;;
    --out) OUT="$2"; shift ;;
    --) shift; EXTRA=("$@"); break ;;
    -h|--help) usage ;;
    *) EXTRA+=("$1") ;;
  esac
  shift
done

VER="${HYPERFRAMES_VERSION:-}"
if [ -z "$VER" ] && [ -f "$PROJECT/package.json" ]; then
  VER="$(grep -oE 'hyperframes@[0-9]+\.[0-9]+\.[0-9]+' "$PROJECT/package.json" | head -1 | cut -d@ -f2 || true)"
fi
VER="${VER:-0.9.97}"
HF=(npx --yes "hyperframes@$VER")

log() { node "$HERE/production.mjs" event "$PROJECT" "$@" >/dev/null 2>&1 || true; }

ARGS=()
if [ "${RENDER_MODE:-}" != "legacy" ]; then
  # browser: the default (screenshot capture); the headless shell is opt-in
  if [ "${RENDER_BROWSER:-}" = "headless-shell" ] && [ -z "${PRODUCER_HEADLESS_SHELL_PATH:-}" ]; then
    for c in /opt/pw-browsers/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell \
             "$HOME"/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell; do
      [ -x "$c" ] && export PRODUCER_HEADLESS_SHELL_PATH="$c" && break
    done
  fi
  export PRODUCER_PLAYER_READY_TIMEOUT_MS="${PRODUCER_PLAYER_READY_TIMEOUT_MS:-240000}"
  export PRODUCER_PUPPETEER_PROTOCOL_TIMEOUT_MS="${PRODUCER_PUPPETEER_PROTOCOL_TIMEOUT_MS:-240000}"
  cores=$(nproc 2>/dev/null || echo 2)
  memgb=$(awk '/MemAvailable/ {print int($2/1048576)}' /proc/meminfo 2>/dev/null || echo 4)
  w=$(( cores > 1 ? cores - 1 : 1 )); m=$(( memgb * 10 / 13 )); [ "$m" -lt 1 ] && m=1
  [ "$w" -gt "$m" ] && w=$m
  ARGS+=(--workers "${RENDER_WORKERS:-$w}")
  [ "$MODE" = proxy ] && ARGS+=(--quality draft --fps 15)
fi
# the final render is the delivery encode at 30 fps, as E01 was rendered (the
# CLI default quality is "looks"); extra args after -- may still override
has_extra() { local a; for a in "${EXTRA[@]}"; do for f in "$@"; do [ "$a" = "$f" ] && return 0; done; done; return 1; }
if [ "$MODE" = final ]; then
  has_extra -q --quality || ARGS+=(--quality delivery)
  has_extra -f --fps || ARGS+=(--fps 30)
fi

render_one() { # <out> [range args...]
  local out="$1"; shift
  local t0; t0=$(date +%s%3N)
  log render-start --stage render --why "$MODE${SCENES:+ scenes $SCENES}"
  ( cd "$PROJECT" && "${HF[@]}" render . -o "$out" "${ARGS[@]}" "$@" "${EXTRA[@]}" )
  local ms=$(( $(date +%s%3N) - t0 ))
  local frames
  frames=$(ffprobe -v error -count_packets -select_streams v:0 -show_entries stream=nb_read_packets -of csv=p=0 "$out" 2>/dev/null || echo 0)
  log render-end --stage render --ms "$ms" --frames "${frames:-0}" \
    --fps "$(awk -v f="${frames:-0}" -v m="$ms" 'BEGIN{printf "%.2f", m ? f*1000/m : 0}')" --why "$MODE"
  echo "render.sh: $out  ${frames} frames in $((ms/1000)) s ($MODE, ${ARGS[*]:-legacy})"
}

mkdir -p "$PROJECT/renders"
if [ -z "$SCENES" ]; then
  render_one "${OUT:-$PROJECT/renders/$([ "$MODE" = proxy ] && echo proxy || echo final).mp4}"
  exit 0
fi

# scene ranges from the master timeline
IFS=, read -r -a IDS <<<"$SCENES"
rm -f "$PROJECT/renders/segments.txt"
for id in "${IDS[@]}"; do
  range=$(node -e '
    const fs = require("fs");
    const html = fs.readFileSync(process.argv[1], "utf8");
    const id = process.argv[2];
    const tag = [...html.matchAll(/<[^>]+>/g)].map((m) => m[0])
      .find((t) => new RegExp(`\\b(id|data-composition-id)="${id}"`).test(t) && /data-start=/.test(t));
    if (!tag) { console.error(`render.sh: scene ${id} not on the master timeline`); process.exit(2); }
    const s = Number(tag.match(/data-start="([\d.]+)"/)[1]);
    const d = Number(tag.match(/data-duration="([\d.]+)"/)[1]);
    console.log(`${s} ${s + d}`);
  ' "$PROJECT/index.html" "$id")
  read -r s e <<<"$range"
  render_one "$PROJECT/renders/seg-$id.mp4" --start "$s" --end "$e"
  echo "$PROJECT/renders/seg-$id.mp4@$s" >> "$PROJECT/renders/segments.txt"
done
echo "render.sh: splice with: node <creative-qc>/cqc.mjs splice <cut.mp4> $(tr '\n' ' ' < "$PROJECT/renders/segments.txt")--out <new.mp4>"
rm -f "$PROJECT/renders/segments.txt"
