---
name: character-animation
description: "Perform layered 2D characters in HyperFrames with rig-frame.js - walk, run, talk with lip sync, blink, look, expressions, gestures, reach and hold props, hops, squash and stretch, follow-through and comedic takes - as reusable presets with timing, intensity and direction, deterministic under any seek; cut-out rigs built from sliced part images (cutout.mjs) and silent acting actions (acting.js: enter, react, point and explain, compare scale, think, exit, breath, eye life, key poses). Load when a scene has a character, mascot, host or cut-out figure that must act, or when a character would otherwise slide across the frame as one still picture. Ships rig-frame.js, acting.js, cutout.mjs, the original character Pip and the cut-out test dummy Probe."
license: MIT
metadata:
  internal: true
---

# Character animation

A character that moves as one picture is not animated. `rig-frame.js` builds
a character from parts with joint pivots (SVG art or photo cut-out pieces)
and performs it with a stack of preset clips. Every pose is a pure function
of `t`: no clock, no state between frames, so any seek order gives the same
frame.

```js
import * as R from "./rig-frame.js";
import { pip } from "./characters/pip.js";

const rig = R.createRig(pip(), { place: { x: 160, y: 980, scale: 0.9 } })
  .add(R.walk({ start: 0, steps: 4, stepDur: 0.45, stride: 120, dir: 1 }))
  .add(R.blink({ start: 0, end: 8, seed: 3 }))
  .add(R.expression({ start: 0, emotion: "smug" }))
  .add(
    R.talk({
      words: [
        ["Hi!", 2.1, 2.4],
        ["I'm", 2.5, 2.7],
        ["Pip.", 2.7, 3.1],
      ],
    }),
  )
  .add(R.gesture({ start: 2.2, type: "wave", side: "R" }))
  .add(R.take({ start: 4.1, kind: "double-take", dir: -1 }))
  .follow("tuft", "head", { gain: 1.5 });
const view = R.mountRig(svgElement, rig, { idPrefix: "pip" });
HFGsapFrame.addRenderTrack(tl, (t) => view.apply(t), { start: sceneStart, duration });
```

Copy `rig-frame.js` and `characters/` next to the composition (or into
`lib/`) and import them from a `type="module"` script; resolve the root
timeline's `buildReady` promise after `mountRig`.

**Reuse rule.** Character acting goes through this engine: look for a
registry block first (`lottie-character-walk`), then `rig-frame.js` presets
(or the `scene-archetypes` `mascot-beat`), and only then custom tweens with a
reason in the scene's `components`. Copy `rig-frame.js` unmodified and import
it: `creative-qc/reuse-check.mjs` flags hand-tweened limbs, blinks, walk
cycles and mouths, a copy nothing imports, a modified copy, and rig
functions re-implemented in another file (`rig2d.js`).

## Presets

All take `start` (s) and most take `intensity`, `dir` (1 right, -1 left) or
`side` (`"L"`/`"R"`). They layer: a walk, a blink, a look, an expression and a
gesture run at once on different parts.

| Preset       | What it does                                                                                  |
| ------------ | --------------------------------------------------------------------------------------------- |
| `walk`/`run` | contact-passing cycle, hip bob, counter-swinging arms, travel and facing; `steps`, `stride`   |
| `talk`       | visemes per word from `[[word, t0, t1], ...]` (narration timings), nods on `emphasis` words   |
| `blink`      | seeded natural blinks between `start` and `end`, plus forced blinks `at: [t]`                 |
| `look`       | eyes lead, head follows (`dx`, `dy` in -1..1), blinks on a big turn                           |
| `expression` | `EMOTIONS`: neutral, happy, sad, angry, surprised, worried, smug; crossfades                  |
| `gesture`    | wave, point, present, shrug, fist-pump with anticipation and overshoot; `hold`                |
| `reach`      | two-bone IK to a stage `target`, `hold`, return; `propMatrix()` makes a prop ride in the hand |
| `hop`        | crouch (anticipation), stretch, arc, squash on landing                                        |
| `squash`     | elastic squash-and-stretch on any part                                                        |
| `take`       | comedic reactions: `double-take`, `jolt`, `deflate`                                           |
| `follow`     | rig method: hair, tails, antennae lag behind their driver (spring, follow-through)            |

`perform(rig, scene.character.actions)` builds the same stack from
`scenes.json`, e.g. `[{ "preset": "walk", "start": 0, "steps": 4 }, ...]`.

## Timing and acting

- **Motivate every action from the beat**: talk from the word timings,
  gestures on stressed words, takes on the reveal. A reaction lands 3-6
  frames after its cause.
