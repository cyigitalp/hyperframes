// narration.mjs against a local mock of the ElevenLabs API: no network, no credits.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import * as P from "./production.mjs";
import * as N from "./narration.mjs";

// a neutral channel profile, found the way a channel kit's profile is (VP_CHANNELS_DIR)
process.env.VP_CHANNELS_DIR = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "fixtures",
  "channels",
);

const MODELS = [
  {
    model_id: "eleven_v4",
    name: "Eleven v4",
    can_do_text_to_speech: true,
    can_use_style: false,
    can_use_speaker_boost: false,
    maximum_text_length_per_request: 100000,
    model_rates: { character_cost_multiplier: 1, cost_discount_multiplier: 1 },
  },
  {
    model_id: "eleven_multilingual_v2",
    name: "Eleven Multilingual v2",
    can_do_text_to_speech: true,
    can_use_style: true,
    can_use_speaker_boost: true,
    maximum_text_length_per_request: 10000,
    model_rates: { character_cost_multiplier: 1, cost_discount_multiplier: 1 },
  },
];

let server;
let calls = [];
let fail = null;

function alignment(text) {
  const chars = [...text];
  return {
    characters: chars,
    character_start_times_seconds: chars.map((_, i) => i * 0.05),
    character_end_times_seconds: chars.map((_, i) => i * 0.05 + 0.05),
  };
}

before(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      calls.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: body ? JSON.parse(body) : null,
      });
      const send = (code, obj, headers = {}) => {
        res.writeHead(code, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(obj));
      };
      if (fail)
        return send(fail, { detail: { status: "invalid_api_key", message: "Invalid API key" } });
      if (req.url === "/v1/models") return send(200, MODELS);
      if (req.url.startsWith("/v2/voices"))
        return send(200, {
          voices: [
            {
              voice_id: "EXAMPLEVOICE01",
              name: "Example Narrator",
              category: "professional",
              high_quality_base_model_ids: ["eleven_v4"],
              preview_url: "https://example.test/preview.mp3",
            },
          ],
        });
      const m = /^\/v1\/text-to-speech\/([^/]+)\/with-timestamps/.exec(req.url);
      if (m && req.method === "POST") {
        const { text } = JSON.parse(body);
        return send(
          200,
          {
            audio_base64: Buffer.from(`fake-mp3:${m[1]}:${text}`).toString("base64"),
            alignment: alignment(text),
          },
          { "character-cost": String(text.length), "request-id": `req-${calls.length}` },
        );
      }
      send(404, { detail: { message: "not found" } });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  process.env.ELEVENLABS_BASE_URL = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  calls = [];
  fail = null;
  delete process.env.ELEVENLABS_API_KEY;
});

const tts = () => calls.filter((c) => c.url.includes("/text-to-speech/"));
function project(credits = 5000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "narr-"));
  P.init(dir, { title: "Trilobites", credits, channel: "example-channel" });
  return dir;
}
const write = (dir, f, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
  fs.writeFileSync(path.join(dir, f), text);
  return path.join(dir, f);
};
const allText = (dir) => {
  let s = "";
  const walk = (d) => {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) walk(p);
      else s += fs.readFileSync(p, "latin1");
    }
  };
  walk(dir);
  return s;
};

test("model support: eleven_v4 drops style and speaker boost, v2 keeps them", () => {
  const preset = { stability: 0.5, similarity_boost: 0.8, style: 0, use_speaker_boost: true };
  const v4 = N.modelSupport(MODELS, "eleven_v4", preset);
  assert.equal(v4.available, true);
  assert.deepEqual(v4.send, { stability: 0.5, similarity_boost: 0.8 });
  assert.deepEqual(v4.dropped, ["style", "use_speaker_boost"]);
  assert.deepEqual(N.modelSupport(MODELS, "eleven_multilingual_v2", preset).dropped, []);
  assert.equal(N.modelSupport(MODELS, "eleven_v9", preset).available, false);
});

test("a channel profile from VP_CHANNELS_DIR locks unchanged and approved", () => {
  const dir = project();
  const r = N.lockVoice(dir, { channel: "example-channel" });
  assert.equal(r.ok, true);
  assert.equal(r.status, "approved");
  assert.equal(r.name, "Example Narrator");
  assert.equal(r.voiceId, "EXAMPLEVOICE01");
  assert.equal(r.model, "eleven_v4");
  assert.deepEqual(r.settings, {
    stability: 0.5,
    similarity_boost: 0.8,
    style: 0,
    use_speaker_boost: true,
  });
  assert.equal(N.lockVoice(dir, { channel: "example-channel" }).changed, false);
});

