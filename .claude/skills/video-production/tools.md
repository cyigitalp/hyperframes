# Tool selection

Pick per scene from what the shot must show, then load only the skills in the
"Load" column for the tools you picked. Each row is a summary; the skill named
is the source of truth for how to use it. Paid calls go through
`production.mjs spend` first: ElevenLabs credits by default, Higgsfield
credits only after the owner switched it on (`budget --provider higgsfield`).

| Tool                 | Best for                                                                                                   | Limits                                                                                 | Load                                                      | Cost |
| -------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---- |
| HyperFrames          | every scene, the master timeline, render, check                                                            | the render contract (`/hyperframes`)                                                   | `/hyperframes`, `/hyperframes-cli`                        | free |
| Registry blocks      | named visuals: transitions, titles, kinetic type, captions, lower thirds, grain                            | edit the installed source, don't rebuild                                               | `/hyperframes-registry`                                   | free |
| GSAP                 | all timing, eases, camera moves, text and layer motion                                                     | one paused root timeline                                                               | `gsap-hyperframes` (+ one `gsap-*` skill if needed)       | free |
| Three.js             | cinematic 3D: objects, products, globes, depth, real camera moves                                          | heavy scenes slow the render; keep polycount low                                       | `gsap-hyperframes`; style post from `lemo-opuscar-styles` | free |
| Poly Haven           | real 3D props, PBR materials, HDRI light for Three.js                                                      | CC0; sandbox can't reach it (CI fetches and caches)                                    | `polyhaven-assets`                                        | free |
| PixelFX              | pixel-art, dithering, retro and game looks                                                                 | a look, not a whole film                                                               | `gsap-hyperframes` (`pixelfx-frame.js`)                   | free |
| Lemo-Opuscar         | one named film style for the whole video; CRT, tape, DOF, bloom post                                       | style guides are fetched per film, never committed                                     | `lemo-opuscar-styles`                                     | free |
| Data animation       | exact numbers: races, line reveals, counters, comparisons                                                  | needs a dataset with a source                                                          | `data-animation`                                          | free |
| Map animation        | places, borders, routes, fly-to between global and local                                                   | Natural Earth countries only, no street maps                                           | `map-animation`                                           | free |
| Rembg                | cutouts of real photos or AI images for parallax and collage                                               | u2net only (licence); stills, not video                                                | `background-removal`                                      | free |
| Earshot              | whooshes, hits, risers, foley, ambience, comedic sounds; loudness and sync check                           | no music; listen models off                                                            | `sound-effects`                                           | free |
| ElevenLabs narration | every voice: narrator and characters, eleven_v4, word timings from the alignment                           | approved voices only; takes cached; generated once                                     | `narration.mjs` (SKILL.md "Narration")                    | paid |
| AI images (ChatGPT)  | an image that can't be found: a scene, a character, a stylised plate, a reference sheet                    | the owner makes them from the manifest; must not fake a real person, event or document | `images.mjs` (SKILL.md "AI images")                       | free |
| Higgsfield image     | off by default; only with the owner's authorisation for images                                             | must not fake a real person, event or document                                         | `generate_image`                                          | paid |
| Higgsfield video     | off by default; a short live or character shot motion graphics can't sell, when the owner authorised video | 5–10 s clips; most expensive item, use for key beats only                              | `generate_video`                                          | paid |
| Higgsfield narration | off by default and never a fallback: `generate_audio` (`text2speech_v2`, `elevenlabs`) only if authorised  | generated once, then never altered                                                     | —                                                         | paid |
| Higgsfield music     | off by default; a bed when no free track fits (`suno_music`, instrumental), when authorised                | 15–360 s                                                                               | —                                                         | paid |
| Real photography     | authentic people, places, objects, archive moments                                                         | licence must allow commercial use; credit what asks for it                             | `visual-director` (`photo-search.mjs`), `/media-use`      | free |
| Character rigs       | characters that walk, talk, emote, gesture, react and hold props                                           | 2D layered rigs; real people only from their own footage                               | `character-animation` (`rig-frame.js`)                    | free |
| Virtual camera       | dolly, track, push-in, parallax, rack focus, shake across layered planes or Three.js                       | needs layers at depths to read as space                                                | `cinematography` (`camera-frame.js`)                      | free |
| Creative QC          | scoring the render, finding weak scenes, partial re-render and splice                                      | ffmpeg; evaluation needs someone to look at the sheets                                 | `creative-qc` (`cqc.mjs`)                                 | free |
| Transcribe           | word timings from the narration for timing and captions                                                    | local                                                                                  | `npx hyperframes transcribe`                              | free |

