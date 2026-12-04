// chapter-card: a part or chapter card (kicker, title, subtitle) over an
// optional plate, in the brand's display face. Hero openers may stay custom.
// Engine: camera-frame.js for the plate drift; data-frame.js (HFDataFrame
// countValue, formatNumber) only when the subtitle counts a number up.
import { setup, plane, media, text, el, runCamera } from "../core.js";

/**
 * p: { kicker ("Part II"), title, subtitle, bg, bgOpacity,
 *      at: { kicker, title, rule, subtitle } (s; when each appears, e.g. on
 *        its narration word; defaults follow the old 0.35 s cascade),
 *      shadow: true | CSS text-shadow (legible type over a bright plate),
 *      scrim: true (default with a plate) | false | 0-1 strength: a soft dark
 *        pool behind the type, so small text never sits on plate detail,
 *      kickerBelow: true puts the kicker under the subtitle line (a date or
 *        "Part II" that reads after the title),
 *      count: { to, from = 0, at = at.subtitle, dur = 1.2, decimals = 0,
 *        format (formatNumber opts) } (the subtitle counts the number up;
 *        "{n}" in the subtitle marks where it goes, else it is the whole line),
 *      camera (see runCamera) }
 * s.parts: { wrap, scrim, kicker, title, rule, subtitle, number, plate, plateLayer }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "chapter-card" });
  const P = s.parts;
  if (p.bg) {
    s.cover = [{ x: -220, y: -120, w: 2360, h: 1320, depth: 1500 }];
    P.plateLayer = plane(s, 1500);
    P.plate = media(P.plateLayer, p.bg, {
      x: -220,
      y: -120,
      w: 2360,
      h: 1320,
      css: { opacity: String(p.bgOpacity ?? 0.5) },
    });
  }
  const left = s.axes.layout === "thirds-left";
  const shadow = p.shadow === true ? "0 2px 24px rgba(0,0,0,0.55)" : p.shadow || null;
  const scrimK = p.scrim === undefined ? (p.bg ? 1 : 0) : p.scrim === true ? 1 : +p.scrim || 0;
  if (scrimK > 0)
    P.scrim = el("div", s.overlay, {
      css: {
        position: "absolute",
        left: left ? "-200px" : "160px",
        width: left ? "1660px" : "1600px",
        top: "200px",
        height: "680px",
        background: `radial-gradient(ellipse 50% 50% at 50% 50%, rgba(0,0,0,${(0.5 * scrimK).toFixed(3)}) 0%, rgba(0,0,0,${(0.3 * scrimK).toFixed(3)}) 45%, rgba(0,0,0,0) 100%)`,
      },
    });
  const wrap = el("div", s.overlay, {
    css: {
      position: "absolute",
      left: left ? "160px" : "260px",
      width: left ? "1100px" : "1400px",
      top: "330px",
      textAlign: left ? "left" : "center",
      ...(shadow ? { textShadow: shadow } : {}),
    },
  });
  const rel = { position: "relative" };
  const k = text(wrap, p.kicker ?? "", {
    role: "heading",
    size: 34,
    color: "var(--arc-accent)",
    css: { ...rel, letterSpacing: "0.32em", textTransform: "uppercase" },
  });
  const t = text(wrap, p.title, {
    role: "display",
    size: 118,
    weight: 700,
    css: { ...rel, marginTop: "22px" },
  });
  const rule = el("div", wrap, {
    css: {
      ...rel,
      height: "4px",
      width: "360px",
      margin: left ? "34px 0 0 0" : "34px auto 0",
      background: "var(--arc-accent)",
      transformOrigin: left ? "0 50%" : "50% 50%",
      ...(shadow ? { boxShadow: shadow } : {}),
    },
  });
  const sub = p.subtitle
    ? text(wrap, p.count && !p.subtitle.includes("{n}") ? "" : p.subtitle, {
        role: "body",
        size: 40,
        color: "var(--arc-ink)",
        css: { ...rel, marginTop: "26px" },
      })
    : null;
  if (p.kickerBelow) {
    wrap.appendChild(k);
    k.style.marginTop = "22px";
  }
  Object.assign(P, { wrap, kicker: k, title: t, rule, subtitle: sub });
  const t0 = 0.35;
  const at = {
    kicker: t0,
    title: t0 + 0.2 * s.pace,
    rule: t0 + 0.6 * s.pace,
    subtitle: t0 + 0.9 * s.pace,
    ...(p.at ?? {}),
  };
  const d = 0.7 * s.pace;
  if (P.scrim)
    s.tl.fromTo(
      P.scrim,
      { opacity: 0 },
      { opacity: 1, duration: d, ease: "power2.out" },
      s.start + Math.max(0, Math.min(at.kicker, at.title) - 0.2),
    );
  s.tl.fromTo(
    k,
    { opacity: 0, letterSpacing: "0.6em" },
    { opacity: 1, letterSpacing: "0.32em", duration: d, ease: "power3.out" },
    s.start + at.kicker,
  );
  s.tl.fromTo(
    t,
    { opacity: 0, y: 30, filter: "blur(8px)" },
    { opacity: 1, y: 0, filter: "blur(0px)", duration: d * 1.2, ease: "power3.out" },
    s.start + at.title,
  );
  if (s.axes.annotation !== "none")
    s.tl.fromTo(
      rule,
      { scaleX: 0 },
      { scaleX: 1, duration: d, ease: "power2.inOut" },
      s.start + at.rule,
    );
  else rule.style.display = "none";
  if (sub) {
    s.tl.fromTo(
      sub,
      { opacity: 0, y: 16 },
      { opacity: 1, y: 0, duration: d, ease: "power2.out" },
      s.start + at.subtitle,
    );
    if (p.count) P.number = countUp(s, sub, p.subtitle, p.count, at.subtitle);
  }
  runCamera(s, {}, p.camera);
  return s;
}

/** The subtitle's number counted up with data-frame (exact end value, fixed rounding). */
function countUp(s, sub, line, c, when) {
  const D = globalThis.HFDataFrame;
  if (!D) throw new Error("chapter-card: count needs data-frame.js loaded (HFDataFrame)");
  const [before, after] = line.includes("{n}") ? line.split("{n}") : ["", ""];
  sub.textContent = "";
  if (before) el("span", sub, { text: before });
  const num = el("span", sub, { css: { fontVariantNumeric: "tabular-nums" } });
  if (after) el("span", sub, { text: after });
  const dec = c.decimals ?? 0;
  const show = (k) =>
    (num.textContent = D.formatNumber(D.countValue(c.from ?? 0, c.to, k, dec), {
      decimals: dec,
      ...(c.format ?? {}),
    }));
  const o = { k: 0 };
  show(0);
  s.tl.fromTo(
    o,
    { k: 0 },
    {
      k: 1,
      duration: c.dur ?? 1.2,
      ease: "power2.out",
      onUpdate: () => show(o.k),
    },
    s.start + (c.at ?? when),
  );
  return num;
}
