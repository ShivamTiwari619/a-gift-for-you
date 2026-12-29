// Geometry for the gift: every surface is modelled in code, in scene units (1 unit is about 10 cm).
import * as THREE from 'three';

export const DIM = { base: 1.0, height: 1.35, lid: 1.065, lidH: 0.5, wall: 0.045, ribbon: 0.4 };

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/* ---------- rigid paperboard: a profile swept round a rounded square ---------- */

function squareRing(h, rc, side = 18, arc = 6) {
  const out = [];
  const r = Math.min(rc, h * 0.999), c = h - r;
  const corners = [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]];
  for (let q = 0; q < 4; q++) {
    const [sx, sz, k] = corners[q];
    for (let i = 0; i <= arc; i++) {
      const a = (k + i / arc) * Math.PI / 2;
      out.push([sx * c + Math.cos(a) * r, sz * c + Math.sin(a) * r, Math.cos(a), Math.sin(a)]);
    }
    const [nx, nz] = corners[(q + 1) % 4];
    const a1 = (k + 1) * Math.PI / 2;
    const p0 = [sx * c + Math.cos(a1) * r, sz * c + Math.sin(a1) * r];
    const p1 = [nx * c + Math.cos(a1) * r, nz * c + Math.sin(a1) * r];
    for (let i = 1; i < side; i++) {
      const t = i / side;
      out.push([p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t, Math.cos(a1), Math.sin(a1)]);
    }
  }
  out.push(out[0].slice());
  return out;
}

