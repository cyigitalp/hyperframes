---
name: creative-qc
description: Creative quality control on a rendered video - hook in the first 1-3 s, story, visual variety, animation, character expressiveness, cinematography, humor, pacing, narration sync, music and SFX balance, factual accuracy and thumbnail - from measured frames, motion and audio plus an evaluator's timestamped scores, with a gate that refuses inflated or unevidenced scores and a scene-only repair loop (partial render and splice). Load before delivering any video, when asked to review, critique or score a render, or to fix weak scenes without re-rendering the whole film. Ships cqc.mjs, reuse-check.mjs (hand-built work the repo already provides) and similar.mjs (near-repeat scenes).
license: MIT
metadata:
  internal: true
---

# Creative QC

A render that succeeds is a technical result, not a creative one. Creative QC
looks at the actual MP4: it measures what pixels and sound can prove, makes
sheets an evaluator reads, caps any score the measurements contradict, and
names the scenes to repair. Needs Node 18+ and ffmpeg.

## Loop

```bash
CQC=<SKILL_DIR>/cqc.mjs
node $CQC analyze renders/final.mp4 --out production/qc --scenes production/scenes.json \
  --words production/words.json --thumbnail renders/thumbnail.png --thumb-text "Two Words" \
  --thumb-max-words 3 --research production/research.md --project .
# --thumb-max-words: the channel profile's rules.thumbnailMaxWords (no limit when it has none)
# look at the sheets, write production/qc/eval.json (rubric.md)
node $CQC gate production/qc/review.json --eval production/qc/eval.json --project .
```

1. **analyze** writes review.json and sheets: `contact.png` (one frame per
   scene or shot), `hook.png` (0-3 s at 4 fps), `motion-*.png` for every
   flagged span. Measured findings: still holds, mostly-static scenes,
   camera-only moves on a still, rigid slides (an element moving as one
   picture), repeated compositions, long shots, a late hook, beats with no
   visual event (`--words`), loudness, peaks, silences and the narration/SFX
   mix (`sfx.sh check` when the project has `sfx/manifest.json`), thumbnail
   words and legibility. A `technical` block (resolution, fps, duration,
   codec) never raises a creative score.
2. **Evaluate**: look at every sheet and the frames you need
   (`ffmpeg -ss T -i video -frames:v 1 f.png`). Score each dimension 0-5 with
   timestamped evidence, per `rubric.md`. In a video production the
   evaluator is the creative director (Fable when the Agent tool accepts
   `model: "fable"`; otherwise do it here, from the sheets, not memory).
3. **gate** merges the evaluation and fails on: a score over its measured cap,
   a score without evidence (two timestamps for 4 or 5), `unverified` on
   something the frames always show (hook, story, visual engagement,
   animation, cinematography, pacing), any dimension under 3, hook under 4,
   mean under 3.5, an open P0 or P1 finding (by the severity rules below), or
   a video that changed since analyze. With `--project` it writes production/qc/gate.json (the deliver
   gate of `video-production` requires it for the exact delivered file) and
   marks the scenes to repair `failed`.

**Severity** (rubric.md, "Severity"): the gate scores each finding P0, P1 or
P2 from its duration, frame area, salience, position (the first 30 s and
chapter openings count double) and repeats, and writes `p0`, `p1`, `p2` and a
`verdict` to gate.json. Act on each level:

- **P0** (clipped or overflowing text, content off frame, a factual error, an
  off-model mascot, black or frozen frames, audio dropouts, wrong resolution
  or fps): fix it. Fixed in code; it cannot be accepted or downgraded.
- **P1**: fix it before delivery, or accept it with a reason the reviewer can
  check (a deliberate held beat).
- **P2**: short mid-chapter findings. The film delivers as PASS-WITH-NOTES;
  fix them when a scene is reopened anyway. Above 2% of the runtime they all
  become P1. The score cap a rigid slide puts on animation and character (2)
  follows the slides' severity: waived while every rigid slide is P2, kept
  as soon as one blocks (and always in strict mode). gate.json lists the
  waived caps under `capsWaived`.

An evaluator finding written without a `kind` is read for one (`inferKind`):
clipped or cut-off text, off frame, off-model and a narration/caption
contradiction are P0 whatever severity the evaluator wrote, and a stated
duration ("about four seconds") is used as its span. On E01 this is what
turns qc-run3 from a pass into the FAIL its own notes describe (clipped
graph labels at 250 s, 2.5 m spoken vs 2.6 m on screen at 305 s).

