// Fill patterns: straight scanlines (bottom, lines, grid), zig-zag between walls, and
// triply periodic minimal surfaces (TPMS: gyroid, Schwarz D / P, Neovius, I-WP, F-RD, ...) cut at the layer height.
import { offset, length, simplify } from './polygon.js';

const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

/** Scanline segments inside `polys` (even-odd), lines at `angle` degrees, spaced `gap`. */
export function fillLines(polys, angle, gap) {
  const a = angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const rot = ([x, y]) => [x * c + y * s, -x * s + y * c];        // world -> scan frame
  const back = ([x, y]) => [x * c - y * s, x * s + y * c];
  const rp = polys.map(p => p.map(rot));
  let y0 = Infinity, y1 = -Infinity;
  for (const p of rp) for (const q of p) { y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
  const segs = [];
  for (let y = y0 + gap / 2; y < y1; y += gap) {
    const xs = [];
    for (const p of rp) for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [xi, yi] = p[i], [xj, yj] = p[j];
      if ((yi > y) !== (yj > y)) xs.push(xi + (y - yi) / (yj - yi) * (xj - xi));
    }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1] - xs[k] > gap * 0.3) segs.push([back([xs[k], y]), back([xs[k + 1], y])]);
  }
  return segs;
}

/**
 * Order open polylines greedily from `pos` (each may be reversed), joining an end to the next
 * start with a printed connector when they are closer than `joinDist`.
 */
export function orderLines(lines, pos, joinDist) {
  const left = [...lines], out = [];
  let cur = pos ?? lines[0]?.[0], line = null;
  while (left.length) {
    let best = 0, bd = Infinity, flip = false;
    for (let i = 0; i < left.length; i++) {
      const d0 = dist2(cur, left[i][0]), d1 = dist2(cur, left[i].at(-1));
      if (d0 < bd) { bd = d0; best = i; flip = false; }
      if (d1 < bd) { bd = d1; best = i; flip = true; }
    }
    let [l] = left.splice(best, 1);
    if (flip) l = [...l].reverse();
    if (line && Math.sqrt(bd) <= joinDist) line.push(...l);
    else { line = [...l]; out.push(line); }
    cur = line.at(-1);
  }
  return out;
}

/**
 * Zig-zag between the walls and an extra inner wall `width` further in.
 * @param b      boundary loop (material on its left)
 * @param inset  distance from the boundary to the centre of the innermost normal wall
 * @returns      { wall: loop | null, zig: closed polyline | null }
 */
export function zigzag(b, inset, width, pitch) {
  const h = width / 2;
  const mid = offset(b, inset + h), wall = offset(b, inset + width);
  if (!mid || !wall) return { wall: null, zig: null };
  // Resample the middle line at half-pitch steps (an even count keeps the wave closed).
  const ring = [...mid, mid[0]], L = length(ring, false);
  let n = Math.max(4, Math.round(L / (pitch / 2)));
  if (n % 2) n++;
  const step = L / n, pts = [];
  let seg = 0, acc = 0;
  for (let i = 0; i < n; i++) {
    const d = i * step;
    while (seg < ring.length - 2 && acc + Math.hypot(ring[seg + 1][0] - ring[seg][0], ring[seg + 1][1] - ring[seg][1]) < d) {
      acc += Math.hypot(ring[seg + 1][0] - ring[seg][0], ring[seg + 1][1] - ring[seg][1]);
      seg++;
    }
    const p = ring[seg], q = ring[seg + 1], sl = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const t = Math.min(1, (d - acc) / sl);
    const nx = -(q[1] - p[1]) / sl, ny = (q[0] - p[0]) / sl;          // left normal: further into the material
    const s = i % 2 ? h : -h;                                         // alternate: inner wall, outer walls
    pts.push([p[0] + (q[0] - p[0]) * t + nx * s, p[1] + (q[1] - p[1]) * t + ny * s]);
  }
  pts.push(pts[0]);
  return { wall, zig: pts };
}

// ---- Triply periodic minimal surfaces -----------------------------------------------------

// Each surface is the zero set of a short trigonometric series (a "level-set approximation"), period 2π in
// x, y and z. They are close to, not identical with, the true minimal surfaces; mean-curvature error is
// measured in tests (see meanCurvatureError). `levels` are the values of f at which the surface is cut: one
// level for an ordinary surface, two for the double gyroid.
const { sin: S, cos: C } = Math;
const sumPairs = (a, b, c) => a * b + b * c + c * a;