- **Anticipate, act, settle.** The presets do this; do not cut a preset short.
- **One read at a time**: one big action plus small ones (blink, look,
  breath). Two big actions at once read as noise.
- **Comedy is timing**: a still beat before a take, a take faster than the
  setup, a hold after it.
- Face the action: `dir` follows where the character goes or what it reacts
  to (the camera side of the thing it saw, across cuts too).

## Your own characters

A spec is `{ size: [w, h], ground: [x, y], parts: [...] }`. Each part has
`id`, `parent`, `pivot: [x, y]` (its joint, in the shared canvas), `z`, and
`art`: an SVG string drawn in place, or a photo cut-out piece
`{ href, x, y, width, height, clip: [[x, y], ...] }`. Mouths use
`variants: { rest, smile, open, wide, round, mbp, fv, teeth, frown, smirk }`.
`roles` maps preset roles (`head`, `torso`, `upperArmR`, `handR`, `lidL`,
`mouth`, ...) to your part ids, so the presets work on any rig with those
joints; a missing role is skipped. Use `characters/pip.js` as the template.

For a real photo of a person or animal, cut it out with `background-removal`
(`cutout.sh`), split it into pieces along the joints (clip polygons) and
pivot the pieces; never animate a real person to say or do something they did
not.

A custom action is a clip `{ start, end, fn(u, rig) => ({ role: { r, x, y, sx, sy } }) }`
(`u` = seconds since start); `channel` makes later clips in that channel
replace it, `priority` decides which clip wins a part, `post(pose, rig, u)`
runs after mixing (IK).

## Cut-out rigs (image parts)

A part can be an image instead of SVG art: `image: { href, box: [x, y, w, h] }`
places the picture in the shared canvas, and `variants` may be images too
(`{ smile: { href, box } }`) for expression mouths, open/closed/wide eyes and
hand shapes. `createRig` converts such a spec through `cutoutSpec()`; vector
parts (Pip) are untouched. Pivots, parents, z order, roles and every preset
work the same way.

`cutout.mjs` turns slice output into that spec:

```bash
node <SKILL_DIR>/cutout.mjs check   pivots.json                 # validate only
node <SKILL_DIR>/cutout.mjs convert pivots.json --out rig.js --href-base characters/probe/parts
```

`pivots.json` (`hf-cutout/1`) lists one entry per slice, in SHEET pixels, so a
slicer only writes `name`, `file` and `bbox`; pivots, parents and z are set by
hand once:

```json
{ "format": "hf-cutout/1", "name": "probe", "version": "1.0.0",
  "canvas": [400, 640], "ground": [200, 630], "pupilRange": 7,
  "parts": [
    { "name": "torso", "file": "parts/torso.png", "bbox": [198, 24, 182, 178],
      "pivot": [289, 193], "parent": "hips", "z": 3, "place": [109, 223] },
    { "name": "mouth", "variant": "smile", "file": "parts/mouth-smile.png", ... } ] }
```

- `place` = where the bbox's top-left sits in the assembled character (a pose
  sheet lays parts out apart); without it the sheet is already assembled.
- Entries sharing a `name` with a `variant` become variants of one part; the
  first gives pivot, parent and z.
- A part without `file` is an invisible joint; parts with `parent: null` hang
  from an automatic `body` group at `ground`.
- Errors: missing files, a PNG whose size differs from its bbox, duplicates,
  unknown parents, parent cycles, pivots outside their part (beyond `--slack`,
  default 4 px). Non-standard names are warned about (map them in `roles` or
  drive them with `rig.follow`).
- `--out x.js` writes an ES module, so the composition imports the rig and
  never fetches at render time. Decode the part images before resolving
  `buildReady` (see `.github/workflows/fixtures/creative/acting/index.html`).

**Standard part names** (what the presets drive; `STANDARD_PARTS` in
cutout.mjs): `body`, `hips`, `torso`, `head` (pivot at the neck), `eyeL`/`eyeR`
(variants `open`, `closed`, `wide`), optional `pupilL`/`pupilR`, `lidL`/`lidR`,
`browL`/`browR`, `mouth` (expression variants `rest`, `smile`, `laugh`,
`surprise`, `frown`, `think`), `upperArm`/`foreArm`/`hand` + `L`/`R` (hand
variants `open`, `point`), `thigh`/`shin`/`foot` + `L`/`R`. L is screen left.
Accessories (antenna, hat brim, scarf) follow the head with `rig.follow`.