// profile entries: [half size, y, normal outward, normal up, uv mode ('top' | 'side')]
function sweep(profile, cornerAt) {
  const pos = [], nor = [], uv = [], idx = [];
  let n = 0;
  profile.forEach(([h, y, nr, ny, mode], i) => {
    const ring = squareRing(h, cornerAt(h));
    n = ring.length;
    let run = 0;
    ring.forEach((p, j) => {
      if (j) run += Math.hypot(p[0] - ring[j - 1][0], p[1] - ring[j - 1][1]);
      pos.push(p[0], y, p[1]);
      const l = Math.hypot(nr, ny) || 1;
      nor.push(p[2] * nr / l, ny / l, p[3] * nr / l);
      mode === 'top' ? uv.push(p[0], p[1]) : uv.push(run, y);
    });
    if (i && !(profile[i - 1][4] !== mode && profile[i - 1][0] === h && profile[i - 1][1] === y)) {
      for (let j = 0; j < n - 1; j++) {
        const a = (i - 1) * n + j, b = i * n + j;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return fixWinding(g);
}

// make triangle winding agree with the analytic normals
function fixWinding(g) {
  const p = g.attributes.position, n = g.attributes.normal, ix = g.index.array;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3();
  for (let i = 0; i < ix.length; i += 3) {
    A.fromBufferAttribute(p, ix[i]); B.fromBufferAttribute(p, ix[i + 1]); C.fromBufferAttribute(p, ix[i + 2]);
    B.sub(A); C.sub(A); B.cross(C);
    N.fromBufferAttribute(n, ix[i]);
    N.x += n.getX(ix[i + 1]) + n.getX(ix[i + 2]); N.y += n.getY(ix[i + 1]) + n.getY(ix[i + 2]); N.z += n.getZ(ix[i + 1]) + n.getZ(ix[i + 2]);
    if (B.dot(N) < 0) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  }
  return g;
}

export function lidGeometry() {
  const { lid: H, lidH: hl, wall: t } = DIM, b = 0.03, corner = h => Math.max(0.05 - (H - h), 0.006);
  const outer = [], inner = [];
  for (let i = 0; i <= 26; i++) outer.push([0.004 + (H - b - 0.004) * (i / 26), 0, 0, 1, 'top']);
  for (let i = 1; i <= 6; i++) { const a = i / 6 * Math.PI / 2; outer.push([H - b + Math.sin(a) * b, -b + Math.cos(a) * b, Math.sin(a), Math.cos(a), 'top']); }
  for (let i = 0; i <= 6; i++) outer.push([H, -b - (hl - b - t / 2) * i / 6, 1, 0, 'side']);
  for (let i = 1; i <= 8; i++) { const a = i / 8 * Math.PI; outer.push([H - t / 2 + Math.cos(a) * t / 2, -hl + t / 2 - Math.sin(a) * t / 2, Math.cos(a), -Math.sin(a), 'side']); }
  for (let i = 0; i <= 6; i++) inner.push([H - t, -hl + t / 2 + (hl - t * 1.5) * i / 6, -1, 0, 'side']);
  for (let i = 0; i <= 14; i++) inner.push([(H - t) * (1 - i / 14) + 0.004, -t, 0, -1, 'top']);
  return { outer: sweep(outer, corner), inner: sweep(inner, corner) };
}

export function baseGeometry() {
  const { base: H, height: hb, wall: t } = DIM, corner = h => Math.max(0.045 - (H - h), 0.006);
  const outer = [], inner = [];
  outer.push([H - 0.02, 0, 0, -1, 'side']);
  for (let i = 0; i <= 4; i++) { const a = i / 4 * Math.PI / 2; outer.push([H - 0.012 + Math.sin(a) * 0.012, 0.012 - Math.cos(a) * 0.012, Math.sin(a), -Math.cos(a), 'side']); }
  for (let i = 1; i <= 12; i++) outer.push([H, 0.012 + (hb - t / 2 - 0.012) * i / 12, 1, 0, 'side']);
  for (let i = 1; i <= 8; i++) { const a = i / 8 * Math.PI; outer.push([H - t / 2 + Math.cos(a) * t / 2, hb - t / 2 + Math.sin(a) * t / 2, Math.cos(a), Math.sin(a), 'side']); }
  for (let i = 0; i <= 16; i++) inner.push([H - t, hb - t / 2 - (hb - t * 1.5) * i / 16, -1, 0, 'side']);
  for (let i = 0; i <= 10; i++) inner.push([(H - t) * (1 - i / 10) + 0.004, t, 0, 1, 'top']);
  return { outer: sweep(outer, corner), inner: sweep(inner, corner) };
}

/* ---------- ribbon: a thin two-sided strip along a framed curve ---------- */

// at(u, v) returns { p, n }: centre-sheet position and normal for u along 0..1, v across 0..1
function strip({ at, nu, nv, thickness = 0.008, len, width, bend = () => 0, phase = 0, notch = 0 }) {
  const pos = [], uv = [], bd = [], idx = [];
  const grid = side => {
    const base = pos.length / 3;
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const v = j / nv, u = (i / nu) * (1 - notch * (1 - Math.abs(2 * v - 1)));
      const { p, n } = at(u, v);
      const edge = Math.min(1, Math.min(v, 1 - v) * nv * 0.999 + 0.45); // thin the selvedge
      const o = side * thickness / 2 * edge;
      pos.push(p.x + n.x * o, p.y + n.y * o, p.z + n.z * o);
      uv.push(u * len, (v - 0.5) * width);
      bd.push(bend(u), phase, v);
    }
    const w = nv + 1;
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const a = base + i * w + j, b = a + w;
      side > 0 ? idx.push(a, a + 1, b, b, a + 1, b + 1) : idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    return base;
  };
  const f = grid(1), b = grid(-1), w = nv + 1;
  // selvedge walls
  const wall = (list, flip) => {
    const base = pos.length / 3;
    list.forEach(([q, r]) => {
      for (const k of [q, r]) { pos.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]); uv.push(uv[k * 2], uv[k * 2 + 1]); bd.push(bd[k * 3], bd[k * 3 + 1], bd[k * 3 + 2]); }
    });
    for (let i = 0; i < list.length - 1; i++) {
      const a = base + i * 2;
      flip ? idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2) : idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  };
  const L = [], R = [], E = [];
  for (let i = 0; i <= nu; i++) { L.push([f + i * w, b + i * w]); R.push([f + i * w + nv, b + i * w + nv]); }
  for (let j = 0; j <= nv; j++) E.push([f + nu * w + j, b + nu * w + j]);
  wall(L, true); wall(R, false); wall(E, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aBend', new THREE.Float32BufferAttribute(bd, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// flat ribbon in a plane: pts are [r, y], swept with width along `across`
function curveStrip(pts, toWorld, opts) {
  const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], 0)), false, opts.type || 'centripetal');
  c.arcLengthDivisions = 400;
  const len = c.getLength();
  const P = new THREE.Vector3(), T = new THREE.Vector3();
  const at = (u, v) => {
    c.getPointAt(Math.min(1, Math.max(0, u)), P); c.getTangentAt(Math.min(1, Math.max(0, u)), T);
    const s = v - 0.5;
    const w = opts.width * (opts.pinch ? opts.pinch(u) : 1);
    const gather = opts.pinch ? 1 - opts.pinch(u) : 0;
    const roll = (opts.roll || 0) * Math.sin(u * Math.PI);
    // plane basis: T along, B across (z), N = B x T
    const nx = -T.y, ny = T.x;
    const lift = gather * 0.085 * Math.cos(s * Math.PI * 5 + (opts.phase || 0) * 9) // pleats where the knot grabs it
      + (opts.cup || 0) * (s * s - 0.08)
      + (opts.wave || 0) * Math.sin(u * 17 + s * 3 + (opts.phase || 0) * 30);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const bx = nx * sr, by = ny * sr, bz = cr;       // rolled across-vector
    const mx = nx * cr, my = ny * cr, mz = -sr;      // rolled normal
    const p = new THREE.Vector3(P.x + bx * s * w + mx * lift, P.y + by * s * w + my * lift, bz * s * w + mz * lift);
    const n = new THREE.Vector3(mx, my, mz);
    return { p: toWorld(p), n: toWorld(n, true) };
  };
  return strip({ at, len, ...opts });
}