test("an approved narrator changes only with the owner's permission", () => {
  const dir = project();
  N.lockVoice(dir, { channel: "example-channel" });
  const other = { voiceId: "OTHER", name: "Someone", model: "eleven_v4", settings: {} };
  const refused = N.lockVoice(dir, { voice: other });
  assert.equal(refused.ok, false);
  assert.equal(refused.needsApproval, true);
  assert.equal(N.loadVoices(dir).voices.narrator.voiceId, "EXAMPLEVOICE01");
  const changed = N.lockVoice(dir, {
    voice: other,
    approved: "owner: switch to Someone for this one",
  });
  assert.equal(changed.ok, true);
  assert.equal(changed.previous.voiceId, "EXAMPLEVOICE01");
});

test("narration: one request, cached afterwards, words.json from the alignment", async () => {
  const dir = project();
  N.lockVoice(dir, { channel: "example-channel" });
  const script = write(
    dir,
    "production/script.md",
    "# Script\n1. Trilobites ruled the seas.\n2. For 270 million years.\n",
  );
  const est = await N.plan(dir, script);
  assert.equal(est.credits, "Trilobites ruled the seas. For 270 million years.".length);
  const r = await N.generate(dir, script);
  assert.equal(r.ok, true);
  assert.deepEqual(r.dropped, ["style", "use_speaker_boost"]);
  assert.equal(tts().length, 1);
  const req = tts()[0];
  assert.match(
    req.url,
    /\/v1\/text-to-speech\/EXAMPLEVOICE01\/with-timestamps\?output_format=mp3_44100_128/,
  );
  assert.deepEqual(req.body, {
    text: "Trilobites ruled the seas. For 270 million years.",
    model_id: "eleven_v4",
    voice_settings: { stability: 0.5, similarity_boost: 0.8 },
  });
  const words = JSON.parse(fs.readFileSync(path.join(dir, "production/words.json"), "utf8"));
  assert.deepEqual(words[0], ["Trilobites", 0, 0.5]);
  assert.equal(words.length, 8);
  assert.ok(fs.existsSync(path.join(dir, "assets/narration.mp3")));
  assert.equal(P.status(dir).budget.elevenlabs.spent, 49);

  const again = await N.generate(dir, script);
  assert.equal(again.ok, true);
  assert.deepEqual(again.cached, ["narration"]);
  assert.equal(tts().length, 1, "a cached take is never requested again");
  assert.equal(P.status(dir).budget.elevenlabs.spent, 49);

  write(dir, "production/script.md", "1. Trilobites ruled the oceans.\n");
  await N.generate(dir, script);
  assert.equal(tts().length, 2, "changed text is a new take");
});

test("a paid take edited after purchase is reused, not bought again", async () => {
  const dir = project();
  N.lockVoice(dir, { channel: "example-channel" });
  const script = write(dir, "production/script.md", "1. Trilobites ruled the seas.\n");
  await N.generate(dir, script);
  assert.equal(tts().length, 1);
  const mp3 = fs.readdirSync(path.join(dir, "assets/voice")).find((f) => f.endsWith(".mp3"));
  fs.appendFileSync(path.join(dir, "assets/voice", mp3), "trimmed");
  const est = await N.plan(dir, script);
  assert.equal(est.credits, 0);
  assert.equal(est.segments[0].cached, true);
  assert.equal(est.segments[0].edited, true);
  const again = await N.generate(dir, script);
  assert.equal(again.ok, true);
  assert.equal(tts().length, 1, "the edited take is kept");
  assert.equal(P.status(dir).budget.elevenlabs.spent, "Trilobites ruled the seas.".length);
});

test("a new speaking character waits for voice approval; the narrator does not", async () => {
  const dir = project();
  N.lockVoice(dir, { channel: "example-channel" });
  N.lockVoice(dir, {
    role: "trilo",
    voice: { voiceId: "TRILO", name: "Squeak", preview: "https://example.test/p.mp3" },
  });
  const lines = write(
    dir,
    "production/lines.json",
    JSON.stringify([
      { id: "l01", text: "Meet Trilo." },
      { id: "l02", role: "trilo", text: "Hi!" },
      { id: "l03", text: "He had eyes of calcite." },
    ]),
  );
  const first = await N.generate(dir, lines);
  assert.equal(first.ok, false);
  assert.equal(first.approval, true);
  assert.deepEqual(
    first.pending.map((p) => p.role),
    ["trilo"],
  );
  assert.match(
    first.pending[0].why[0],
    /awaits the owner's approval \(preview https:\/\/example.test\/p.mp3\)/,
  );
  assert.equal(tts().length, 2);
  assert.equal(
    fs.existsSync(path.join(dir, "production/words.json")),
    false,
    "no timings until every line exists",
  );

  N.lockVoice(dir, {
    role: "trilo",
    voice: { voiceId: "TRILO", name: "Squeak", preview: "https://example.test/p.mp3" },
    approved: "owner: Squeak is fine for Trilo",
  });
  const second = await N.generate(dir, lines);
  assert.equal(second.ok, true);
  assert.deepEqual(second.new, ["l02"]);
  assert.deepEqual(second.cached, ["l01", "l03"]);
  assert.equal(tts().length, 3);
  const track = JSON.parse(fs.readFileSync(path.join(dir, "production/narration.json"), "utf8"));
  assert.deepEqual(
    track.segments.map((s) => s.role),
    ["narrator", "trilo", "narrator"],
  );
  assert.ok(
    track.segments[1].start > track.segments[0].end,
    "lines are placed in order with a gap",
  );
  const words = JSON.parse(fs.readFileSync(path.join(dir, "production/words.json"), "utf8"));
  assert.deepEqual(
    words.map((w) => w[0]),
    ["Meet", "Trilo.", "Hi!", "He", "had", "eyes", "of", "calcite."],
  );
  assert.ok(words[2][1] >= track.segments[1].start);
});