export const TPMS = {
  gyroid: {
    name: 'Gyroid', by: 'Schoen 1970 (NASA TN D-5541)',
    f: (x, y, z) => S(x) * C(y) + S(y) * C(z) + S(z) * C(x),
  },
  schwarzD: {
    name: 'Schwarz D (diamond)', by: 'Schwarz 1865',
    f: (x, y, z) => S(x) * S(y) * S(z) + S(x) * C(y) * C(z) + C(x) * S(y) * C(z) + C(x) * C(y) * S(z),
  },
  schwarzP: {
    name: 'Schwarz P (primitive)', by: 'Schwarz 1865',
    f: (x, y, z) => C(x) + C(y) + C(z),
  },
  neovius: {
    name: 'Neovius', by: 'Neovius 1883',
    f: (x, y, z) => 3 * (C(x) + C(y) + C(z)) + 4 * C(x) * C(y) * C(z),
  },
  iwp: {
    name: 'I-WP', by: 'Schoen 1970 (NASA TN D-5541)',
    f: (x, y, z) => 2 * sumPairs(C(x), C(y), C(z)) - (C(2 * x) + C(2 * y) + C(2 * z)),
  },
  frd: {
    name: 'F-RD', by: 'Schoen 1970 (NASA TN D-5541)',
    f: (x, y, z) => 4 * C(x) * C(y) * C(z) - sumPairs(C(2 * x), C(2 * y), C(2 * z)),
  },
  fischerKochS: {
    name: 'Fischer–Koch S', by: 'Fischer & Koch 1987',
    f: (x, y, z) => C(2 * x) * S(y) * C(z) + C(2 * y) * S(z) * C(x) + C(2 * z) * S(x) * C(y),
  },
  lidinoid: {
    name: 'Lidinoid', by: 'Lidin & Larsson 1990',
    f: (x, y, z) => 0.5 * (S(2 * x) * C(y) * S(z) + S(2 * y) * C(z) * S(x) + S(2 * z) * C(x) * S(y))
      - 0.5 * sumPairs(C(2 * x), C(2 * y), C(2 * z)) + 0.15,
  },
  splitP: {
    name: 'Split P', by: 'literature level-set form',
    f: (x, y, z) => 1.1 * (S(2 * x) * S(z) * C(y) + S(2 * y) * S(x) * C(z) + S(2 * z) * S(y) * C(x))
      - 0.2 * sumPairs(C(2 * x), C(2 * y), C(2 * z)) - 0.4 * (C(2 * x) + C(2 * y) + C(2 * z)),
  },
  doubleGyroid: {
    name: 'Double gyroid', by: 'two gyroid networks (gyroid cut at ±0.5)',
    f: (x, y, z) => S(x) * C(y) + S(y) * C(z) + S(z) * C(x), levels: [0.5, -0.5],
  },
};

/**
 * Cut a minimal surface with the plane at height z, inside `polys` (even-odd), by marching squares.
 * @param kind  a key of TPMS
 * @param cell  period of the pattern in mm
 * @param res   grid step in mm
 * @returns     open polylines [[x, y], ...]
 */
export function tpmsLines(polys, z, kind, cell, res) {
  const def = TPMS[kind], f = def.f, levels = def.levels ?? [0], k = 2 * Math.PI / cell, kz = k * z;
  const grid = gridOf(polys, res, 0);
  if (!grid) return [];
  const { nx, ny, X, Y, inside } = grid;
  const fv = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) fv[j * nx + i] = f(k * X(i), k * Y(j), kz);
  const out = [];
  for (const lv of levels) out.push(...trace(fv, grid, inside, lv));   // one cut per level
  return out;
}