const LOOP = [[0.02, 0.0], [0.2, -0.05], [0.46, -0.04], [0.74, 0.08], [0.93, 0.3], [0.97, 0.58], [0.84, 0.86], [0.6, 1.0], [0.36, 0.86], [0.16, 0.46], [0.03, 0.12]];

function loop({ az, el, L, H, W, roll, phase, cup, y = 0 }) {
  const ce = Math.cos(el), se = Math.sin(el), ca = Math.cos(az), sa = Math.sin(az);
  const toWorld = (p, dir) => {
    const r = p.x * ce - p.y * se, h = p.x * se + p.y * ce;
    p.set(r * ca - p.z * sa, h + (dir ? 0 : y), r * sa + p.z * ca);
    return p;
  };
  return curveStrip(LOOP.map(([r, h]) => [r * L, h * H]), toWorld, {
    nu: 54, nv: 8, width: W, thickness: 0.009, roll, phase, cup, wave: 0.0035,
    pinch: u => 0.42 + 0.58 * Math.min(smooth(0, 0.26, u), smooth(0, 0.3, 1 - u)),
    bend: u => Math.sin(u * Math.PI)
  });
}

export function bowGeometries() {
  const R = rng(20), list = [], j = (a) => (R() - 0.5) * 2 * a;
  const tier = (n, off, el, L, H, W, y) => {
    for (let i = 0; i < n; i++) list.push(loop({
      az: off + i / n * Math.PI * 2 + j(0.09), el: el + j(0.07), L: L * (1 + j(0.07)), H: H * (1 + j(0.1)),
      W: W * (1 + j(0.04)), roll: j(0.22), phase: R(), cup: 0.06 + R() * 0.1, y
    }));
  };
  tier(8, 0.2, 0.04, 0.98, 0.5, 0.34, 0.03);
  tier(7, 0.62, 0.4, 0.92, 0.48, 0.33, 0.06);
  tier(6, 0.1, 0.8, 0.84, 0.44, 0.31, 0.09);
  tier(4, 0.8, 1.2, 0.72, 0.36, 0.28, 0.12);
  return list;
}

export function tailGeometries() {
  const edge = DIM.lid + 0.02;
  const make = (az, len, phase, w) => {
    const near = Math.round(az / (Math.PI / 2)) * Math.PI / 2, k = 1 / Math.cos(az - near), e = edge * k;
    const ca = Math.cos(az), sa = Math.sin(az);
    const toWorld = p => p.set(p.x * ca - p.z * sa, p.y, p.x * sa + p.z * ca);
    const pts = [[0.05, 0.05], [0.3, 0.035], [0.62, 0.075], [e - 0.14, 0.05], [e + 0.02, 0.045], [e + 0.1, -0.05], [e + 0.115, -0.22], [e + 0.09, -0.45], [e + 0.13, -0.45 - len * 0.4], [e + 0.1, -0.45 - len * 0.75], [e + 0.16, -0.45 - len]];
    return curveStrip(pts, toWorld, {
      nu: 90, nv: 8, width: w, thickness: 0.009, phase, cup: 0.07, wave: 0.004, roll: 0.16 * (phase > 0.5 ? 1 : -1), notch: 0.085,
      bend: u => 0.75 * smooth(0.5, 1, u) ** 1.3
    });
  };
  return [make(Math.PI / 2 - 0.36, 0.44, 0.2, 0.31), make(0.33, 0.28, 0.8, 0.31)];
}

