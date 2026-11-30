// The fill inside the walls of one layer (layer-by-layer mode): the solid base of the bottom layers, and the infill above.
// Both get the same context `c` from layer-paths.js:
//   c = { bounds: [outer loop, ...hole loops] of one part, o: settings, wEff: walls printed inside the outline,
//         inset: distance from the outline where the fill region starts, z, layerIdx, sink, rng }
//   sink.add(type, lines) adds paths at the layer's height and moves the head; sink.pos is where the head is.
import { area, offset, startAt, nearestIndex, simplifyLine } from './polygon.js';
import { fillLines, orderLines, zigzag, tpmsLines, concentricLoops, TPMS } from './infill.js';
import { seamLoop } from './seam.js';

/** The loops of a part moved inward by d (those that vanish are dropped). */
const clipOf = (bounds, d) => bounds.map(b => offset(b, d)).filter(Boolean);
const usable = clip => clip.length && clip.some(p => area(p) > 0);

/** Distance between the lines of the solid layers (bottom and top): a multiple of the nozzle diameter. */
const solidGap = o => Math.max(o.lineW * 0.5, (o.bottomSpacingX ?? 1) * o.nozzle);

/**
 * Concentric solid fill: loops parallel to the outline (and around holes) all the way to the middle, from the innermost
 * wall inward. Ordered ring by ring, each loop starting at the point nearest to where the one before ended.
 */
function concentric(c, gap) {
  const { bounds, o, wEff, sink } = c;
  // The first loop: one spacing inside the centre of the innermost wall, or, with no walls, along the outline itself.
  const first = wEff ? o.lineW * (wEff - 0.5) + gap : o.lineW * 0.5;
  const out = [];
  let pos = sink.pos;
  for (const ring of concentricLoops(bounds, first, gap, o.lineW)) {
    const todo = ring.map(l => l.slice(0, -1)).filter(l => l.length > 2);
    while (todo.length) {
      let best = 0, at = 0, bd = Infinity;
      if (pos) todo.forEach((l, i) => {
        const k = nearestIndex(l, pos[0], pos[1]), d = Math.hypot(l[k][0] - pos[0], l[k][1] - pos[1]);
        if (d < bd) { bd = d; best = i; at = k; }
      });
      const [l] = todo.splice(best, 1), r = startAt(l, at);
      out.push([...r, r[0]]);
      pos = r[0];
    }
  }
  return out;
}

/** Joins each path to the one before with a printed connector when they are close, keeping the order. */
function chain(lines, joinDist) {
  const out = [];
  for (const l of lines) {
    const prev = out.at(-1);
    if (prev && Math.hypot(l[0][0] - prev.at(-1)[0], l[0][1] - prev.at(-1)[1]) <= joinDist) prev.push(...l);
    else out.push([...l]);
  }
  return out;
}

/** Straight solid fill (lines or grid) of the region inside the walls. */
function straight(c, gap) {
  const { bounds, o, inset, layerIdx } = c;
  const clip = clipOf(bounds, inset);
  if (!usable(clip)) return [];
  const a = o.bottomAngle + (o.bottomPattern === 'lines' && layerIdx % 2 ? 90 : 0);
  const segs = fillLines(clip, a, gap);
  if (o.bottomPattern === 'grid') segs.push(...fillLines(clip, a + 90, gap));
  return segs;
}

/** The solid base of a bottom layer: its own pattern, angle and spacing (Top and bottom layers settings). */
export function bottomFill(c) {
  const { o, sink } = c;
  const gap = solidGap(o), joinDist = Math.max(o.lineW * 2.5, gap * 1.2);
  if (o.bottomPattern === 'concentric') {
    sink.add('bottom', chain(concentric(c, gap), gap * 1.6));
  } else {
    sink.add('bottom', orderLines(straight(c, gap), sink.pos, joinDist));
  }
}

/** Points every `step` mm or less along a polyline, its own vertices included. */
function densify(line, step) {
  const out = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1], q = line[i], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step));
    for (let k = 1; k <= n; k++) out.push([p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]);
  }
  return out;
}