`scene` applies the same levels, so a short mid-chapter hold is a note there
too. `VP_QC_GATE=strict` makes every finding blocking; `VP_QC_GATE=legacy`
restores the previous gate. The evaluation (Fable) is still required for
every gate, and the P2 list stays in the report.

`unverified` is allowed, with a reason, only for what cannot be inspected
here (sync without word timings, audio mix without stems, factual accuracy
without research notes). It is never a pass.

## Scene QC, before the render

```bash
node $CQC scene . s5                       # exit 1 unless the scene passes
node $CQC scene . s5 --accept "held beat on the punchline"   # a deliberate hold
```

`scene` measures one scene before any full render, with the same code and
the same `T` as `analyze`, so a scene that passes here does not fail there:

- **Frames**: the scene's range from `index.html` (`data-start`,
  `data-duration`) plus 1.2 s either side, so a hold that straddles a cut is
  caught. Default source: a draft range render (`render.sh --proxy`, 15 fps),
  the fastest measured; `--source snapshot` uses `hyperframes snapshot --at`
  (about 1 s a frame, much slower); `--video FILE` takes the frames from an
  existing render. The neighbouring scenes must be mounted in `index.html`:
  with an index cut down to one scene the padding renders black and reads as
  a hold at the edge, so `scene` refuses it before rendering
  (`VP_SCENE_NEIGHBOURS=off` for a designed gap).
- **Motion**: holds, ambient-only holds (only particles, grain or sparkle
  move over a still picture), rigid slides, camera-only moves and a
  mostly-static scene.
- **Framing**: `hyperframes check --range` sampled twice a second across the
  scene; text or a card leaving the canvas, clipped or overflowing text, a
  text box clipped by its container. A finding seen in one sample only is an
  entrance or exit passing the edge and is not a defect; an element parked
  wholly off frame is invisible and ignored. Title-safe margins are a note.
- **Output**: `production/qc/scenes/<id>.json` (findings with timestamps, the
  verdict, timings) keyed by the composition hash (the scene's composition
  file plus its timing on `index.html`), and a contact strip `<id>.png`.

`video-production`'s `scene <id> ok` refuses without a passing file whose
hash matches the scene as it is now. `--accept "reason"` clears a deliberate
held beat (hold, ambient hold, mostly static) and stays in the file for the
final reviewer; it never clears a rigid slide, a framing or a text defect
(mark a deliberate bleed in the source with `data-layout-allow-*`).
`VP_SCENE_QC=off` restores the old `ok` rule. The `check` motion rules
(`motion_frozen`, `sweep_static`) still run, but the cqc measures are the
gate: where they disagree, cqc decides.

## Repair the weak scenes, keep the rest

```bash
node $CQC scene . s3 && node $CQC scene . s7          # each fixed scene passes first
render.sh . --scenes s3,s7                            # final quality, only their ranges
node $CQC splice renders/final.mp4 renders/seg-s3.mp4@10 renders/seg-s7.mp4@30.9 --out renders/final.v2.mp4
node $CQC compare renders/final.mp4 renders/final.v2.mp4 --ranges 0-10,13.4-30.9   # identical: true
node $CQC analyze renders/final.v2.mp4 --out production/qc --scenes production/scenes.json \
  --ranges 10-13.4,30.9-34.7                           # + the other analyze flags as before
rm renders/seg-s3.mp4 renders/seg-s7.mp4
```

Fix the cause named in the finding (static title card: open on the subject in
motion; rigid slide: perform the character with `character-animation`;
camera-only: animate a layer; hold: cut or add a performance), keep the
scene's timing, then:

