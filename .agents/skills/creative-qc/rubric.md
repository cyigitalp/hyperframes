# Creative QC rubric

Score what is on screen, not what the plan intended. Channel rules (a thumbnail word
limit, whether the channel uses humour or a character) come from the channel's
profile; a dimension the channel does not use (no humour, no character) is
`"n/a"` with the reason. 3 = acceptable for
publishing, 4 = good, 5 = memorable. A score of 4 or 5 needs two timestamped
pieces of evidence; any score needs one.

| Dimension         | 1                                                  | 3                                               | 5                                                                    |
| ----------------- | -------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------- |
| hook              | title or logo card, nothing moves                  | subject on screen by 1 s, but a generic image   | a question, a surprise or a gag in motion at frame 0                 |
| story             | facts in a list                                    | a clear line, beats follow                      | setup, turn and payoff; each scene needs the one before              |
| visual-engagement | one medium, repeated layouts                       | some real media, some variety                   | authentic photos, cut-outs, 3D, graphics chosen per beat, no repeats |
| animation         | slides and fades                                   | layered motion with eases                       | every element moves with weight, anticipation and follow-through     |
| character         | a still picture moved around                       | some body motion, one expression                | acting: looks, expressions, gestures and reactions timed to beats    |
| cinematography    | none, or motion with no reason                     | motivated moves, some depth                     | shot sizes vary, parallax and focus direct the eye, seamless cuts    |
| humor             | none                                               | one visual joke                                 | a turn every 20-30 s that lands on timing                            |
| pacing            | dead holds or frantic cutting                      | steady rhythm                                   | rhythm follows the narration; tension and release                    |
| sync              | visuals ignore the words                           | cuts near the beats                             | every key word has its visual event                                  |
| audio-mix         | music masks words, clipping                        | words clear, music under                        | SFX land on frames, music shapes the beats                           |
| factual           | an unsourced or wrong claim on screen              | claims sourced, AI recreations unlabeled in one | every claim sourced; recreations labeled                             |
| thumbnail         | over the channel's word limit, or unreadable small | readable, generic                               | one idea, within the channel's word limit, readable at phone size    |

## eval.json

```json
{
  "evaluator": "creative director, from contact.png, hook.png and motion sheets",
  "dimensions": {
    "hook": {
      "score": 4,
      "evidence": [
        { "t": 0, "note": "..." },
        { "t": 0.4, "note": "..." }
      ]
    },
    "story": {
      "score": 3,
      "notes": "...",
      "evidence": [{ "t": 3.2, "note": "..." }],
      "scenes": ["s4"]
    },
    "sync": { "score": "unverified", "notes": "no word timings" }
  },
  "findings": [
    {
      "match": { "kind": "hold", "scene": "s9" },
      "status": "accepted",
      "reason": "deliberate end card"
    }
  ],
  "add": [
    { "t": 12.4, "scene": "s5", "kind": "clipped-text", "problem": "...", "fix": "..." },
    { "t": 40.1, "scene": "s9", "kind": "hold", "duration": 4, "problem": "...", "fix": "..." }
  ]
}
```

- `scenes` on a low score names the scenes that caused it; they go on the
  repair list.
- A measured finding can be `fixed`, `false-positive` or `accepted` with a
  `reason`; a P0 cannot be accepted.
- Add what only an eye can see as new findings: a joke that does not land,
  a wrong fact, an off-model character, an unlabeled AI recreation, a
  mismatched voice. Every finding has a time, a scene, the problem and one
  concrete fix, plus a `kind` when one fits (`clipped-text`, `off-frame`,
  `factual`, `off-model`, `black-frame`, `frozen-frame`, `audio-dropout`,
  `format`, `hold`, `rigid-slide`, `camera-only`) and a `duration` in seconds
  for anything that lasts. The gate sets the level from these, not from a
  `severity` you write. A finding without a kind is read for one: text that
  says clipped or cut-off labels, off frame, off-model, or narration
  contradicting a caption is P0, and "about four seconds" is a 4 s duration.
- Technical (encode, resolution, loudness numbers) and creative findings stay
  separate: a clean encode is not a creative score.

## Severity

The gate (`cqc.mjs gate`) gives every finding a level from evidence, not
taste. Measures and thresholds are unchanged; only the response differs.

| Level | What                                                                                                                                                                                                                                                                            | Response                                                          |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| P0    | `kind` is `clipped-text`, `off-frame`, `factual`, `off-model`, `black-frame`, `frozen-frame`, `audio-dropout` or `format` (wrong resolution or fps), or a measured P0 (flat or motionless first second, thumbnail over three words)                                             | blocks delivery; never accepted, never downgraded (fixed in code) |
| P1    | a hold, ambient-only hold, mostly-static scene or rigid slide in the first 30 s or the first 5 s of a chapter; any finding over 3 s; a finding of 2 weighted s or more; three of one kind in one scene; a creative score under 3; a finding with no duration keeps its severity | fix before delivery (or `accepted` with a reason)                 |
| P2    | short findings (under 2 weighted s) mid-chapter, where narration carries the moment                                                                                                                                                                                             | logged in gate.json, fixed when cheap; the film can deliver       |

- **Inputs**: duration (`span`, or the measured span), area (`area`, 0-1 share
  of the frame: under a quarter weighs less), salience (`salience:
"background"`, and camera-only, weigh half), position (hook and chapter
  openings count double), accumulation (each repeat of a kind in a scene
  adds half).
- **Cap**: open P2 findings may total 2% of the runtime (12 s on a 10-minute
  film). Above it every P2 becomes P1: many small faults make a sluggish film.
- **Chapters**: `--chapters 0,95,210`, or `chapter: true` on scenes.json
  entries.
- **Verdict**: FAIL with any open P0 or P1 or any other gate problem;
  PASS-WITH-NOTES with only P2 left; PASS with nothing open. Delivery accepts
  PASS and PASS-WITH-NOTES. gate.json lists `p0`, `p1`, `p2` with the reason
  for each level (`why`).
- Evaluator findings should carry `kind` (one of the P0 kinds when it is one),
  `span` `[t0, t1]` and, where it applies, `area` and `salience`.
- `VP_QC_GATE=strict` makes every open finding blocking;
  `VP_QC_GATE=legacy` restores the gate before severity levels.
