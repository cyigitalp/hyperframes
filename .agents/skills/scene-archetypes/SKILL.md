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
```

Load the classic engines in `index.html` (`lib/gsap.min.js`,
`lib/arc/gsap-frame.js`, `data-frame.js`, `map-frame.js`,
`countries-110m.js`), then per scene:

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
      focus: ["CAN", "CHN"],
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
  reconstruction passed in as data; the mascot beat is silent (no talk preset).

## Check

`node --test scene-archetypes.test.mjs`; in a project, `npx hyperframes lint`
and `check`, then `creative-qc/reuse-check.mjs`.