export function lidRibbon() {
  const { lid: H, lidH: hl } = DIM, out = [];
  [0, Math.PI / 2].forEach((az, k) => {
    const o = 0.007 + k * 0.007, r = 0.03 + o, X = H + o, pts = [];
    const arc = (cx, cy, a0, a1) => { for (let i = 0; i <= 5; i++) { const a = a0 + (a1 - a0) * i / 5; pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } };
    pts.push([-X, -hl + 0.004], [-X, -hl * 0.66], [-X, -hl * 0.33]);
    arc(-X + r, o - r, Math.PI, Math.PI / 2);
    pts.push([-H * 0.6, o], [-H * 0.2, o], [H * 0.2, o], [H * 0.6, o]);
    arc(X - r, o - r, Math.PI / 2, 0);
    pts.push([X, -hl * 0.33], [X, -hl * 0.66], [X, -hl + 0.004]);
    const ca = Math.cos(az), sa = Math.sin(az);
    out.push(curveStrip(pts, p => p.set(p.x * ca - p.z * sa, p.y, p.x * sa + p.z * ca), { nu: 150, nv: 8, width: DIM.ribbon, thickness: 0.009, phase: 0 }));
  });
  return out;
}

export function baseRibbon() {
  const { base: H, height: hb, wall: t } = DIM, out = [], o = 0.007, r = t / 2 + o;
  for (let k = 0; k < 4; k++) {
    const pts = [[H + o, 0.004], [H + o, hb * 0.25], [H + o, hb * 0.5], [H + o, hb * 0.75]];
    for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI; pts.push([H - t / 2 + Math.cos(a) * r, hb - t / 2 + Math.sin(a) * r]); }
    pts.push([H - t - o, hb - 0.12], [H - t - o, hb - 0.24]);
    const ca = Math.cos(k * Math.PI / 2), sa = Math.sin(k * Math.PI / 2);
    out.push(curveStrip(pts, p => p.set(p.x * ca - p.z * sa, p.y, p.x * sa + p.z * ca), { nu: 70, nv: 6, width: DIM.ribbon, thickness: 0.009, phase: 0 }));
  }
  return out;
}

/* ---------- crinkle-cut paper shred ---------- */

export function shredGeometry(seed) {
  const R = rng(seed), folds = 9 + Math.floor(R() * 4), len = 0.42 + R() * 0.3, w = 0.03 + R() * 0.012, curl = (R() - 0.5) * 2.4, dip = R() * 0.1;
  const pos = [], idx = [], uv = [];
  let x = 0, z = 0;
  for (let i = 0; i <= folds; i++) {
    const a = (i / folds - 0.5) * curl, y = (i % 2 ? 1 : -1) * 0.016 - dip * (i / folds - 0.5) ** 2 * 4;
    if (i) { x += Math.cos(a) * len / folds; z += Math.sin(a) * len / folds; }
    const nx = -Math.sin(a) * w / 2, nz = Math.cos(a) * w / 2;
    pos.push(x - len / 2 + nx, y, z + nz, x - len / 2 - nx, y, z - nz); uv.push(i, 0, i, 1);
    if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k, k - 1, k + 1); }
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g = g.toNonIndexed(); g.computeVertexNormals(); // hard creases
  return g;
}

export function merge(list) {
  const names = Object.keys(list[0].attributes), out = new THREE.BufferGeometry();
  let nv = 0, ni = 0;
  list.forEach(g => { nv += g.attributes.position.count; ni += g.index.count; });
  for (const k of names) {
    const s = list[0].attributes[k].itemSize, a = new Float32Array(nv * s);
    let o = 0; list.forEach(g => { a.set(g.attributes[k].array, o); o += g.attributes[k].array.length; });
    out.setAttribute(k, new THREE.BufferAttribute(a, s));
  }
  const ix = new Uint32Array(ni); let vo = 0, io = 0;
  list.forEach(g => { const a = g.index.array; for (let i = 0; i < a.length; i++) ix[io++] = a[i] + vo; vo += g.attributes.position.count; });
  out.setIndex(new THREE.BufferAttribute(ix, 1));
  return out;
}

// everything that carries baked shading, in one fixed order
export function buildParts() {
  const lid = lidGeometry(), base = baseGeometry();
  return {
    bow: merge([...bowGeometries(), ...tailGeometries()]),
    lidOuter: lid.outer, lidInner: lid.inner, lidRibbon: merge(lidRibbon()),
    baseOuter: base.outer, baseInner: base.inner, baseRibbon: merge(baseRibbon())
  };
}
