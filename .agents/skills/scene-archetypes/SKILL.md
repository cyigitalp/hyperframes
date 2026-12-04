---
name: scene-archetypes
description: Ten parameterised documentary scene shapes for HyperFrames - photo or footage push with annotation, specimen inspection, map or palaeogeography move, timeline sweep, data chart build, scale comparison, reconstruction reveal with evidence badge, mascot reaction beat, chapter card and cold-open hook - built on camera-frame.js, data-frame.js, map-frame.js and rig-frame.js, with seeded variation axes (camera path, layout, grade, annotation, transitions, pacing) so two uses never look alike. Channel-neutral; a channel passes its brand in. Load when building mid-chapter scenes from a plan whose scenes name an `archetype`, or to plan scenes that are not hero moments.
license: MIT
metadata:
  internal: true
---

# Scene archetypes

Most documentary scenes are one of a few shapes. Each shape here is one ES
module that lays out the scene and drives the existing engines; none has a
motion engine of its own. Hero moments (the hook, chapter openers, the final
reveal) stay custom: the library speeds up the middle, it does not direct.

| Archetype               | Shape                                                               | Engines                      |
| ----------------------- | ------------------------------------------------------------------- | ---------------------------- |
| `photo-push`            | plate in depth, camera move, one annotated detail, credit line      | camera-frame                 |
| `specimen`              | cut-out object on a plinth of light, details annotated, badge       | camera-frame                 |
| `map-move`              | world to region (or back, or drift), lit countries, pins, route     | map-frame, Natural Earth     |
| `timeline-sweep`        | time axis swept by a marker that lights each event                  | data-frame, camera-frame     |
| `data-chart`            | exact bar or line build, counted labels, source                     | data-frame                   |
| `scale-compare`         | things at true relative size on one baseline, counted sizes         | data-frame, camera-frame     |
| `reconstruction-reveal` | evidence with its badge, then the reconstruction, labelled as one   | camera-frame                 |
| `mascot-beat`           | cause appears, still beat, reaction (look, expression, take), blink | rig-frame, camera-frame      |
| `chapter-card`          | kicker, title, rule, subtitle over an optional plate                | camera-frame                 |
| `cold-open`             | frame 0 already moving, punch-in and impact on the hook             | camera-frame (shots, impact) |

Before reaching for an archetype, check the registry
(`visual-director/registry-catalog.md`): a block that already does the shot
wins. The order is registry, then a skill helper or archetype, then custom.

## Use

```bash
node <SKILL_DIR>/install.mjs <project>/lib/arc [--pip]   # copies modules + engines unmodified
node <SKILL_DIR>/install.mjs <project>/lib/arc --only chapter-card,data-chart   # just these
```

`--only <archetype,...>` copies `core.js`, `axes.js`, the named archetypes and
the engines they need (map-move: map-frame + countries-110m; data-chart,
timeline-sweep, scale-compare: data-frame; mascot-beat: rig-frame; all:
camera-frame and gsap-frame), so `creative-qc/reuse-check.mjs` finds no copy
that nothing loads. An engine can be named too (`--only chapter-card,data-frame`
for a counted subtitle). It leaves out `index.js` (which imports every
archetype) and keeps a project's own `gsap-frame.js` next to the install
folder or at its root. Without `--only`, everything is copied as before.

Load the classic engines in `index.html` (lib/gsap.min.js,
lib/arc/gsap-frame.js, `data-frame.js`, `map-frame.js`,
`countries-110m.js`), or from an ES module with a side-effect import
(`import "../lib/arc/data-frame.js";`), then per scene:

```html
<div id="root" data-composition-id="s3" data-width="1920" data-height="1080">
  <div id="s3-stage" class="clip" data-start="0" data-duration="4.2" data-track-index="0"></div>
</div>
<script type="module">
  import { scene } from "../lib/arc/index.js";
  import { BRAND } from "../brand.js"; // the channel's values, not this skill's
  const tl = gsap.timeline({ paused: true });
  scene(
    "map-move",
    { root: document.getElementById("s3-stage"), tl, duration: 4.2, seed: "ep1:s3", brand: BRAND },
    {
      focus: ["CAN"],
      pins: [{ at: [-115.57, 51.18], label: "Banff" }],
      route: [
        [-115.57, 51.18],
        [116.4, 39.9],
      ],
      title: "Bottled in Banff, sold in Beijing",
    },
  );
  window.__timelines["s3"] = tl;
</script>
```

