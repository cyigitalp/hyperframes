---
name: video-production
description: Produce a finished animated YouTube video end to end from an approved idea, without stops - research, script, direct ElevenLabs narration (channel voice presets, cached takes), an AI image manifest the owner fulfils in ChatGPT, mixed-media visuals, animation, sound, render, QC, then MP4, thumbnail, title and SEO description. Load when the owner approves a video idea or says make, produce or finish a video or episode, to ingest images the owner sends back, or to resume an interrupted production. Picks the tools per scene, keeps resumable checkpoints and per-provider budgets (production.mjs); Higgsfield stays off unless the owner authorises it.
license: MIT
metadata:
  internal: true
---

# Autonomous video production

The owner approves an idea. You deliver a finished, playable video. In
between you make every creative and technical decision yourself; the owner
does not pick tools, approve scenes or watch intermediate stages.

## Stop for the owner only when

1. **Spend is not authorised**: a paid call that `spend --check` refuses.
   Ask once with the estimate and what it buys; keep building everything
   that doesn't need it while you wait. Higgsfield is off: never call it,
   and never as a fallback, unless the owner authorised its use and budget.
2. **A voice needs approval**: the project has no channel preset for the
   narrator, or a new character speaks. Ask once with the voice name and its
   free preview link (`narration.mjs voices`); keep building meanwhile.
3. **AI images**: as soon as the plan and script are locked, write the
   manifest and send production/image-manifest.md (with the reference files
   it lists) to the coordinator in the same turn, once. Keep building
   everything that doesn't need them; ingest what comes back.