Price narration with `narration.mjs estimate` (free; cached takes cost 0).
Higgsfield stays off until the owner authorises its use and a budget in
their own words; then it is enabled for those uses only:

```bash
node <SKILL_DIR>/production.mjs budget <project> 12 --provider higgsfield --uses video --note "owner: one 5 s clip for the hook, up to 12 credits"
node <SKILL_DIR>/production.mjs spend <project> 6 --provider higgsfield --use video --what "hook clip"   # exit 5 while off
```

When it is on, price each call with `estimate_image_cost`,
`estimate_video_cost` or `estimate_audio_cost` and check `balance` once per
production. It is never an automatic fallback for ElevenLabs or for missing
ChatGPT images. Never use the paid `remove_background` when Rembg can do it.

## Picking per scene

Ask what the beat must make the viewer believe, and take the cheapest tool
that sells it:

- **A fact that happened or a real thing**: real photography or archive
  (`photo-search.mjs`), cut out with Rembg, layered with moving annotations
  and effects under a motivated camera, or a map or chart when the fact is a
  place or a number. A generated image of a real thing is labeled.
- **A number**: data animation. **A place or a route**: map animation.
- **An idea, a mechanism, a "what if"**: Three.js with Poly Haven props and
  light, or motion graphics from registry blocks.
- **A character, a joke, a scene no camera caught**: a rig performance
  (`character-animation`; a ChatGPT image from the manifest cut into rig parts
  when the look needs it), Higgsfield video only if the owner authorised it.
- **Texture and era**: a Lemo-Opuscar style or PixelFX look across the film,
  not per scene.

Combine freely: a ChatGPT plate behind a Rembg cutout of a real fossil photo
with a data overlay is one scene. No fixed ratio of AI to authentic media:
pick per beat. Do not use a tool because it is available; most videos need
four to six of these, not all of them.

## When a tool is unavailable

| Failure                                                  | Do instead                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Poly Haven blocked (sandbox)                             | push the branch and let CI fetch, or use primitives with a procedural material; never stall                                                                                                                                                                                                                                                        |
| ElevenLabs refused, unreachable or over budget           | report it (exit 7 or 3) and keep building what needs no timing; local `npx hyperframes tts` only as a scratch voice for draft timing, never shipped; never Higgsfield instead                                                                                                                                                                      |
| AI images not back yet                                   | build the scenes, narration, sound and authentic media that don't need them; `tracks` lists who waits; never a generic stand-in or placeholder                                                                                                                                                                                                     |
| Higgsfield off (the default)                             | real photography, ChatGPT images, Three.js or motion graphics; ask the owner only if a beat truly needs it                                                                                                                                                                                                                                         |
| Hugging Face blocked                                     | nothing here needs it; don't pick a tool that does                                                                                                                                                                                                                                                                                                 |
| A render or check crash                                  | `/hyperframes-cli` recovery; mark the scene `failed` with the error and move on                                                                                                                                                                                                                                                                    |
| A render is slow, or a page is "not ready after 45000ms" | `render.sh` already uses cores-1 workers and 240 s page-ready and protocol timeouts (a long film page loads in every worker). Keep the default browser: chrome-headless-shell (`RENDER_BROWSER=headless-shell`) stalled on E01's page. Side-by-side chunk renders are not faster on this machine (measured), so do not split renders to gain speed |
| A licence unclear                                        | don't use the asset; find another                                                                                                                                                                                                                                                                                                                  |
