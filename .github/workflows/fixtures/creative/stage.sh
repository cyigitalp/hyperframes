#!/usr/bin/env bash
# Assemble one creative demo into a render folder:
#   stage.sh <demo> <workdir> <media-dir>
# <media-dir> holds cutouts/ (cutout.sh run coffee.png chelsea.png --plate) and
# textures/ (brick.png, grass.png, coffee.png): CC0 sample photos bundled with scikit-image.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
DEMO="$1"; W="$2"; MEDIA="$3"
SK="$ROOT/.claude/skills"
mkdir -p "$W/lib" "$W/characters"
cp -r "$ROOT/.github/workflows/fixtures/creative/$DEMO/." "$W/"
cp "$ROOT/node_modules/gsap/dist/gsap.min.js" "$W/lib/"
cp "$SK/gsap-hyperframes/gsap-frame.js" "$SK/cinematography/camera-frame.js" \
   "$SK/character-animation/rig-frame.js" "$SK/background-removal/cutout-frame.js" "$W/"
cp "$SK/character-animation/characters/pip.js" "$W/characters/"
if [ "$DEMO" = acting ]; then
  # the cut-out path end to end: Probe's slice output -> cutout.mjs -> rig module
  cp "$SK/character-animation/acting.js" "$W/"
  mkdir -p "$W/characters/probe"
  cp -r "$SK/character-animation/characters/probe/parts" "$W/characters/probe/"
  node "$SK/character-animation/cutout.mjs" convert "$SK/character-animation/characters/probe/pivots.json" \
    --href-base characters/probe/parts --out "$W/characters/probe/probe.rig.js"
fi
cp -r "$MEDIA/cutouts" "$MEDIA/textures" "$W/"