4. **A technical blocker has no workaround** in `tools.md` ("When a tool is
   unavailable").
5. **A creative decision is genuinely open**: the facts change the story the
   owner approved, or two directions differ in what the video is about. Taste
   is not open: decide.

Everything else, including style, voice, music, tools and scene order, is
yours. Report once, at delivery.

## Start or resume

```bash
node <SKILL_DIR>/production.mjs init <project> --title "<working title>" --credits <ElevenLabs credits> [--channel <slug>]
node <SKILL_DIR>/production.mjs status <project>
```

`status` names the stage to resume (`next`), any file that changed since its
stage finished (`stale`), later stages to re-confirm (`recheck`) and scenes
to repair, and which AI images are still missing with the scenes waiting
for them. Always run it first in a new session: never redo a `done` stage,
an `ok` scene or a registered asset. After each stage, `done <project>
<stage> <its files>` checkpoints it. The budget is the ElevenLabs credits the
owner approved with the idea (about one per character on eleven_v4); if none
was given, ask for it once together with `narration.mjs estimate`, before
the first paid call. `--channel` names a channel profile (its approved
narrator and kit), kept in that channel's own kit and found through
`VP_CHANNELS_DIR` (see `channels/README.md`); a video for no channel has none.
The engine carries no channel's identity: palette, fonts, mascot, narrator,
storytelling, humour and thumbnail rules come from the channel's profile and
kit, never from these skills' defaults.

Production files live in `<project>/production/`; the HyperFrames project is
`<project>` itself (`npx hyperframes init`).

**Record timings.** Run `start <project> <stage>` when work on a stage begins
(`done` closes it), `wait <project> start|end --why owner|permission|external|render-queue`
around any wait, and `event <project> render-end --ms N --frames N --fps N`
after a render (`render.sh` logs its own). Everything lands in the
append-only `production/events.jsonl`; `time <project>` prints the per-stage
table (active time, reopens, waits by reason, renders, repairs).
`VP_TELEMETRY=off` disables logging.

## Tracks: work side by side

Five tracks run in parallel, each with a status in state
(`track <project> <narration|images|footage|sound|scenes> <pending|running|ready|blocked> [--why]`;
`tracks <project>` and `status` show them, with the scenes buildable now and
what the others wait for). `images.mjs` keeps the images track itself.

1. Plan and script locked: `images.mjs manifest` and the image request to the
   coordinator in the same turn; then narration.
2. While images are out, build the scenes that need none: charts, maps,
   timelines, chapter cards, footage scenes. Tell the coordinator which
   scenes are blocked and on what.
3. Narration timing locked (words.json): sound starts - score selection, the
   SFX pass, the ambience bed. The final mix waits for picture lock (`edit`).
4. An image or footage item arrives: build the scenes it unblocks.

A scene cannot be marked `built` or `ok` while an AI image or footage item it
uses (`image` or `footage` on a layer, `source: "footage"` assets) is not
ready, and never on a placeholder: no stand-in images, no placeholder
generators, no `data-placeholder` elements, no path containing "placeholder".
A scene waits; other work goes on. `VP_TRACKS=serial` restores the old
order and rules.

## Skills per stage

Load these as the stage needs them; each is the source of truth for its tool.

- `visual-director` at **direction**: evidence and medium per scene, licensed
  photos (`photo-search.mjs`), the look; `plan-check.mjs` must report 0 errors
  before **narration**.
- Footage is an option at **direction**, not a quota: each scene uses the
  medium that serves it best (real footage, authentic photographs, AI imagery
  or custom animation), judged on narrative relevance, scientific accuracy and
  visual quality. When a scene calls for footage, search while scenes.json is
  planned (`photo-search.mjs search --media video`, then `footage.mjs
get`/`trim`), never after scenes are built. Living relatives and analogues
  carry a "Living today" tag the first time they appear; reconstructions keep
  their label (visual-director "Labels").
- `character-animation` for any scene with a character (`rig-frame.js`
  presets, never a still slid across the frame); `cinematography` for camera,
  depth and parallax (`camera-frame.js`); `background-removal` for cut-outs.
- `creative-qc` at **qc**: `cqc.mjs analyze` on the render, the evaluation,
  `cqc.mjs gate --project`; repair the scenes it names.
- `tools.md` for everything else (Three.js, Poly Haven, data, maps, sound,
  and Higgsfield when the owner switched it on).

Reuse before building: `asset <key>` for media, installed registry blocks and
earlier scenes' rigs, characters and camera tracks for components.

**Reuse rule (components).** Every scene in `scenes.json` declares
`components` (`block:data-chart`, `rig-frame:pip`, `data-frame:bar`,
`archetype:map-move`...) or `custom: <reason>`, and names an `archetype`
(`scene-archetypes`, with `axes`) or `custom: <reason>`; `plan-check.mjs`
refuses undeclared scenes. Look in this order:

1. **Registry** block or component (`visual-director/registry-catalog.md`:
   scene type -> blocks; install with `npx hyperframes add <name>`, channel
   look via the kit's style layer).
2. **Skill frame helper** or archetype: `rig-frame.js`, `data-frame.js`,
   `map-frame.js`, `camera-frame.js`, or a `scene-archetypes` module built on
   them. Copy helpers into the project unmodified (`scene-archetypes/install.mjs`).
3. **Custom**, with a one-line reason in the scene's `components`.

Hero moments (hook, chapter openers, final reveal) stay custom, and so do
humorous or gag-driven scenes whose joke is their own layout: archetypes lost
blind reviews there in the benchmark. Use an archetype only where the scene is
at least as good with it; visual quality, humour and storytelling come before
code size and reuse. Before
render, `creative-qc/reuse-check.mjs <project>` flags hand-written rig, chart,
map and block work and modified helper copies (P1 unless the scene's custom
reason is present). `VP_REUSE_CHECK=warn` and `VP_ARCHETYPE_CHECK=warn` turn
both into notes for plans written before these fields.

## Narration (ElevenLabs, direct)

`narration.mjs` calls the ElevenLabs API itself. Authentication is the
environment's network secret for `api.elevenlabs.io` (or `ELEVENLABS_API_KEY`
where a session has one): never ask for a key, print one, write one to a file
or paste one in chat. Listings are free; only `generate` spends.

```bash
node <SKILL_DIR>/narration.mjs models --model eleven_v4     # free: available? which settings it takes
node <SKILL_DIR>/narration.mjs voice <project> --channel <slug>   # profile from VP_CHANNELS_DIR
node <SKILL_DIR>/narration.mjs voice <project> --role pip --voice-id <id> --name <name>   # pending until approved
node <SKILL_DIR>/narration.mjs estimate <project> production/script.md   # or lines.json for several voices
node <SKILL_DIR>/narration.mjs generate <project> production/script.md
```

- The narrator is locked in production/voices.json: from the channel
  preset, else a voice the owner approved (`--approved "their words"`).
  A locked voice, model or setting never changes without the owner's
  permission; a channel preset is that channel's only, never a default
  elsewhere, and is not edited without the owner.
- Each new speaking character gets a voice proposal and waits for approval;
  `generate` makes the approved lines and reports the pending ones (exit 6).
- Settings the model reports unsupported (eleven_v4: `style`,
  `use_speaker_boost`) stay in the preset but are not sent; `generate` lists
  them under `dropped`. No other model is picked without the owner.
- Takes are cached by text, voice, model and settings: re-running costs
  nothing, an edited line is the only new take. Never regenerate an approved
  take to "improve" it.
- `generate` writes assets/narration.mp3, production/words.json
  (`[[word, start, end], ...]` from ElevenLabs' alignment) and
  production/narration.json (lines, voices, start times). Narration comes
  before scene timing: no scene is `ok` until the narration stage is done.
- ElevenLabs refused or unreachable (exit 7) is a blocker to report, never a
  reason to switch provider.

## AI images (made by the owner in ChatGPT)

Claude researches, writes, directs, sources authentic media, animates, edits,
mixes, renders and checks; the owner generates the AI imagery in ChatGPT. At
**direction**, put every AI image the story genuinely needs in a top-level
`images` map in scenes.json and point each AI layer at one with `image`
(details in `visual-director`). Reuse one image across scenes (crop, grade,
camera, cut-outs) before asking for another.

```bash
node <SKILL_DIR>/images.mjs manifest <project>            # production/image-manifest.md + .json
node <SKILL_DIR>/images.mjs ingest <project> <files or folder> [--as IMG-02,IMG-05]
node <SKILL_DIR>/images.mjs reject <project> IMG-05 --why "five legs, needs six"
node <SKILL_DIR>/images.mjs manifest <project> --missing  # only what is still needed
node <SKILL_DIR>/images.mjs status <project>
```

- `manifest` refuses AI layers without an image, unused, duplicate or thin
  requests, recreations without accuracy requirements and reference loops.
  Each entry has an id, file name, full prompt (look, composition, format,
  accuracy, character references, no stray text), aspect ratio, minimum size
  and the scenes it serves, ordered so references come first.
- Each prompt carries a framing block so the image arrives ready for its
  layout: aspect, subject position on a thirds grid, a clear area for
  annotations, camera height and the planned camera move. Give an image (or
  its layer or scene) `framing: {subject, clear, height, move}`; `subject`
  and `clear` take `upper-left`, `upper-right`, `lower-left`, `lower-right`,
  `left`, `right`, `center`, `top`, `bottom` (or plain words). Without
  `move`/`height`, the scenes' `camera` fills them in.
- Send the image-manifest.md once, right after plan and script lock, then go
  on with narration, authentic sourcing, scenes that need no AI image and
  sound (Tracks, above).
- When images arrive (uploads have no names), look at each one, `ingest`
  with `--as` for the ones the name doesn't identify, and check it against
  its prompt and accuracy list; `reject` a wrong one and send
  image-manifest-missing.md. `ingest` checks type, size, orientation,
  aspect (crop warning), transparency and duplicates, stores the file under
  `assets/ai/` and reports the scenes it unblocks. Resume from `status`;
  nothing finished is redone.
- A scene waiting for an image is not built (`built` and `ok` are refused),
  the assets stage cannot finish and `deliver` refuses while any is missing.
  Never build against a placeholder or substitute a generic illustration.

## Roles

Fable 5.2 does creative direction, planning and the final evaluation; Opus
5.5 does research, script, assets, animation, editing, rendering and fixes.
When this session's Agent tool accepts `model: "fable"`, run `direction` and
the evaluation in `qc` as a Fable subagent; otherwise do them here. The
handoff is files only, never the conversation:

- **To Fable (direction)**: brief.md, research.md, script.md, `tools.md` and
  the `visual-director` skill. It returns direction.md (look, tone, music,
  camera language) and scenes.json: per scene `id`, narration line range,
  `hook` (first scene), `evidence`, treatment, `layers` with provenance and
  licence, `camera` with its motivation, `character.actions`, `gag`,
  transition in.
- **To Fable (evaluation)**: script.md, scenes.json, `production/qc/`
  (review.json and its sheets) and `creative-qc/rubric.md`. It returns
  production/qc/eval.json: scores with timestamped evidence, decisions on
  the measured findings and new findings, each with a scene and one fix.

Fable never sees a score it is asked to confirm; it scores from the sheets.

## Stages

| Stage     | Do                                                                                                                                                                                                                                          | Output in `production/`             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| brief     | the approved idea, audience, target length, budget                                                                                                                                                                                          | brief.md                            |
| research  | verify every claim the video makes with WebSearch; two sources for anything surprising; drop what can't be sourced                                                                                                                          | research.md (claim → source URL)    |
| script    | American English, spoken rhythm, a hook that lands in the first 1–3 s, a joke or turn every 20–30 s, ~150 words a minute; only sourced claims                                                                                               | script.md                           |
| direction | creative direction and the scene plan (Fable, above) with `visual-director`; `plan-check.mjs scenes.json` 0 errors; `images.mjs manifest` and the request, same turn                                                                        | direction.md, scenes.json, manifest |
| narration | `narration.mjs voice`, `estimate`, `generate` (ElevenLabs direct, cached takes, word timings from its alignment)                                                                                                                            | `assets/narration.mp3`, words.json  |
| assets    | per asset in scenes.json: `asset <key>` first (exit 0 = reuse), else find or build it and register it; AI images only through `images.mjs ingest`                                                                                           | files under `assets/`, `CREDITS.md` |
| scenes    | per scene once its images and footage are ready (image-free scenes first), timed to its narration words and mounted on `index.html` at its time; `scene <id> built`, `npx hyperframes check`, `cqc.mjs scene . <id>`, then `ok` or `failed` | `compositions/*.html`, qc/scenes/   |
| edit      | master timeline, transitions (`motion-doctrine`, registry); final mix of the music and SFX prepared on the sound track (`sound-effects`)                                                                                                    | `index.html`, mix files             |
| render    | `render.sh <project>` (renders from light per-scene slices so all workers run, 54% faster on E01; delivery quality, logs to events.jsonl); `--proxy` for timing checks, `RENDER_MODE=legacy` for the old call                               | `renders/final.mp4`                 |
| qc        | `check`, `sfx.sh check --render`, `cqc.mjs analyze`, the evaluation (Fable, above), `cqc.mjs gate --project`; repair until it passes                                                                                                        | qc/review.json, qc/gate.json        |
| deliver   | thumbnail, title, description, `production.mjs deliver` must exit 0                                                                                                                                                                         | delivery.json                       |

## Scene QC before ok

A scene is `ok` only with a passing `production/qc/scenes/<id>.json` for the
composition as it is now (`creative-qc`: `cqc.mjs scene <project> <id>`):
the same hold, slide and camera measures as the final QC on a draft range
render of the scene plus 1.2 s either side, and the framing check across its
range. Mount each scene on `index.html` at its narration time as you build
it; editing the composition or its timing needs a new scene QC. A deliberate
held beat takes `--accept "reason"` (shown to the final reviewer); framing
and text defects cannot be accepted. `VP_SCENE_QC=off` restores the old rule.

## Repair, don't rebuild

A failed check or the creative QC gate names scenes (`gate --project` marks
them `failed`). For each: fix only that composition, `check` it, pass
`cqc.mjs scene` on it (a draft range render: the proxy tier, motion and
timing only), mark it `ok`. If the timeline did not change, render all
repaired ranges at final quality in one batch (`render.sh <project> --scenes
s3,s7`, no project copies), `cqc.mjs splice` them into the cut in one pass,
`compare` to prove the other scenes are untouched (`identical: true`), delete
the segment files, and `cqc.mjs analyze --ranges` the changed scenes; otherwise
re-run `edit` and `render` and a full analyze. Then the evaluation and the
gate on the new file, scored afresh (creative-qc, "Repair the weak scenes").
Never regenerate an asset that `asset <key>` reports `ok`; a generated asset
that is wrong gets one corrected prompt, and its cost is booked again. After
three failed attempts on one scene, replace its approach with a cheaper tool
from `tools.md` rather than retrying.

Repair what a viewer would notice: visual, factual and technical defects (P0
and P1). Do not spend extra render and QC loops on P2 notes or on improving a
measure that already passes.

## Standards that gate delivery

`deliver` refuses a video without a passing production/qc/gate.json for that
exact file: verdict PASS or PASS-WITH-NOTES (only P2 notes left), never FAIL.
A successful render is not a creative pass.

- Hook on screen and in the voice within 3 s; no logo or title card first.
- Every scene moves with intent: a camera move, a reveal or a cut on the
  narration; no static slides, no idle wobble.
- Mixed media chosen per beat, not code-only graphics: real evidence for
  real things, labeled recreations, characters that act, a motivated camera.
- Narration is the clock: scene and cue times come from its word timings.
- The narrator is the channel preset's approved voice, or for a video
  without one a voice the owner approved for it; no voice is a default
  across channels, and none changes without the owner's permission.
- Music sits at least 6 LU under the narration and SFX never mask a word
  (`sfx.sh check` measures both).
- Thumbnail: 1280×720, at most three words, readable at phone size, built as
  a HyperFrames composition and saved with `snapshot`.
- Title under 70 characters for search; description with a two-line
  summary, chapters from scene times, sources from research.md and every
  credit `CREDITS.md` asks for; footage and photo attribution comes from
  production/description-credits.txt (`footage.mjs credits`, generated from
  production/licences.json). A used asset without a ledger row blocks
  delivery (`footage.mjs check`).

## Delivery

`<project>/production/delivery.json`:

```json
{
  "video": "renders/final.mp4",
  "thumbnail": "renders/thumbnail.png",
  "thumbnailText": "Two Words",
  "title": "...",
  "description": "..."
}
```

`node <SKILL_DIR>/production.mjs deliver <project>` checks files, the
channel's rules (its profile's `rules`, e.g. `thumbnailMaxWords`) and that
every stage and scene is done. Then give the
owner the MP4, thumbnail, title and description in one short message, with
credits spent per provider.