/** A square grid over polygons (`pad` extra nodes around them) with a mask of the nodes inside (even-odd). */
function gridOf(polys, res, pad) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (!isFinite(x0)) return null;
  x0 -= pad * res; y0 -= pad * res; x1 += pad * res; y1 += pad * res;
  const nx = Math.ceil((x1 - x0) / res) + 1, ny = Math.ceil((y1 - y0) / res) + 1;
  const X = i => x0 + i * res, Y = j => y0 + j * res;

  // Inside mask on grid nodes, one scanline per row.
  const inside = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const y = Y(j), xs = [];
    for (const p of polys) for (let a = 0, b = p.length - 1; a < p.length; b = a++) {
      const [xa, ya] = p[a], [xb, yb] = p[b];
      if ((ya > y) !== (yb > y)) xs.push(xa + (y - ya) / (yb - ya) * (xb - xa));
    }
    xs.sort((m, n) => m - n);
    for (let q = 0; q + 1 < xs.length; q += 2)
      for (let i = Math.max(0, Math.ceil((xs[q] - x0) / res)); i < nx && X(i) <= xs[q + 1]; i++) inside[j * nx + i] = 1;
  }

  return { nx, ny, X, Y, res, x0, y0, inside };
}

/**
 * Marching squares + chaining: the lines where the field v crosses `lv`. `mask`: only cells with all four corners set,
 * or null. `cells`: the lower-left node of each cell to look at, or null for the whole grid.
 */
function trace(v, { nx, ny, X, Y, res }, mask, lv = 0, cells = null) {
  // Edge ids: horizontal edge (i,j)-(i+1,j) = 2*(j*nx+i), vertical (i,j)-(i,j+1) = 2*(j*nx+i)+1.
  const pt = new Map();
  const edgePoint = id => {
    let p = pt.get(id);
    if (p) return p;
    const n = id >> 1, i = n % nx, j = (n - i) / nx, vert = id & 1;
    const a = v[n] - lv, b = (vert ? v[n + nx] : v[n + 1]) - lv, t = a / (a - b);
    p = vert ? [X(i), Y(j) + t * res] : [X(i) + t * res, Y(j)];
    pt.set(id, p);
    return p;
  };
  const segs = [];
  const cell = n => {
    if (mask && !(mask[n] && mask[n + 1] && mask[n + nx] && mask[n + nx + 1])) return;
    const a = v[n] - lv, b = v[n + 1] - lv, c = v[n + nx + 1] - lv, d = v[n + nx] - lv;   // corners counter-clockwise
    const bottom = 2 * n, right = 2 * (n + 1) + 1, top = 2 * (n + nx), left = 2 * n + 1;
    const cross = [];
    if ((a > 0) !== (b > 0)) cross.push(bottom);
    if ((b > 0) !== (c > 0)) cross.push(right);
    if ((c > 0) !== (d > 0)) cross.push(top);
    if ((d > 0) !== (a > 0)) cross.push(left);
    if (cross.length === 2) segs.push(cross);
    else if (cross.length === 4) {                                         // saddle: decide by the centre value
      const m = (a + b + c + d) / 4;
      if ((m > 0) === (a > 0)) segs.push([bottom, right], [top, left]);
      else segs.push([bottom, left], [top, right]);
    }
  };
  if (cells) for (const n of cells) cell(n);
  else for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) cell(j * nx + i);

  // Chain segments sharing edge ids into polylines.
  const at = new Map();
  segs.forEach((s, i) => { for (const e of s) { const l = at.get(e); l ? l.push(i) : at.set(e, [i]); } });
  const used = new Uint8Array(segs.length), lines = [];
  const walk = (start, e) => {                                             // follow from edge e away from segment `start`
    const out = [];
    let si = start;
    for (;;) {
      const next = (at.get(e) || []).find(j => j !== si && !used[j]);
      if (next === undefined) return out;
      used[next] = 1;
      e = segs[next][0] === e ? segs[next][1] : segs[next][0];
      out.push(e);
      si = next;
    }
  };
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const fwd = walk(i, segs[i][1]), bwd = walk(i, segs[i][0]);
    const ids = [...bwd.reverse(), segs[i][0], segs[i][1], ...fwd];
    if (ids.length >= 3 || length(ids.map(edgePoint), false) > res * 2) lines.push(ids.map(edgePoint));
  }
  return lines;
}

// ---- Concentric fill ------------------------------------------------------------------------

/** Distance from (x, y) to the segment s = [ax, ay, bx, by]. */
function segDist(x, y, s) {
  const dx = s[2] - s[0], dy = s[3] - s[1], L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((x - s[0]) * dx + (y - s[1]) * dy) / L2)) : 0;
  return Math.hypot(x - s[0] - t * dx, y - s[1] - t * dy);
}

