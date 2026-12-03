// reconstruction-reveal: the evidence first (fossil, trace, document) with
// its badge, then the reconstruction revealed over it and labelled as one;
// or the other way round (order "reconstruction-first": the reconstruction,
// then the evidence it rests on). The label is required: a recreation
// always says so on screen while it is shown. Engine: camera-frame.js.
import { setup, plane, media, badge, caption, runCamera, annotate, plateBox, el } from "../core.js";

/**
 * p: { evidence, reconstruction, evidenceLabel, reconLabel, at (reveal s),
 *      order: "evidence-first" (default) | "reconstruction-first",
 *      target: { x, y, w, h, label, at, plane }, title, sub, camera }
 * evidence and reconstruction are an image src, an Element (e.g. an
 * animated rig's svg or a canvas, placed as is in a full-frame wrapper), or
 * a function (wrapper, s) => void that builds into the wrapper. The second
 * one is revealed over the first at `at` (a wipe, or a dissolve on blur /
 * archival); the first fades out under it.
 * s.parts: { evidence, reconstruction (the wrappers), evidenceLayer,
 *            reconstructionLayer, evidenceBadge, reconBadge, annotations, title }
 */
export function build(ctx, p) {
  if (!p.reconLabel)
    throw new Error(
      'reconstruction-reveal: reconLabel is required (e.g. "Artist\'s reconstruction")',
    );
  const s = setup({ ...ctx, archetype: "reconstruction-reveal" });
  const P = s.parts;
  const reconFirst = p.order === "reconstruction-first";
  const at = p.at ?? s.duration * 0.45;
  const box = plateBox(s.axes.layout);
  // the first shown sits behind (depth 1100), the revealed one in front (1000)
  const layers = { first: plane(s, 1100), second: plane(s, 1000) };
  const fill = (layer, content) => {
    const wrap = el("div", layer, {
      "data-layout-allow-overflow": "",
      css: { position: "absolute", left: "0", top: "0", width: "1920px", height: "1080px" },
    });
    if (typeof content === "string") media(wrap, content, box);
    else if (typeof content === "function") content(wrap, s);
    else if (content) wrap.appendChild(content);
    return wrap;
  };
  s.cover = [
    { ...box, depth: 1100 },
    { ...box, depth: 1000 },
  ];
  const first = fill(layers.first, reconFirst ? p.reconstruction : p.evidence);
  const second = fill(layers.second, reconFirst ? p.evidence : p.reconstruction);
  second.style.clipPath = "inset(0 100% 0 0)";
  P.evidence = reconFirst ? second : first;
  P.reconstruction = reconFirst ? first : second;
  P.evidenceLayer = reconFirst ? layers.second : layers.first;
  P.reconstructionLayer = reconFirst ? layers.first : layers.second;
  s.anchor = layers.first;
  const labels = {
    evidence: [p.evidenceLabel ?? "Evidence", { kind: "evidence" }],
    recon: [p.reconLabel, { kind: "recreation" }],
  };
  const [l1, l2] = reconFirst ? [labels.recon, labels.evidence] : [labels.evidence, labels.recon];
  const firstBadge = badge(s, l1[0], { at: 0.3, ...l1[1] });
  if (p.target) annotate(s, { ...p.target, at: p.target.at ?? 0.9 });
  const d = 1.1 * s.pace;
  const t = s.start + at;
  if (s.axes.transitionIn === "blur" || s.axes.grade === "archival")
    s.tl.fromTo(
      second,
      { clipPath: "inset(0 0% 0 0)", opacity: 0 },
      { opacity: 1, duration: d, ease: "sine.inOut" },
      t,
    );
  else
    s.tl.fromTo(
      second,
      { clipPath: "inset(0 100% 0 0)" },
      { clipPath: "inset(0 0% 0 0)", duration: d, ease: "power2.inOut" },
      t,
    );
  s.tl.to(first, { opacity: 0.0, duration: d, ease: "none" }, t + d * 0.5);
  // a reconstruction keeps its label until it is gone
  s.tl.to(firstBadge, { opacity: 0, duration: 0.3 }, t + (reconFirst ? d * 1.2 : d * 0.5));
  const secondBadge = badge(s, l2[0], { at: at + d * 0.6, ...l2[1] });
  if (reconFirst) {
    // two badges overlap briefly: the evidence badge sits under the recreation one
    secondBadge.style.top = "124px";
    s.tl.to(secondBadge, { y: -60, duration: 0.35, ease: "power2.inOut" }, t + d * 1.2 + 0.3);
  }
  P.evidenceBadge = reconFirst ? secondBadge : firstBadge;
  P.reconBadge = reconFirst ? firstBadge : secondBadge;
  if (p.title) P.title = caption(s, p.title, { at: at + d, sub: p.sub });
  runCamera(s, { focus: [1000, 1100] }, p.camera);
  return s;
}
