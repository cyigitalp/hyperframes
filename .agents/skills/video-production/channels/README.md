# Channel profiles

The production engine serves several channels and ships no channel's profile.
Each channel keeps its profile in its own (usually private) kit, as
`channels/<slug>.json`, and a session points the engine at it:

```bash
export VP_CHANNELS_DIR=/path/to/<channel>-kit/channels   # several folders: separate with ':'
node <SKILL_DIR>/production.mjs init <project> --channel <slug>
node <SKILL_DIR>/narration.mjs voice <project> --channel <slug>
```

`narration.mjs` looks in the folders of `VP_CHANNELS_DIR` first, then in this
folder. A profile holds what is specific to one channel, for example:

```json
{
  "channel": "Channel name",
  "voices": {
    "narrator": {
      "provider": "elevenlabs",
      "name": "…",
      "voiceId": "…",
      "model": "eleven_v4",
      "settings": { "stability": 0.5, "similarity_boost": 0.8 },
      "approved": { "by": "owner", "at": "YYYY-MM-DD", "note": "…" }
    }
  },
  "characterKit": { "repo": "…", "character": "…", "version": "…", "pathEnv": "…" },
  "notes": []
}
```

Visual identity (palette, fonts, logo, mascot), storytelling and humour,
thumbnail rules and editorial preferences also live in the channel's kit, in
whatever form it keeps them; shared skills read them from the project the kit
sets up and never default to one channel's choices.