/** Distance to the nearest outline at every grid node: positive inside the material, negative outside. */
function distanceField(polys, g) {
  const { nx, ny, X, Y, res, x0, y0, inside } = g;
  const dist = new Float32Array(nx * ny).fill(Infinity), near = new Int32Array(nx * ny).fill(-1), segs = [];
  const take = (n, i, j, s) => { const d = segDist(X(i), Y(j), segs[s]); if (d < dist[n]) { dist[n] = d; near[n] = s; } };
  // Exact values on the nodes next to each edge ...
  for (const p of polys) for (let a = 0, b = p.length - 1; a < p.length; b = a++) {
    const s = segs.push([p[b][0], p[b][1], p[a][0], p[a][1]]) - 1;
    const i0 = Math.max(0, Math.floor((Math.min(p[a][0], p[b][0]) - x0) / res) - 1), i1 = Math.min(nx - 1, Math.ceil((Math.max(p[a][0], p[b][0]) - x0) / res) + 1);
    const j0 = Math.max(0, Math.floor((Math.min(p[a][1], p[b][1]) - y0) / res) - 1), j1 = Math.min(ny - 1, Math.ceil((Math.max(p[a][1], p[b][1]) - y0) / res) + 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) take(j * nx + i, i, j, s);
  }
  // ... then each node takes over the nearest edge of a neighbor where that is closer, in sweeps from both sides.
  for (let pass = 0; pass < 2; pass++) for (const dir of [1, -1]) {
    for (let jj = 0; jj < ny; jj++) {
      const j = dir > 0 ? jj : ny - 1 - jj;
      for (let ii = 0; ii < nx; ii++) {
        const i = dir > 0 ? ii : nx - 1 - ii, n = j * nx + i;
        for (const [di, dj] of [[-dir, 0], [-dir, -dir], [0, -dir], [dir, -dir]]) {
          const a = i + di, b = j + dj;
          if (a < 0 || a >= nx || b < 0 || b >= ny) continue;
          const s = near[b * nx + a];
          if (s >= 0 && s !== near[n]) take(n, i, j, s);
        }
      }
    }
  }
  for (let n = 0; n < dist.length; n++) if (!inside[n]) dist[n] = -dist[n];
  return dist;
}

/**
 * Concentric fill of a region with holes: loops at the distances first, first + gap, ... from its outlines, until the
 * middle is full. They follow any shape, split into several loops where the region narrows, and never cross.
 * @returns  one list of closed polylines (first point repeated) per distance, from the outside in
 */
export function concentricLoops(polys, first, gap, lineW) {
  const res = Math.min(0.6, Math.max(0.25, gap / 4)), grid = gridOf(polys, res, 2);
  if (!grid) return [];
  const dist = distanceField(polys, grid);
  let deepest = 0;
  for (const d of dist) if (d > deepest) deepest = d;
  const levels = [];
  for (let d = first; d < deepest - res / 2 && levels.length < 1000; d += gap) levels.push(d);
  // A last loop where the middle (or a part thinner than the spacing) would stay open.
  const last = levels.at(-1) ?? first - gap, middle = Math.max(deepest - lineW * 0.4, last + gap * 0.35, deepest * 0.5);
  if (deepest - last > lineW * 0.6 && middle < deepest - res / 2) levels.push(middle);
  // One pass over the cells to note which loops cross each of them, then each loop only visits its own cells.
  const { nx, ny } = grid, cells = levels.map(() => []);
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const n = j * nx + i, a = dist[n], b = dist[n + 1], c = dist[n + nx], d = dist[n + nx + 1];
    const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
    if (hi <= first) continue;
    for (let k = Math.max(0, Math.floor((lo - first) / gap)); k < levels.length && levels[k] <= hi; k++) if (levels[k] >= lo) cells[k].push(n);
    const k = levels.length - 1;                  // the middle loop is not on the regular spacing: check it on its own
    if (k >= 0 && levels[k] >= lo && levels[k] <= hi && cells[k].at(-1) !== n) cells[k].push(n);
  }
  return levels.map((d, k) => trace(dist, grid, null, d, cells[k])
    .filter(l => length(l, false) > lineW * 2)
    .map(l => { const r = simplify(l.slice(0, -1), 0.05); return [...r, r[0]]; }));   // a loop: simplified as a ring
}