`brand` is `{ colors: { bg, ink, paper, accent, accent2, muted }, fonts: {
display, heading, body } }` (CSS font stacks); anything left out falls back to
a neutral palette. The parameters of each archetype are documented at the top
of its module in `archetypes/`. `install.mjs --check` reports copies that
drifted; `creative-qc/reuse-check.mjs` flags modified copies.

### In an kit-style scene (`build(S)` frame functions)

```js
import "../lib/arc/data-frame.js"; // classic engine: sets HFDataFrame
import { kitScene } from "../lib/arc/index.js"; // or, with --only:
// import { inKit } from "../lib/arc/core.js";
// import { build as chart } from "../lib/arc/archetypes/data-chart.js";  inKit(S, chart, ctx, params)
export default function build(S) {
  const s = kitScene(S, "chapter-card", { axes, brand: ARC_BRAND, start: 0.5 }, params);
}
```

`kitScene` / `inKit` give the archetype a full-frame root on `S.stage` at
z-index `z` (default 40: above the kit's planes, z 1, 2, ..., below its
titles and chips, 50 and up), the timeline `window.__timelines[S.id]`,
`duration: S.dur - start`, seed `S.id`, and put its images on `S.loads` so
the kit's ready check waits for them. A build error (a bad option, a
missing `reconLabel`) puts a red error card on the frame and is thrown: the
kit's `mount` logs and renders on, and a half-built scene must not pass for a
finished one. `setup` takes `z` too (the stage's z-index, default 40).

Footage: HyperFrames frames a `<video>` only when its tag is written in the
composition HTML; one made by a script renders blank, so `media(..., {
video: true })` with a path throws. Write the tag in the HTML (in a kit project, e.g. a
`scenes/<id>.media.html` fragment, which the project's generator script inserts into the
scene's stage; a timed, muted `<video id data-start data-duration>`) and
pass the element as the plate:
`kitScene(S, "photo-push", ctx, { src: S.stage.querySelector("video") })`
(cold-open the same). The archetype moves that element into its camera
plane, so it pushes and drifts like a photo; the ready list does not wait
on it (HyperFrames frames it). Rendered: a testsrc clip as a photo-push
plate plays and moves with the push. Neither the adapter nor `install.mjs`
writes stage HTML, so the fragment itself stays the kit's job.

### Element handles and the camera option

Every archetype returns its context `s` with named handles in `s.parts`
(listed at the top of each module: e.g. chapter-card `{ wrap, scrim,
kicker, title, rule, subtitle, number, plate, plateLayer }`, data-chart
`{ ticks, bars, values, labels, band, line, tag, title, source }`): restyle
those, never `s.overlay.children[i]`. `s.parts.annotations` and
`s.parts.sources` list what `annotate` and `sourceLine` made.

Every archetype takes `camera` (in its params, or in ctx): `{ move, amount,
travel, keys, focus, profile, rampIn, rampOut, plate }`, a move name, or `false`
(locked off). `keys` are the scene's own camera-frame keys and replace the
move; `move` overrides the axis; `amount` scales the move's signature (amount
1 = the old fixed magnitude), `travel` adds a centred truck (45 px each way
per unit); `profile: "eased"` restores the old shape (one inOut ease over the
scene). `plate: "busy"` (or `"soft"`) gives a busy aerial or a soft
upscale 1.8x the default move (`PLATE_GAIN`): on those the default reads as
a hold. `runCamera` keeps one camera track per scene: a second call replaces
the move. `s.cam` records `{ move, amount, travel, keys, track, fit, dz }`.

### Timing hooks (follow the narration)

- `chapter-card`: `at: { kicker, title, rule, subtitle }`; `shadow`; `scrim`
  (default with a plate: a soft dark pool behind the type); `kickerBelow`;
  `count: { to, from, at, dur, decimals, format }` counts the number in the
  subtitle (`"{n} years ago"`; needs data-frame.js).
- `data-chart`: `data[i].at` (a bar starts to grow, a line reaches a point);
  `prefix` (`"~"`), `suffix`; `max` (fixed axis); `band: { from, to, label, at }`.
  Ticks are exact at `decimals` (no "13%" for 12.5): the old niceMax/4 pick
  when it is exact, else the smallest nice step that is.
- `timeline-sweep`: `events[i].t` (s, the sweep passes the event then),
  `events[i].side` or `side: "above" | "below"`, `ends: false`, `faint`;
  the value is the primary type (display face, `valueSize` 44). Hooks:
  `s.parts.X(value)`, `s.parts.y`, `s.parts.timeOf(value)` place a bracket
  or an image on `s.parts.layer`.
- `scale-compare`: `items[i].at`, `decimals`, `prefix`, `suffix`, `text`;
  `orient: "length"` lays a thing along the baseline with a length bracket
  and its value on it; the layout axis is honoured (split: items left, title
  right); labels 40 px (`labelSize`). A value shows its own number from the
  first frame it is visible, never 0.
- `map-move`: `flight: { at, dur }`, `pins[i].t`, `routeAt`, `titleAt`,
  `land: false` + `base: { src, x, y, w, h }` (a palaeo map raster in the
  camera group), `pulse`, `regionZoom` (> 1 frames the region tighter) and
  `regionPad` (padding round the region, default 0.22). The flight cruises:
  short sine ramps and a constant speed between, never one inOut ease whose
  slow ends read as holds; the creep then starts at its own speed. After the flight the camera keeps creeping (zoom
  and a slow pan, duration-aware; `camera: { amount: 0 }` stops it).
  `HFMap.cameraFor` frames at least 8% of the short side, so a single pin
  with no `focus` no longer zooms to 1/EPS.
- `photo-push`: `titleAt`; `credit` may be a list `[{ text, start, end }]`.
- `reconstruction-reveal`: `order: "reconstruction-first"`; `evidence` and
  `reconstruction` may be an image src, an Element (an animated rig, a
  canvas) or a function `(wrapper, s) => void`. The recreation badge stays
  while the reconstruction is on screen.
- `sourceLine(s, text, { start, end })`: credits that change mid-scene swap
  in place; lines shown at the same time stack upwards; 900 px wide at most.
- `annotate(s, { ..., plane })`: `plane: true` (the archetype's subject
  plane), a plane element or a depth attaches the annotation to a camera
  plane, so it stays on its target while the camera moves.
- `specimen`: overlays on the subject plane go on `s.parts.subjectPlane` at
  `s.parts.box` coordinates (a scale bar, a ghost outline, a bracket); they
  move with the specimen. `onSubject: true` puts every detail there.

## Camera calibration

The default camera is calibrated against creative-qc, not guessed. Method:
one archetype scene per amount, `npx hyperframes@0.9.97 render -q draft -f 10`
at 1920x1080, then creative-qc's `measureMotion` (96x54 grey, 10 fps) on
each scene. A move passes when it leaves no hold of 1.05 s or more (the
draft guard band: still diff x1.2, hold 1.2 s - 0.15 s), no ambient-only run
(no 8x6 block changing over 2%, the binding test for a slow camera) of
1.05 s or more, and a still share under 0.47. Plate: E01 IMG-06 (a soft
painted plate, the hardest case) at depth 1400, layout centered.

Minimum amount (old fixed magnitude = 1) that passes, cruise profile:

| Move           | 8 s  | 15 s | Fails just below                            |
| -------------- | ---- | ---- | ------------------------------------------- |
| push           | 2.5  | > 4  | 2 at 8 s: ambient 6.0 s                     |
| pull           | 2.5  | > 4  | 2 at 8 s; 4 at 15 s: ambient 2.0 s          |
| drift          | 3    | 6    | 2.5 at 8 s: ambient 2.0 s; 5 at 15 s        |
| orbit          | 1.25 | 2.5  | 1 at 8 s: ambient 1.2 s; 2 at 15 s          |
| rack           | > 3  |      | the blur is ambient, not motion             |
| map drift      | 5    | 10   | 4 at 8 s: hold 1.8 s; 8 at 15 s: hold 2.6 s |
| map push creep | <= 3 |      | after a 2.6 s flight (3 passes: hold 0.5 s) |

Findings: the need is a screen speed (about 26-30 px/s of image motion on
IMG-06), so a 15 s scene needs about 1.9x the 8 s amount. A push big
enough for that alone (amount 4 and more at 15 s) is a zoom, not a camera
move, so push, pull and rack keep amount 2 and add lateral travel for the
rest; the two add in quadrature, not linearly (push 2 + travel 1.35 at 8 s
still failed: ambient 4.1 s).

So the default (`cameraPlan`) is `CAMERA_RATE[move]` x cruise length x
`CAMERA_MARGIN` (1.25): rates per second of cruise push 0.342, pull 0.274,
drift 0.411, orbit 0.171, rack 0.342, map creep 0.7; push, pull and rack stop at
`SIGNATURE_MAX` 2 and add travel. The rack pulls focus only in its last
second (aperture 3, blur from 0.6 s before), so the blur never reads as a
hold. Defaults rendered and passing (longest ambient run, 8 s / 15 s): push
0.7 / 0.7, pull 0.3 / 0.4, drift 0.5 / 0.6, orbit 0.7 / 0.6, rack 0.7 / 0.7;
holds 0.4 s at most; creative-qc's camera-only flag never fired (rigid
share 0.2-0.3). Coverage: `runCamera` pre-dollies a plate (up to z 200) so
a long move never shows its edge, and scales the move down only if it
still would (`s.cam.fit`; photo-push and specimen fit 0.75-1).