A channel's own mascot (its art, pivots and pose library) lives in that
channel's private kit, versioned, and is staged into the project, never
copied into this repo. The channel's profile (see
`video-production/channels/README.md`) names the kit (`characterKit`: private
repo, pinned rig version, and `pathEnv`, the variable holding the checkout's
path).

`characters/probe/` is the test dummy for this path: `make_probe.py` draws
plain geometric parts, lays them out on a sheet and writes the slice output;
`probe.rig.json` is the converted spec; `poses.json` is an example pose library.

## Acting presets (acting.js)

```js
import * as A from "./acting.js";
A.act(rig, [
  { action: "enter", start: 0.2, from: "left" },
  { action: "react-surprise", start: 2.0, dir: 1, after: "happy" },
  { action: "point-and-explain", start: 3.7, dir: 1, hold: 1.5, beats: [0.3, 0.9] },
  { action: "scale-compare", start: 6.3, order: "shrink" },
  { action: "thinking", start: 8.9, side: "R" },
  { action: "exit", start: 11.6, dir: -1 },
  { action: "idle-breath", start: 0, end: 13.5 },
  { action: "eyes", start: 0, end: 13.5, seed: 3 },
]);
```

| Action              | Performance                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| `enter`             | waits off stage, steps in already moving, brakes; the upper body carries on and settles        |
| `exit`              | eyes look off, weight shifts back (anticipation), accelerates away; stays off stage            |
| `react-surprise`    | 3-frame dip, jolt and stretch, brows and eyes pop, arms flare (forearms late), bounce, `after` |
| `point-and-explain` | eyes find the target, arm pulls back then strikes; `beats` give chops, nods, brow lifts        |
| `scale-compare`     | hands wide, eyes check each hand, then squeezed small with a lean in (`order: "grow"` flips)   |
| `thinking`          | hand to chin (IK), head tilt, eyes up and searching across, two finger taps                    |
| `idle-breath`       | ~1% chest rise, head and shoulders a beat late, slow weight shift: holds only                  |
| `eyes`              | seeded blinks (lids or open/closed variants, pupils hidden) and small saccades                 |
| `emote`             | silent expressions: neutral, happy, laugh, surprise, thinking, worried, sad                    |
| `pose`              | `strikePose`: a key pose from a pose library, with anticipation, overshoot and overlap         |

All take `start`, `speed` (1.5 = 50% faster), `intensity` and the action's own
timing (`hold`, `dur`, `beats`). Mouth and eye shapes resolve against the
variants the rig has (`surprise` falls back to Pip's `round`), so the same
script performs Pip and a cut-out rig.

**Pose library** (`hf-poses/1`): named key poses from the pose sheet, as
channels per standard part relative to rest:
`{ "format": "hf-poses/1", "rig": "name@version", "poses": { "point-right": { "upperArmR": { "r": -84 }, "handR": { "v": "point" } } } }`.
Strike one with `{ action: "pose", pose: "point-right", library, hold: 1 }`.

## Acting guidance

- **Anticipation**: every big move starts with a small one the other way
  (2-4 frames: a dip before a jolt, a pull-back before a point, a weight shift
  before an exit).
- **Overlap**: parts arrive at different times, parent first: shoulder, then
  elbow (~0.04-0.06 s), then hand; the head lags the torso; eyes LEAD the
  head by ~0.08 s. A pose that changes all at once reads as a swap.
- **Settle**: arrivals overshoot and settle with a damped bounce (`settle()`),
  the body keeps going a little after travel stops.
- **Secondary motion**: accessories follow (`rig.follow`), hands flick after
  arms stop, breath during holds. Secondary motion supports a performance; it
  never replaces one, and a still, held pose is a valid choice (`idle-breath`
  is subtle on purpose: never raise it to satisfy a motion metric).
- **Eyes and blinks**: blink every 2-5 s (seeded), on big head turns, at the
  start of a new thought and on a cut in; never mid-surprise (the eyes pop
  instead). Pupils dart 2-3 times a second while thinking, hold on a target
  while pointing, and come back to camera to "explain" to the viewer.
- **Silent characters** (a channel's profile says when its character is one): no `talk`, no lip-sync, no
  speaking-mouth cycles. The face carries expression only (`emote`); body
  language, timing and the eyes carry the meaning. `A.act` refuses `talk`.

## Check

`node --test rig-frame.test.mjs cutout.test.mjs acting.test.mjs`. The acting
demo (`.github/workflows/fixtures/creative/acting/`, Probe and Pip) is staged
with `stage.sh acting`. In the render, `creative-qc` flags any
element that moves as one rigid picture (`rigid-slide`); a performing rig
does not trigger it.
