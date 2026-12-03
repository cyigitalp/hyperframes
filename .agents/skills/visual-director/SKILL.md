---
name: visual-director
description: Decide, scene by scene, how a video shows its story - authentic photos and archive for real events, places, people, companies and products, AI images, 2D characters, 3D, motion graphics or a mix - with licensed media, layered photo scenes (animated subjects, annotations, environmental effects), visual metaphor and comedy, one art direction, and honest labels on recreations. Load when planning scenes.json or the look of a video, when a scene needs real-world evidence or licensed photos, or when a plan reads as a slideshow of code-built graphics. Ships plan-check.mjs (plan lint, including declared components and scene archetypes), photo-search.mjs (commercially cleared photo and footage search with credits), footage.mjs (footage download, frame-accurate transcode, trim, licence ledger and credits) and registry-catalog (registry blocks by documentary scene type).
license: MIT
metadata:
  internal: true
---

# Visual director

Choose each scene's medium from what the viewer must believe at that beat,
not from what is quick to build. No quotas: the story decides the mix.

## Per scene, decide

1. **Evidence** (`evidence` in scenes.json):
   - `authentic`: the video says something real happened, exists or looks a
     certain way (an event, a place, a person, a company, a product). Show
     real evidence: a licensed photo, footage, an archive document, a
     screenshot. A made-up graphic of a real thing is not evidence.
   - `recreation`: nothing real can be shown (a past moment no camera caught,
     a process inside a machine). Generate or build it and **say so on
     screen** (`label`: "AI recreation", "Illustration", "Reconstruction").
     Never generate a real person's likeness.
   - `illustrative`: a metaphor, a joke, an idea; anything goes.
   - `data`: a number or a place; `data-animation`, `map-animation` with the
     source on screen.
2. **Treatment**: photo, cut-out collage, 2D character, 3D, motion graphics,
   map, chart, footage, or a combination. Strongest scenes combine a real
   photo plate with things that move on it.
3. **What moves** and why: the subject (cut out with `background-removal`
   and performed with `character-animation`), annotations that draw on,
   the environment (steam, dust, light, weather, water), and a motivated
   camera (`cinematography`). A still photo with only a zoom is the weakest
   option, not the default.
4. **The idea**: a visual metaphor, an exaggeration, a contrast of scale or
   a gag. Plan a visual turn every 20-30 s (`gag` in the scene).

## A layered photo scene

Real photo plate (clean background) → cut-out subject on its own plane →
environmental effect (steam, dust, particles) → animated annotations (ink
arrows, tags, labels, circles) → a character or prop that interacts with the
photo → camera with parallax across those depths → a credit line. The
`photo-mix` demo in `.github/workflows/fixtures/creative/` is this recipe.

## Finding real media

```bash
node <SKILL_DIR>/photo-search.mjs search "espresso crema" --source all --min-width 1600 > cands.json
node <SKILL_DIR>/photo-search.mjs get cands.json 2 --project <project> --key espresso
```