map-move creeps after its flight (a drift: over the whole scene) with a
slow pan towards the pins (60 x amount px) and a zoom of 6% per unit; the
pan does the work, so it reads as a camera, not a zoom. The default is cut
down only as far as keeps the pins and the focus centre 80 px inside the
frame (Canada + a Banff pin: 6.4 at 8 s, 9.6 at 15 s). Rendered defaults
(longest hold / ambient run): drift 8 s 0.1 / 0.1, drift 15 s 0.6 / 0.5,
push 8 s 0.5 / 0.6, push 15 s 0.5 / 0.6. On a dark brand the unlit map is
too low in contrast to register any move (amounts 1-10 all held 2.6 s
before the countries lit), so a drift lights its countries from the first
frame.

Graphic archetypes (data-chart, timeline-sweep, scale-compare) keep their
content inside the frame (`s.keep`), which holds the camera to fit
0.05-0.25 of the plan: about the old fixed size. What the fit takes away
comes back as lateral travel where that still fits (the kept boxes stay in
frame), so the camera does not hold; the main motion still comes from the
timing hooks (bars, the sweep, the counts on narration words).

`annotate()` callouts keep their label 48 px inside the frame (the leader
shortens, or turns to the other side). `sourceLine()` carries a soft dark
halo so it reads on a bright photo. Each scene's stage is hidden outside its
own time range (kit projects stack every scene on one page; `hideOutside:
false` in ctx keeps the old behaviour).