1. **Proxy tier** while fixing: `cqc scene` on a draft range render (10 fps,
   the measuring rate, so samples land on the same instants as the final's).
   Motion and timing only: text, thin lines and framing are judged by the
   framing check and on final-quality frames, never on a proxy. A hold or
   still share within the draft render's error of a threshold is reported as
   `borderline` and blocks, so a scene does not pass here and fail on the
   final.
2. **Final tier** for the cut: `render.sh --scenes` renders the repaired
   ranges at delivery quality into `renders/seg-<id>.mp4`; no project copy.
3. **splice** all segments in one streaming pass. Hyperframes renders are
   H.264 without B-frames and with identical parameter sets, so untouched
   frames are stream-copied and stay bit-identical; only the frames between
   a segment's end and the next keyframe of the old cut are re-encoded, with
   encoder settings proven to give the same parameter sets. Any other input
   falls back to one decode and one encode (`overlay`, CRF 12), also
   streaming. `CQC_SPLICE=reencode` forces that, `CQC_SPLICE=legacy` the old
   single filter graph. The result says which `method` ran.
4. **compare** proves the untouched ranges: `identical: true` (PSNR infinite)
   for copied frames.
5. **analyze --ranges** re-measures only the changed ranges plus 2 s either
   side, takes every other sample, cut and frame from the previous analyze
   (motion.json in `--out`), and writes a full review.json with the same
   findings a full analyze gives. The cut must keep its length; otherwise run
   a full analyze. Then the evaluation, scored afresh: do not re-score from
   memory.

## Thresholds

`T` in `cqc.mjs`, all on a 96x54 / 160x90 grey decode at 10 fps: still =
mean change under 0.25 %; a hold = 1.2 s still; a scene over 50 % still is
mostly static; camera-only = 92 % of the motion explained by one transform for
2.5 s (a slow move under 2 % change also gets a quarter-pixel shift search,
less 0.4 grey level of interpolation noise); rigid slide = over 91.5 % of
changed pixels explained by one shift (5-sample running median) for 0.8 s,
inside a local box; ambient-only = no 8x6 block changes over 2 %, at least
40 % of blocks change and the change has no common sign, for 1.2 s together
with still samples. Measurements cap scores; they never award them.

## Reuse and similarity (before and after the render)

- `node <SKILL_DIR>/reuse-check.mjs <project>` (before render, per scene):
  hand-written rig acting, chart builds, map maths and registry-block rebuilds,
  plus helper copies that are modified, never loaded or pasted into another
  file. An unmodified copy is fine (a render folder must be self-contained).
  P1 unless the scene's `components` has `custom: <reason>`;
  `VP_REUSE_CHECK=warn` makes everything a note. It never edits.
- `node <SKILL_DIR>/similar.mjs final.mp4 --scenes production/scenes.json
--into production/qc/REVIEW.json`: perceptual hashes of 5 interior frames
  per scene; two scenes at 0.93 or more are a P1 `similar` finding unless both
  declare the same `motif`. `VP_SIMILAR_CHECK=warn|off`.

## Project checks in the gate

`gate --project <dir>` also folds in three project-level checks, gated with the
review's findings (never written into review.json) and summarised under
`projectChecks` in gate.json: the licence ledger (`footage.mjs`
`checkLedger`: a used photo or clip without a ledger row, or with a changed
file, is P0), `reuse-check.mjs` (P1; notes are dropped) and `similar.mjs` on
the reviewed video (P1). Each keeps its own switch (`VP_LEDGER_CHECK`,
`VP_REUSE_CHECK`, `VP_SIMILAR_CHECK`); `VP_QC_GATE=legacy` skips all
three. There is no quota on authentic media.

## Check

`node --test cqc.test.mjs reuse-check.test.mjs similar.test.mjs` (synthetic film: a title hold, a rigid slide and a
deforming patch; scene fixtures generated by `fixtures/scene-fixtures.mjs`: a
frozen scene, a rigid sprite slide, a slow pan over a blurred plate, a
frame-wide particle layer, a hold straddling a cut; `CQC_BROWSER=1` adds the
`fixtures/card-drift` project, a card drifting off frame, through `check`). Gate
cases in `fixtures/gate-cases.json`: twenty 0.8 s holds over the 2% cap, one
case per P0 kind, single 1.0 s and 1.6 s mid-chapter holds (PASS-WITH-NOTES),
a hook hold, a chapter opening, accumulation, a short rigid slide (cap
waived) and a blocking one (cap kept), strict and legacy modes. The E01
review replays (with the qc-run3 scorecard for the runs that predate scoring):
qc-run1 FAIL (105 P1), qc-run2 and qc-run4 PASS-WITH-NOTES (two and one short
rigid slides, P2), qc-run3 FAIL (clipped text and a factual mismatch, P0; a
4 s no-acting hold, P1), qc-run5 FAIL (the s47 card off frame and the s37
off-model plate, P0), which matches what E01's repairs found.