`search` queries Openverse (commercial licences only), Wikimedia Commons
(licence from each file's metadata) and NASA's image library (public domain;
NASA must not appear to endorse). It drops anything not cleared for
commercial use (NC, ND, editorial, all rights reserved, non-free). `get`
downloads to `assets/photos/<key>`, appends `CREDITS.md` and registers the
asset with `production.mjs`. Look at a candidate before using it; check it
shows what the narration claims. Also free: `/media-use` asset search, Poly
Haven (CC0 3D, `polyhaven-assets`). `get` also writes the photo's row in
production/licences.json (see Footage). AI images are made by the owner in ChatGPT
from the video-production image manifest (`images.mjs`): only for what can't
be found, and labeled when it shows a real thing. Higgsfield is off unless the
owner authorised it.

## Footage

Real moving footage (living relatives and analogues, fossil sites, museum
specimens, landscapes, public-domain science footage) is one of the media a
scene can use, chosen per scene with photos, AI imagery and custom animation
for narrative relevance, scientific accuracy and visual quality. There is no
quota for any medium. When a scene calls for footage, search at planning,
when scenes.json is written, never after scenes are built.

```bash
node <SKILL_DIR>/photo-search.mjs search "dragonfly" --media video --source all > clips.json
node <SKILL_DIR>/footage.mjs get clips.json 0 --project <project> --key dragonfly
node <SKILL_DIR>/footage.mjs trim --project <project> --key dragonfly --from 12.4 --to 17.9 [--crop 1000:562:0:260]
node <SKILL_DIR>/footage.mjs derive --project <project> --key dragonfly --file assets/footage/dragonfly_cut.png --changes "cut out from a frame"
node <SKILL_DIR>/footage.mjs credits --project <project>
node <SKILL_DIR>/footage.mjs check --project <project>      # delivery check
```

- Sources, in order (`sources/`): Wikimedia Commons (`filetype:video`, licence
  from each file's metadata), NASA (public domain, no endorsement, logos
  rejected), NPS (`NPS_API_KEY`; only NPS-credited items), Internet Archive
  (only items with an explicit PD/CC mark), Pexels (`PEXELS_API_KEY`) and
  Pixabay (`PIXABAY_API_KEY`). A source without its key reports "not
  configured"; a blocked or failing source reports an error; neither stops
  the search. NOAA and USGS have no usable public footage search API: find
  their footage through Commons or by hand, and use it only when the item
  page says public domain and credits no third party.
- Every request carries a descriptive User-Agent; set `DTD_COMMONS_CONTACT`
  (a channel contact address or URL, never a personal one) so Wikimedia can
  reach the operator. 429 and 503 answers are retried with exponential
  backoff, honouring Retry-After.
- Licence allow-list (`sources/licence.mjs`): public domain (incl. PD mark and
  US federal works), CC0, CC BY, CC BY-SA, the Pexels licence and the Pixabay
  content licence. NC, ND, editorial-only, all-rights-reserved and unlabelled
  items are rejected. Each item records its obligations: CC BY and CC BY-SA
  need attribution and a licence link; CC BY-SA also needs the share-alike
  note (the adapted clip is shared under the same licence where required).
- Licence preference (Deep Time Dispatch policy): search results come back
  ordered public domain and CC0, then CC BY, then Pexels/Pixabay, then CC BY-SA
  (relevance order kept within each group). Take CC BY-SA only when no
  equally relevant PD, CC0 or CC BY item exists and every obligation can be
  met; record how with `footage.mjs share-alike --project DIR --key KEY --how
"..."`. Until that record exists, `check` blocks (P0) a used CC BY-SA clip.
- `get` downloads to `assets/footage/<key>.src.<ext>` and records the ledger
  row (source page, licence, author, retrieval date, sha256). `trim` cuts the
  used range plus 0.5 s handles into `assets/footage/<key>.mp4`: H.264
  1920x1080, 30 fps, a keyframe every 15 frames (all-intra up to 4 s), so a
  seek lands on the exact frame. Place it with `data-media-start` = the
  `mediaStart` it prints, `muted playsinline`, and `data-provenance="authentic"`.
  The `<video>` tag must be written in the composition's HTML: HyperFrames
  only frames videos it finds there, so a video a scene script creates renders
  blank. `--crop W:H:X:Y` (source pixels) picks the region before the fit;
  `trim` warns when a non-16:9 source would be cut or barred, or the picture
  enlarged. `--changes` records what was done (default "trimmed and
  re-encoded", or "trimmed, cropped and re-encoded"), and the credit line says
  exactly that: add "graded" only when the clip was graded.
- Judge candidates by their `poster` (a still Commons renders from each
  clip) before downloading any: a plain download from upload.wikimedia.org is
  often answered 429, and a file fetched outside `get` is not in the ledger.
- A file made from a recorded item (a cut-out, a still, a graded copy) is
  recorded with `derive`, in the same row, with its hash and the change.
- `credits` regenerates the footage section of `CREDITS.md` and
  production/description-credits.txt (the description's attribution block)
  from the ledger. `check` fails (P0) when the project uses a file under
  `assets/footage/` or `assets/photos/` (an HTML attribute or CSS `url()` in
  index.html or a composition, or a path literal in a `compositions/` or
  `scenes/` script such as `S.img("assets/photos/x.jpg")`), or any
  `data-provenance="authentic"` media, without a ledger row, or when the
  file's hash changed. The gate calls
  `checkLedger(project)` from `footage.mjs`; `DTD_LEDGER_CHECK=off` reports
  without failing.
- Relevance first: a clip must show what the narration says. A search for
  "dragonfly" also returns NASA's Dragonfly rotorcraft; a wrong-subject clip
  is never used.

### Labels: "Living today"

Footage or a photo of a living relative or analogue (a modern dragonfly for
Meganeura, a horsetail for Calamites) carries a small "Living today" tag in
the annotation style (Inter, the channel's chip) the first time it appears in
a sequence, so the viewer does not take it for the extinct animal or plant.
Reconstructions keep their existing label ("Reconstruction", "AI
recreation"). Fossils, specimens and sites need no tag beyond their caption.

## Art direction

One `look` for the film in scenes.json (or `## Look` in direction.md):
palette (3-5 colours), type, texture and grain, light, lens, and how photos
are graded to sit together (`/media-use` grades). Every scene follows it;
variety comes from scale, framing and medium, not from new styles.

## scenes.json fields

```json
{
  "look": {
    "palette": ["#2a170c", "#ffd24a", "#fff8ea"],
    "type": "heavy grotesk",
    "texture": "paper grain",
    "light": "warm key"
  },
  "scenes": [
    {
      "id": "s1_hook",
      "start": 0,
      "end": 3.2,
      "hook": "steam swerves into Pip's face",
      "evidence": "authentic",
      "treatment": "photo-mix",
      "gag": "steam to the face",
      "layers": [
        {
          "kind": "photo",
          "subject": "espresso",
          "provenance": "authentic",
          "source": "find",
          "licence": "CC0",
          "credit": "Rachel Michetti"
        },
        { "kind": "effect", "subject": "steam", "provenance": "built", "motion": "rising wisps" },
        { "kind": "character", "subject": "Pip", "provenance": "built" }
      ],
      "camera": { "move": "push-in", "shot": "close", "motivation": "the word 'smell'" },
      "character": {
        "rig": "pip",
        "actions": [
          { "preset": "walk", "start": 0 },
          { "preset": "take", "start": 2.1, "kind": "jolt" }
        ]
      }
    }
  ]
}
```

`provenance` is `authentic`, `ai` or `built`; `real: true` on an AI layer of
a real thing requires a `label`; `hold: true` with a reason allows a still beat.

An AI layer names the image it uses (`"image": "IMG-02"`, plus `use`: how
this scene uses it) from a top-level `images` map, one entry per image the
owner will generate in ChatGPT:

```json
"images": {
  "IMG-02": {
    "title": "Cambrian seafloor",
    "prompt": "A Cambrian seafloor at dawn, three trilobites crawling over rippled sand ...",
    "aspect": "16:9",
    "minLongEdge": 1536,
    "composition": "wide plate, horizon in the upper third, empty foreground for the character",
    "accuracy": ["Cambrian life only: no fish, no flowering plants"],
    "references": ["IMG-01", "assets/photos/trilobite-fossil.jpg"],
    "character": "Trilo",
    "transparent": false
  }
}
```

One image can serve several scenes (crop, grade, camera); `images.mjs
manifest` refuses unused, duplicate or thin entries and recreations without
`accuracy`. A layer with `"generator": "higgsfield"` is left out of the
manifest and needs the owner's Higgsfield authorisation.

## Reuse and archetypes

Each scene adds `components` and `archetype`:

```json
{ "id": "s11_map", "components": ["archetype:map-move", "map-frame:fly"],
  "archetype": "map-move", "axes": { "camera": "push" } },
{ "id": "s01_hook", "components": ["custom: one-off hero hook staged for this film"],
  "archetype": "custom: hero hook" }
```

Look up the registry before building: `registry-catalog.md` maps each
documentary scene type (map, timeline, data chart, title / part card, lower
third, transitions, scale comparison, specimen, reconstruction, atmosphere,
mascot, cold open) to the blocks and components that serve it
(`registry-catalog.json` has every entry; refresh with
`node <SKILL_DIR>/registry-catalog.mjs`). Order: registry, then a skill frame helper or a
`scene-archetypes` module, then custom with a one-line reason. Axes left out
are seeded per scene, so two uses of one archetype differ; `motif` on two
scenes declares a deliberate repeat.

## Check the plan

`node <SKILL_DIR>/plan-check.mjs production/scenes.json --direction production/direction.md`
fails a title-card hook, a late start, authentic claims without authentic
media, unlabeled recreations, AI likenesses of real people, unlicensed or
non-commercial media, scenes where nothing moves, and characters that only
slide; it warns on missing evidence types, unmotivated camera moves,
repetition, mostly code-built films, too few gags and a missing look.
It also fails a scene with no `components` or `archetype` (or a `custom`
without a reason), an unknown block or archetype, one archetype over 25% of
the runtime, and two adjacent scenes with the same archetype and camera path
(unless both declare the same `motif`). `DTD_REUSE_CHECK=warn|off` and
`DTD_ARCHETYPE_CHECK=warn|off` make those notes or skip them.
Fix errors before building; weigh warnings against the story.