## Variation axes

| Axis            | Values                                     |
| --------------- | ------------------------------------------ |
| `camera`        | push, drift, orbit, rack, pull, lock       |
| `layout`        | thirds-left, thirds-right, centered, split |
| `grade`         | neutral, warm, cool, dusk, archival        |
| `annotation`    | callout, bracket, underline, chip, none    |
| `transitionIn`  | cut, fade, push, wipe, blur                |
| `transitionOut` | cut, fade, push, wipe, blur                |
| `pacing`        | calm, standard, brisk                      |

Each archetype narrows some axes to the values that suit it (`axes.js`).
Declare axes in `scenes.json` (`"axes": { "camera": "push" }`) where the story
needs a value; the rest are seeded from `seed` (episode + scene id), so two
uses of one archetype differ without hand work. `planAxes(scenes)` resolves a
whole plan and keeps adjacent uses of one archetype on different camera paths.
`lock` is a valid camera: deliberate stillness stays possible.
`layout` frames plates too (`plateBox`: whole, cropped into the right or left
part, or a left panel), so declare `layout: centered` when the subject of a
photo must stay whole in frame.

## Rules (enforced by plan-check and creative-qc)

- Every scene names an `archetype` and its `axes`, or `custom: <reason>`.
- No archetype above 25% of the runtime.
- No two adjacent scenes with the same archetype and camera path, unless both
  declare the same `motif` (a deliberate repeat).
- `similar.mjs` flags two rendered scenes at 0.93 perceptual similarity or
  more as P1 unless they share a `motif`.
- A reconstruction is always labelled on screen (`reconLabel` is required);
  map borders come from Natural Earth, palaeo shapes only from a cited
  reconstruction passed in as data; the mascot beat's default reactions do not speak; `silent: true` (a channel whose character never talks) refuses a talk preset.

## Check

`node --test scene-archetypes.test.mjs` (happy-dom + gsap: every
archetype builds, fills `s.parts` and camera keys; the camera plan, option
and replacement; the kit adapter and its error card; the timing hooks;
`install --only`); in a project, `npx hyperframes lint`
and `check`, then `creative-qc/reuse-check.mjs`.