/** The stretches of a polyline that nothing covers; stretches shorter than `minLen` are dropped. */
function openRuns(line, covered, step, minLen) {
  const runs = [];
  let run = [], len = 0;
  const flush = () => { if (run.length > 1 && len > minLen) runs.push(run); run = []; len = 0; };
  for (const p of densify(line, step)) {
    if (covered(p[0], p[1])) { flush(); continue; }
    if (run.length) len += Math.hypot(p[0] - run.at(-1)[0], p[1] - run.at(-1)[1]);
    run.push(p);
  }
  flush();
  return runs;
}

/**
 * The top skin: solid fill (the pattern and spacing of the bottom layers) wherever the model does not continue above.
 * `covered(x, y)` is true where material continues above; paths are cut there, so a lid or a step gets skin only on its open part.
 */
export function topSkinFill(c, covered) {
  const { o, sink } = c;
  const gap = solidGap(o), step = Math.max(0.4, o.lineW * 0.4);
  // Most layers are covered everywhere: look at a coarse set of points first (a 3 mm step along every 2nd scanline, quick
  // to make whatever the pattern) and stop early.
  const probe = straight(c, gap);
  const anyOpen = probe.some((line, i) => (i % 2 === 0 || i === probe.length - 1)
    && densify(line, 3).some(([x, y]) => !covered(x, y)));
  if (!anyOpen) return;
  const ring = o.bottomPattern === 'concentric';
  const out = (ring ? concentric(c, gap) : probe).flatMap(line => openRuns(line, covered, step, o.lineW));
  sink.add('bottom', ring ? chain(out, gap * 1.6) : orderLines(out, sink.pos, Math.max(o.lineW * 2.5, gap * 1.2)));
}

/** The infill of a layer above the base, by pattern: zig-zag between the walls, lines, grid, or a minimal surface. */
export function infillFill(c) {
  const { bounds, o, wEff, inset, z, layerIdx, sink, rng } = c;
  const sp = Math.max(o.lineW * 2, o.infillSpacing);
  switch (o.infill) {
    case 'zigzag': {
      // Extra inner wall `zigzagWidth` in from the walls; a wave bridges the gap.
      for (const b of bounds) {
        // Narrow parts (the arms of a star) cannot hold the full width: try narrower waves before giving up.
        let res = { wall: null }, width = Math.max(o.lineW * 2, o.zigzagWidth);
        for (; width >= o.lineW * 2 && !res.wall; width *= 0.75) res = zigzag(b, o.lineW * Math.max(0.5, wEff - 0.5), width, sp);
        const { wall, zig } = res;
        if (!wall) continue;
        sink.add('inner', [seamLoop(wall, 'nearest', sink.pos, rng)]);
        const pos = sink.pos, wave = zig.slice(0, -1), r = startAt(wave, pos ? nearestIndex(wave, pos[0], pos[1]) : 0);
        sink.add('infill', [[...r, r[0]]]);
      }
      break;
    }
    case 'lines':
    case 'grid': {
      const clip = clipOf(bounds, inset);
      if (!usable(clip)) break;
      const a = o.infillAngle + (o.infill === 'lines' && layerIdx % 2 ? 90 : 0);
      const segs = fillLines(clip, a, sp);
      if (o.infill === 'grid') segs.push(...fillLines(clip, a + 90, sp));
      sink.add('infill', orderLines(segs, sink.pos, o.lineW * 2.5));
      break;
    }
    default: {                                  // minimal surfaces (infill.js TPMS); 'none' falls through
      if (!TPMS[o.infill]) break;
      const clip = clipOf(bounds, inset);
      if (!usable(clip)) break;
      const res = Math.min(o.lineW, sp / 10);
      const lines = tpmsLines(clip, z, o.infill, sp, res).map(l => simplifyLine(l, 0.05));
      sink.add('infill', orderLines(lines, sink.pos, o.lineW * 2));
      break;
    }
  }
}