test("over the ElevenLabs budget nothing is requested", async () => {
  const dir = project(10);
  N.lockVoice(dir, { channel: "example-channel" });
  const script = write(dir, "production/script.md", "This line is longer than ten characters.");
  const r = await N.generate(dir, script);
  assert.equal(r.ok, false);
  assert.equal(r.budget, true);
  assert.equal(tts().length, 0);
});

test("a changed channel preset blocks generation until the owner confirms", async () => {
  const dir = project();
  const channelsDir = fs.mkdtempSync(path.join(os.tmpdir(), "chan-"));
  const preset = {
    voices: {
      narrator: { name: "A", voiceId: "VA", model: "eleven_v4", settings: { stability: 0.5 } },
    },
  };
  fs.writeFileSync(path.join(channelsDir, "test-channel.json"), JSON.stringify(preset));
  N.lockVoice(dir, { channel: "test-channel", channelsDir });
  assert.deepEqual(N.voiceProblems(dir, "narrator", { channelsDir }), []);
  preset.voices.narrator.voiceId = "VB";
  fs.writeFileSync(path.join(channelsDir, "test-channel.json"), JSON.stringify(preset));
  assert.match(N.voiceProblems(dir, "narrator", { channelsDir })[0], /changed since it was locked/);
  const script = write(dir, "production/script.md", "Hello there.");
  const r = await N.generate(dir, script, { channelsDir });
  assert.equal(r.ok, false);
  assert.equal(tts().length, 0);
});

test("credentials: the key is sent only as a header and never stored or printed", async () => {
  const dir = project();
  N.lockVoice(dir, { channel: "example-channel" });
  const script = write(dir, "production/script.md", "Secrets stay secret.");
  await N.generate(dir, script);
  assert.equal(tts()[0].headers["xi-api-key"], undefined, "without a key the proxy adds it");

  const KEY = "sk_test_never_print_me_0123456789";
  process.env.ELEVENLABS_API_KEY = KEY;
  write(dir, "production/script.md", "Secrets stay secret, still.");
  const logs = [];
  const log = console.log;
  console.log = (...a) => logs.push(a.join(" "));
  try {
    assert.equal(await N.main(["generate", dir, script]), P.EXIT.ok);
    assert.equal(await N.main(["models"]), P.EXIT.ok);
  } finally {
    console.log = log;
  }
  assert.equal(tts()[1].headers["xi-api-key"], KEY);
  assert.ok(!logs.join("\n").includes(KEY));
  assert.ok(!allText(dir).includes(KEY), "no project file holds the key");

  fail = 401;
  await assert.rejects(
    () => N.listModels(),
    (e) =>
      e instanceof N.ProviderError && /network secret/.test(e.message) && !e.message.includes(KEY),
  );
});

test("script parsing: markdown to one narrator segment, lines.json to roles", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seg-"));
  const md = write(
    dir,
    "s.md",
    "# Script (~10 words)\n\n1. First line.\n2. Second line.\n- Third.\n",
  );
  assert.deepEqual(N.segments(md), [
    { id: "narration", role: "narrator", text: "First line. Second line. Third." },
  ]);
  const js = write(
    dir,
    "l.json",
    JSON.stringify([{ text: "A" }, { id: "x", role: "pip", text: "B" }]),
  );
  assert.deepEqual(
    N.segments(js).map((s) => [s.id, s.role]),
    [
      ["l01", "narrator"],
      ["x", "pip"],
    ],
  );
  assert.throws(
    () =>
      N.segments(
        write(
          dir,
          "d.json",
          JSON.stringify([
            { id: "a", text: "1" },
            { id: "a", text: "2" },
          ]),
        ),
      ),
    /duplicate/,
  );
});
