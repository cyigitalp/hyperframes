#!/usr/bin/env bash
# render.sh: episode renders with the configuration measured fastest in the
# cloud session (Production v2 Phase 1, /mnt/project-files/production-v2/benchmarks).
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
# What it sets, and why (Production v2 Phase 1, E01, 4 cores, no GPU; six scenes,
# 98.6 s of film; benchmarks in /mnt/project-files/production-v2/benchmarks):
#   - slices (slice.mjs): each render loads a light copy of the project whose
#     page holds only the scenes it renders. The full E01 page held 4-5.5 GB
#     in the browser, so HyperFrames capped every render to ONE capture worker
#     whatever --workers said. Sliced, with 3 workers: 952 s vs 2,063 s for
#     the original call (-54%); frames match within run-to-run noise (SSIM).
#     A full --final/--proxy render goes in 60 s sliced chunks (RENDER_CHUNK),
#     then concat + the master mix, when the page has one full-length mix;
#     otherwise one whole-page render. RENDER_SLICE=0 turns slicing off.
#   - --workers = cores - 1, capped by memory (~1.3 GB each); auto-calibration
#     times out on large pages and falls back to 1 worker (unsliced: 1,405 s
#     at 2 workers, 1,470 s at 4, all really 1 worker after the memory cap).
#   - the default browser (screenshot capture), not chrome-headless-shell: it
#     stalled on every E01 scene (2,111 s). RENDER_BROWSER=headless-shell opts in.
#   - longer page-ready and protocol timeouts (240 s) for heavy pages
#   - final mode is --quality delivery --fps 30 (pass -- --fps N for another rate)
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
# the final render is the delivery encode at 30 fps by default (the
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
  ( cd "${RDIR:-$PROJECT}" && "${HF[@]}" render . -o "$out" "${ARGS[@]}" "$@" "${EXTRA[@]}" )
  local ms=$(( $(date +%s%3N) - t0 ))
  local frames
  frames=$(ffprobe -v error -count_packets -select_streams v:0 -show_entries stream=nb_read_packets -of csv=p=0 "$out" 2>/dev/null || echo 0)
  log render-end --stage render --ms "$ms" --frames "${frames:-0}" \
    --fps "$(awk -v f="${frames:-0}" -v m="$ms" 'BEGIN{printf "%.2f", m ? f*1000/m : 0}')" --why "$MODE"
  echo "render.sh: $out  ${frames} frames in $((ms/1000)) s ($MODE, ${ARGS[*]:-legacy})"
}

mkdir -p "$PROJECT/renders"
SL="$(dirname "$PROJECT")/.slice-$(basename "$PROJECT")-$$"
# Every render snapshots its project into the HyperFrames history
# (~/.cache/hyperframes/history): ~470 MB per render of a sliced episode, for a
# slice directory that is deleted right after. Measured: 52 GB after two days
# of renders, which ran the session out of disk. Renders here keep their
# history in a temporary root removed on exit, unless the caller sets
# HYPERFRAMES_HISTORY_ROOT (e.g. to keep the studio's history).
if [ -z "${HYPERFRAMES_HISTORY_ROOT:-}" ]; then
  HROOT="$(mktemp -d "${TMPDIR:-/tmp}/hf-render-history-XXXXXX")"
  export HYPERFRAMES_HISTORY_ROOT="$HROOT"
fi
trap 'rm -rf "$SL" ${HROOT:+"$HROOT"}' EXIT
slice() { # <start> <end>: RDIR = a light copy holding only that stretch's scenes
  if [ "${RENDER_SLICE:-1}" = 0 ] || [ "${RENDER_MODE:-}" = legacy ]; then RDIR=""; return; fi
  node "$HERE/slice.mjs" make "$PROJECT" "$SL" "$1" "$2" > /dev/null && RDIR="$SL"
}

if [ -z "$SCENES" ]; then
  out="${OUT:-$PROJECT/renders/$([ "$MODE" = proxy ] && echo proxy || echo final).mp4}"
  # a range passed after -- (cqc scene's proxy frames, a repair window): one
  # render of that range, from a slice holding only its scenes
  RS=""; RE=""; prev=""
  for a in "${EXTRA[@]}"; do
    [ "$prev" = --start ] && RS="$a"
    [ "$prev" = --end ] && RE="$a"
    prev="$a"
  done
  if [ -n "$RS" ] || [ -n "$RE" ]; then
    slice "${RS:-0}" "${RE:-1e9}"
    render_one "$out"
    exit 0
  fi
  MIX="$(node "$HERE/slice.mjs" audio "$PROJECT" 2>/dev/null || true)"
  if [ "${RENDER_SLICE:-1}" = 0 ] || [ "${RENDER_MODE:-}" = legacy ] || [ -z "$MIX" ] || [ ! -f "$PROJECT/$MIX" ]; then
    render_one "$out"   # whole page in one render (also when the audio is more than one master mix)
    exit 0
  fi
  # chunked: each chunk renders from a slice (video only), then concat + the master mix
  TOTAL=$(node -e 'const h=require("fs").readFileSync(process.argv[1],"utf8");const t=h.match(/<div\b[^>]*data-composition-id="[^"]*"[^>]*>/)[0];console.log(t.match(/data-duration="([\d.]+)"/)[1])' "$PROJECT/index.html")
  CH="${RENDER_CHUNK:-60}"
  PARTS="$PROJECT/renders/parts-$MODE"; rm -rf "$PARTS"; mkdir -p "$PARTS"; : > "$PARTS/list.txt"
  i=0; s=0
  while node -e "process.exit(${s} < ${TOTAL} - 0.001 ? 0 : 1)"; do
    e=$(node -e "console.log(Math.min(${s} + ${CH}, ${TOTAL}).toFixed(3))")
    f=$(printf "%s/p%03d.mp4" "$PARTS" "$i")
    slice "$s" "$e"
    render_one "$f" --start "$s" --end "$e"
    echo "file '$(basename "$f")'" >> "$PARTS/list.txt"
    s=$e; i=$((i + 1))
  done
  ffmpeg -v error -y -f concat -safe 0 -i "$PARTS/list.txt" -map 0:v -c copy "$PARTS/video.mp4"
  acodec=$(ffprobe -v error -select_streams a:0 -show_entries stream=codec_name -of csv=p=0 "$PROJECT/$MIX" || true)
  if [ "$acodec" = aac ]; then ac=(-c:a copy); else ac=(-c:a aac -b:a 320k); fi
  ffmpeg -v error -y -i "$PARTS/video.mp4" -i "$PROJECT/$MIX" -map 0:v -map 1:a -c:v copy "${ac[@]}" -shortest -movflags +faststart "$out"
  rm -rf "$PARTS"
  echo "render.sh: $out assembled from $i sliced chunks + $MIX"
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
  slice "$s" "$e"
  render_one "$PROJECT/renders/seg-$id.mp4" --start "$s" --end "$e"
  echo "$PROJECT/renders/seg-$id.mp4@$s" >> "$PROJECT/renders/segments.txt"
done
echo "render.sh: splice with: node <creative-qc>/cqc.mjs splice <cut.mp4> $(tr '\n' ' ' < "$PROJECT/renders/segments.txt")--out <new.mp4>"
rm -f "$PROJECT/renders/segments.txt"
