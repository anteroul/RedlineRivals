// Generates the game's models as glTF binaries: six cars (assets/cars/*.glb) and three tracks (assets/tracks/*.glb),
// all procedural and deterministic. `TRACKS` (control points and themes) is also what tools/generate.mjs turns into the
// racing line scripts read (scripts/TrackData.ts), so the road the cars drive on is the road that's drawn.
//   node tools/models.mjs   (writes the .glb files; generate.mjs runs it too)
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const ENGINE = resolve(process.env.MESSIER_ENGINE ?? join(here, '../../messier-engine'));
const { GlbBuilder, png } = await import(pathToFileURL(join(ENGINE, 'scripts/glb.mjs')).href);

// ---- random and math

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

// ---- geometry: flat-shaded triangles with their own vertices

class Geo {
  positions = [];
  normals = [];
  uvs = [];
  indices = [];

  /** A triangle; flipped if its normal points away from `facing` (when given). */
  tri(a, b, c, ua = [0, 0], ub = [1, 0], uc = [1, 1], facing = null) {
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (facing && dot(n, facing) < 0) {
      [b, c] = [c, b];
      [ub, uc] = [uc, ub];
      n = [-n[0], -n[1], -n[2]];
    }
    const base = this.positions.length / 3;
    for (const [p, uv] of [[a, ua], [b, ub], [c, uc]]) {
      this.positions.push(...p);
      this.normals.push(...n);
      this.uvs.push(...uv);
    }
    this.indices.push(base, base + 1, base + 2);
  }

  /** A quad a-b-c-d (in order around it), facing `facing`. */
  quad(a, b, c, d, uv = [[0, 0], [1, 0], [1, 1], [0, 1]], facing = null) {
    const f = facing ?? norm(cross(sub(b, a), sub(c, a)));
    this.tri(a, b, c, uv[0], uv[1], uv[2], f);
    this.tri(a, c, d, uv[0], uv[2], uv[3], f);
  }

  /**
   * A box at `c` with `size`, turned `rotY` radians about Y. `uvScale` (meters per texture repeat) maps each face by
   * its own size, so windows and stripes keep their size on boxes of any size; 0 maps every face to the whole texture.
   */
  box(c, size, rotY = 0, uvScale = 0, faces = 'all') {
    const [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
    const cs = Math.cos(rotY), sn = Math.sin(rotY);
    const P = (x, y, z) => [c[0] + x * cs + z * sn, c[1] + y, c[2] - x * sn + z * cs];
    const D = (x, y, z) => [x * cs + z * sn, y, -x * sn + z * cs];
    const uv = (w, h) => (uvScale ? [[0, h / uvScale], [w / uvScale, h / uvScale], [w / uvScale, 0], [0, 0]] : [[0, 1], [1, 1], [1, 0], [0, 0]]);
    // Side faces: bottom-left, bottom-right, top-right, top-left seen from outside.
    this.quad(P(-hx, -hy, hz), P(hx, -hy, hz), P(hx, hy, hz), P(-hx, hy, hz), uv(size[0], size[1]), D(0, 0, 1));
    this.quad(P(hx, -hy, -hz), P(-hx, -hy, -hz), P(-hx, hy, -hz), P(hx, hy, -hz), uv(size[0], size[1]), D(0, 0, -1));
    this.quad(P(hx, -hy, hz), P(hx, -hy, -hz), P(hx, hy, -hz), P(hx, hy, hz), uv(size[2], size[1]), D(1, 0, 0));
    this.quad(P(-hx, -hy, -hz), P(-hx, -hy, hz), P(-hx, hy, hz), P(-hx, hy, -hz), uv(size[2], size[1]), D(-1, 0, 0));
    const flat = uvScale ? [[0, 0], [0.02, 0], [0.02, 0.02], [0, 0.02]] : undefined; // roofs: one texel of the map
    this.quad(P(-hx, hy, hz), P(hx, hy, hz), P(hx, hy, -hz), P(-hx, hy, -hz), flat, [0, 1, 0]);
    if (faces === 'all') this.quad(P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, -hy, hz), P(-hx, -hy, hz), flat, [0, -1, 0]);
  }

  /** A cylinder along `axis` ('x' or 'y') centred at c. */
  cylinder(c, radius, length, sides = 16, axis = 'y', caps = true) {
    const P = (a, h) => {
      const u = Math.cos(a) * radius, v = Math.sin(a) * radius;
      return axis === 'y' ? [c[0] + u, c[1] + h, c[2] + v] : [c[0] + h, c[1] + u, c[2] + v];
    };
    const out = (a) => (axis === 'y' ? [Math.cos(a), 0, Math.sin(a)] : [0, Math.cos(a), Math.sin(a)]);
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2;
      this.quad(P(a0, -length / 2), P(a1, -length / 2), P(a1, length / 2), P(a0, length / 2), undefined, out((a0 + a1) / 2));
      if (caps) {
        const capN = axis === 'y' ? [0, 1, 0] : [1, 0, 0];
        this.tri(axis === 'y' ? [c[0], c[1] + length / 2, c[2]] : [c[0] + length / 2, c[1], c[2]], P(a0, length / 2), P(a1, length / 2), [0.5, 0.5], [1, 0], [1, 1], capN);
        this.tri(axis === 'y' ? [c[0], c[1] - length / 2, c[2]] : [c[0] - length / 2, c[1], c[2]], P(a0, -length / 2), P(a1, -length / 2), [0.5, 0.5], [1, 0], [1, 1], capN.map((x) => -x));
      }
    }
  }

  /** A prism: a footprint polygon [[x, z]…] extruded from y0 to y1, its top scaled by `taper`. */
  prism(center, footprint, y0, y1, taper = 1, uvScale = 8) {
    const n = footprint.length;
    const bottom = footprint.map(([x, z]) => [center[0] + x, y0, center[2] + z]);
    const top = footprint.map(([x, z]) => [center[0] + x * taper, y1, center[2] + z * taper]);
    let u = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const w = Math.hypot(bottom[j][0] - bottom[i][0], bottom[j][2] - bottom[i][2]);
      const mid = [(bottom[i][0] + bottom[j][0]) / 2 - center[0], 0, (bottom[i][2] + bottom[j][2]) / 2 - center[2]];
      const h = (y1 - y0) / uvScale;
      this.quad(bottom[i], bottom[j], top[j], top[i], [[u, h], [u + w / uvScale, h], [u + w / uvScale, 0], [u, 0]], norm(mid));
      u += w / uvScale;
    }
    const tc = [center[0], y1, center[2]];
    for (let i = 0; i < n; i++) this.tri(tc, top[i], top[(i + 1) % n], [0, 0], [0.02, 0], [0.02, 0.02], [0, 1, 0]);
  }

  /**
   * A lofted shell through cross-sections [z, halfWidth, bottomY, topY, topWidthFraction] (front first). Each section
   * is an octagon-like ring, so cars come out as faceted, low-poly shapes; the ends are capped.
   */
  loft(sections, closeBottom = true) {
    const ring = ([z, hw, yb, yt, tw]) => {
      const lower = yb + Math.min(0.14, (yt - yb) * 0.3);
      const upper = yt - Math.min(0.12, (yt - yb) * 0.3);
      return [
        [-hw * 0.9, yb, z], [-hw, lower, z], [-hw, upper, z], [-hw * tw, yt, z],
        [hw * tw, yt, z], [hw, upper, z], [hw, lower, z], [hw * 0.9, yb, z],
      ];
    };
    const rings = sections.map(ring);
    const m = rings[0].length;
    for (let s = 0; s + 1 < rings.length; s++) {
      const a = rings[s], b = rings[s + 1];
      const cz = (sections[s][0] + sections[s + 1][0]) / 2;
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        if (j === 0 && !closeBottom) continue;
        const mid = [(a[i][0] + a[j][0]) / 2, (a[i][1] + a[j][1]) / 2 - (sections[s][2] + sections[s][3]) / 2, 0];
        const out = i === m - 1 ? [0, -1, 0] : norm(mid);
        this.quad(a[i], a[j], b[j], b[i], undefined, out);
        void cz;
      }
    }
    for (const [r, dir] of [[rings[0], [0, 0, -1]], [rings[rings.length - 1], [0, 0, 1]]]) {
      const c = [0, (r[0][1] + r[3][1]) / 2, r[0][2]];
      for (let i = 0; i < m; i++) this.tri(c, r[i], r[(i + 1) % m], [0.5, 0.5], [0, 0], [1, 0], dir);
    }
  }

  get empty() {
    return this.indices.length === 0;
  }
}

// ---- glTF assembly

class Model {
  materials = [];
  nodes = [];
  meshes = [];
  textures = [];
  images = [];
  builder = new GlbBuilder();

  /** A material: color (linear RGBA), metallic, roughness, emissive [r, g, b], strength, textures as PNG buffers. */
  material(name, o) {
    const m = {
      name,
      pbrMetallicRoughness: { baseColorFactor: o.color ?? [1, 1, 1, 1], metallicFactor: o.metallic ?? 0, roughnessFactor: o.roughness ?? 0.6 },
    };
    if (o.texture) m.pbrMetallicRoughness.baseColorTexture = { index: this.texture(o.texture) };
    if (o.emissive) m.emissiveFactor = o.emissive;
    if (o.emissiveTexture) m.emissiveTexture = { index: this.texture(o.emissiveTexture) };
    if (o.strength) m.extensions = { KHR_materials_emissive_strength: { emissiveStrength: o.strength } };
    if (o.unlit) m.extensions = { ...(m.extensions ?? {}), KHR_materials_unlit: {} };
    if (o.blend) m.alphaMode = 'BLEND';
    if (o.doubleSided) m.doubleSided = true;
    this.materials.push(m);
    return this.materials.length - 1;
  }

  texture(pngBuffer) {
    if (!this._texCache) this._texCache = new Map();
    const hit = this._texCache.get(pngBuffer);
    if (hit !== undefined) return hit;
    const view = this.builder.addView(pngBuffer);
    this.images.push({ bufferView: view, mimeType: 'image/png' });
    this.textures.push({ source: this.images.length - 1, sampler: 0 });
    this._texCache.set(pngBuffer, this.textures.length - 1);
    return this.textures.length - 1;
  }

  /** A node; with `geo` it draws that geometry in `material`. Returns its index. */
  node(name, { geo, material, translation, rotation, children } = {}) {
    const n = { name };
    if (geo && !geo.empty) {
      this.meshes.push(this.builder.addMesh(name, geo, material));
      n.mesh = this.meshes.length - 1;
    }
    if (translation) n.translation = translation;
    if (rotation) n.rotation = rotation;
    if (children?.length) n.children = children;
    this.nodes.push(n);
    return this.nodes.length - 1;
  }

  write(file, root) {
    const gltf = {
      asset: { version: '2.0', generator: 'Redline Rivals tools/models.mjs' },
      extensionsUsed: ['KHR_materials_emissive_strength', 'KHR_materials_unlit'],
      scene: 0,
      scenes: [{ nodes: [root] }],
      nodes: this.nodes,
      meshes: this.meshes,
      materials: this.materials,
    };
    if (this.textures.length) {
      gltf.textures = this.textures;
      gltf.images = this.images;
      gltf.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
    }
    return this.builder.write(file, gltf);
  }
}

// ---- textures (PNG)

const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));

function asphaltTexture(lines) {
  const r = rng(5);
  const noise = Array.from({ length: 256 * 256 }, () => r());
  return png(256, 256, (x, y) => {
    const n = noise[y * 256 + x] * 22 + noise[((y * 7) % 256) * 256 + ((x * 3) % 256)] * 10;
    let v = 58 + n;
    if (lines) {
      const edge = x < 8 || x >= 248;
      const centre = Math.abs(x - 128) < 3 && y % 128 < 64;
      if (edge || centre) v = 205 + n * 0.5;
    }
    return [clamp255(v), clamp255(v), clamp255(v + 3), 255];
  });
}

function stripeTexture(a, b) {
  return png(64, 64, (x, y) => (y < 32 ? [...a, 255] : [...b, 255]));
}

function checkerTexture() {
  return png(128, 32, (x, y) => ((Math.floor(x / 16) + Math.floor(y / 16)) % 2 ? [240, 240, 240, 255] : [20, 20, 20, 255]));
}

function noiseTexture(seed, base, spread) {
  const r = rng(seed);
  return png(128, 128, () => {
    const n = (r() - 0.5) * spread;
    return [clamp255(base[0] + n), clamp255(base[1] + n), clamp255(base[2] + n * 0.8), 255];
  });
}

/** Facade windows: `lit` gives the emissive map (lit windows in `color`), otherwise the base map. */
function windowTexture(seed, lit, color, facade = [40, 42, 48]) {
  const r = rng(seed);
  const on = Array.from({ length: 64 }, () => r() < 0.45);
  return png(64, 64, (x, y) => {
    const cx = Math.floor(x / 16), cy = Math.floor(y / 16);
    const inWin = x % 16 >= 3 && x % 16 < 13 && y % 16 >= 4 && y % 16 < 12;
    if (lit) return inWin && on[cy * 4 + cx] ? [...color, 255] : [0, 0, 0, 255];
    return inWin ? [18, 22, 30, 255] : [...facade, 255];
  });
}

function radialTexture(color) {
  return png(64, 64, (x, y) => {
    const d = Math.hypot(x - 31.5, y - 31.5) / 32;
    const a = Math.max(0, 1 - d) ** 1.8;
    return [...color, clamp255(a * 255)];
  });
}

function bannerTexture(colorA, colorB) {
  return png(128, 32, (x, y) => {
    const stripe = (Math.floor((x + y) / 8) % 2) === 0;
    return stripe ? [...colorA, 255] : [...colorB, 255];
  });
}

// ---- cars

export const CARS = [
  {
    id: 'kestrel',
    name: 'Kestrel RS',
    wheelbase: 2.5,
    wheelX: 0.78,
    wheelR: 0.33,
    body: [
      [-2.05, 0.8, 0.3, 0.62, 0.8],
      [-1.75, 0.88, 0.25, 0.78, 0.86],
      [-0.8, 0.9, 0.25, 0.88, 0.88],
      [1.6, 0.9, 0.27, 0.92, 0.88],
      [2.05, 0.86, 0.3, 0.9, 0.86],
    ],
    cabin: [
      [-0.75, 0.8, 0.86, 0.88, 0.9],
      [0.0, 0.74, 0.88, 1.38, 0.78],
      [1.5, 0.74, 0.9, 1.36, 0.8],
      [2.0, 0.82, 0.9, 0.94, 0.88],
    ],
  },
  {
    id: 'vesper',
    name: 'Vesper GT',
    wheelbase: 2.7,
    wheelX: 0.82,
    wheelR: 0.35,
    body: [
      [-2.25, 0.8, 0.28, 0.55, 0.8],
      [-1.9, 0.92, 0.22, 0.72, 0.85],
      [-0.9, 0.95, 0.22, 0.82, 0.88],
      [0.6, 0.95, 0.22, 0.86, 0.88],
      [1.8, 0.93, 0.24, 0.88, 0.86],
      [2.25, 0.85, 0.3, 0.8, 0.8],
    ],
    cabin: [
      [-0.85, 0.8, 0.8, 0.82, 0.9],
      [-0.1, 0.74, 0.82, 1.24, 0.75],
      [0.7, 0.72, 0.84, 1.22, 0.74],
      [1.6, 0.8, 0.86, 0.88, 0.9],
    ],
  },
  {
    id: 'brute',
    name: 'Brute V8',
    wheelbase: 2.85,
    wheelX: 0.86,
    wheelR: 0.37,
    scoop: true,
    body: [
      [-2.4, 0.9, 0.3, 0.78, 0.92],
      [-2.2, 0.96, 0.25, 0.85, 0.94],
      [0.0, 0.97, 0.25, 0.9, 0.94],
      [1.9, 0.97, 0.27, 0.92, 0.94],
      [2.4, 0.93, 0.32, 0.9, 0.92],
    ],
    cabin: [
      [-0.25, 0.82, 0.88, 0.9, 0.9],
      [0.35, 0.76, 0.9, 1.3, 0.8],
      [1.25, 0.76, 0.9, 1.3, 0.8],
      [1.75, 0.82, 0.9, 0.94, 0.9],
    ],
  },
  {
    id: 'nimbus',
    name: 'Nimbus E',
    wheelbase: 2.75,
    wheelX: 0.84,
    wheelR: 0.34,
    electric: true,
    body: [
      [-2.3, 0.78, 0.28, 0.6, 0.75],
      [-1.95, 0.88, 0.24, 0.74, 0.84],
      [-0.9, 0.92, 0.24, 0.8, 0.88],
      [0.8, 0.92, 0.24, 0.82, 0.88],
      [1.9, 0.9, 0.26, 0.84, 0.86],
      [2.3, 0.84, 0.3, 0.8, 0.82],
    ],
    cabin: [
      [-1.1, 0.8, 0.78, 0.8, 0.9],
      [-0.3, 0.76, 0.8, 1.26, 0.74],
      [1.0, 0.74, 0.82, 1.24, 0.72],
      [2.0, 0.8, 0.82, 0.86, 0.88],
    ],
  },
  {
    id: 'rook',
    name: 'Rook RX',
    wheelbase: 2.45,
    wheelX: 0.8,
    wheelR: 0.36,
    foglights: true,
    body: [
      [-1.95, 0.82, 0.34, 0.7, 0.8],
      [-1.7, 0.9, 0.3, 0.9, 0.86],
      [-0.6, 0.92, 0.3, 0.94, 0.88],
      [1.5, 0.92, 0.3, 0.96, 0.88],
      [1.95, 0.88, 0.34, 0.94, 0.86],
    ],
    cabin: [
      [-0.6, 0.84, 0.92, 0.94, 0.9],
      [0.1, 0.8, 0.94, 1.5, 0.82],
      [1.55, 0.8, 0.96, 1.48, 0.82],
      [1.9, 0.84, 0.94, 1.2, 0.86],
    ],
  },
  {
    id: 'phantom',
    name: 'Phantom 9',
    wheelbase: 2.8,
    wheelX: 0.9,
    wheelR: 0.36,
    body: [
      [-2.45, 0.86, 0.22, 0.46, 0.7],
      [-2.1, 0.96, 0.2, 0.62, 0.82],
      [-0.6, 1.0, 0.2, 0.74, 0.86],
      [1.2, 1.02, 0.2, 0.8, 0.88],
      [2.1, 1.0, 0.22, 0.82, 0.88],
      [2.45, 0.96, 0.26, 0.8, 0.86],
    ],
    cabin: [
      [-1.0, 0.72, 0.7, 0.72, 0.9],
      [-0.3, 0.7, 0.72, 1.12, 0.7],
      [0.6, 0.7, 0.75, 1.12, 0.7],
      [1.6, 0.76, 0.78, 0.84, 0.88],
    ],
  },
];

function buildCar(spec, file) {
  const m = new Model();
  const paint = m.material('Paint', { color: [0.5, 0.5, 0.52, 1], metallic: 0.6, roughness: 0.28 });
  const glass = m.material('Glass', { color: [0.02, 0.025, 0.035, 1], metallic: 0.3, roughness: 0.05 });
  const trimMat = m.material('Trim', { color: [0.03, 0.03, 0.035, 1], roughness: 0.55 });
  const lamp = m.material('Headlights', { color: [1, 1, 1, 1], emissive: [1, 0.95, 0.85], strength: 4 });
  const tail = m.material('Taillights', { color: [0.5, 0, 0, 1], emissive: [1, 0.05, 0.03], strength: 3 });
  const tire = m.material('Tire', { color: [0.025, 0.025, 0.025, 1], roughness: 0.9 });
  const rim = m.material('Rim', { color: [0.75, 0.76, 0.78, 1], metallic: 1, roughness: 0.25 });

  const front = spec.body[0][0], rear = spec.body[spec.body.length - 1][0];
  const body = new Geo();
  body.loft(spec.body);
  if (spec.scoop) body.box([0, 0.95, -1.2], [0.6, 0.14, 0.9]);
  const cabin = new Geo();
  cabin.loft(spec.cabin, false);

  const trim = new Geo();
  const hw = spec.body[2][1];
  trim.box([0, 0.2, (front + rear) / 2], [hw * 1.7, 0.16, rear - front - 0.3]); // underbody
  trim.box([0, 0.38, front + 0.02], [hw * 1.1, 0.16, 0.08]); // grille
  trim.box([0, 0.36, rear - 0.02], [hw * 1.3, 0.14, 0.08]); // diffuser
  const mirrorZ = spec.cabin[0][0] + 0.15;
  for (const s of [-1, 1]) trim.box([s * (spec.cabin[0][1] + 0.16), spec.cabin[0][2] + 0.03, mirrorZ], [0.16, 0.09, 0.12]);
  // Exhausts (none on the electric car)
  if (!spec.electric) for (const s of [-1, 1]) trim.cylinder([s * 0.45, 0.3, rear + 0.02], 0.055, 0.14, 8, 'y', true);

  const lights = new Geo();
  for (const s of [-1, 1]) lights.box([s * hw * 0.62, spec.body[1][3] - 0.12, front + 0.12], [0.36, 0.1, 0.16]);
  // Rally spotlights in the grille.
  if (spec.foglights) for (const s of [-1, 1]) lights.box([s * hw * 0.3, spec.body[0][2] + 0.14, front - 0.02], [0.18, 0.14, 0.08]);
  const tails = new Geo();
  tails.box([0, spec.body[spec.body.length - 1][3] - 0.12, rear + 0.01], [hw * 1.6, 0.08, 0.06]);

  const spoiler = new Geo();
  const deckY = spec.body[spec.body.length - 2][3];
  spoiler.box([0, deckY + 0.3, rear - 0.28], [hw * 1.75, 0.05, 0.34]);
  for (const s of [-1, 1]) {
    spoiler.box([s * hw * 0.6, deckY + 0.14, rear - 0.25], [0.06, 0.28, 0.12]);
    spoiler.box([s * hw * 0.88, deckY + 0.36, rear - 0.28], [0.03, 0.16, 0.36]);
  }

  // Wheels: a pivot node per wheel (scripts spin and steer it) with a tire and a rim.
  const tireGeo = new Geo();
  tireGeo.cylinder([0, 0, 0], spec.wheelR, 0.26, 18, 'x', true);
  const rimGeo = new Geo();
  rimGeo.cylinder([0.11, 0, 0], spec.wheelR * 0.68, 0.06, 10, 'x', true);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    rimGeo.box([0.13, Math.cos(a) * spec.wheelR * 0.35, Math.sin(a) * spec.wheelR * 0.35], [0.04, 0.06, spec.wheelR * 0.62], -0);
  }
  const wheels = [];
  for (const [label, x, z] of [
    ['Wheel FL', -spec.wheelX, -spec.wheelbase / 2],
    ['Wheel FR', spec.wheelX, -spec.wheelbase / 2],
    ['Wheel RL', -spec.wheelX, spec.wheelbase / 2],
    ['Wheel RR', spec.wheelX, spec.wheelbase / 2],
  ]) {
    // The rim faces outward: on the left side the wheel is turned half a turn about Y.
    const rotation = x < 0 ? [0, 1, 0, 0] : undefined;
    const t = m.node(`${label} Tire`, { geo: tireGeo, material: tire });
    const r = m.node(`${label} Rim`, { geo: rimGeo, material: rim, rotation });
    wheels.push(m.node(label, { translation: [x, spec.wheelR, z], children: [t, r] }));
  }

  const kids = [
    m.node('Body', { geo: body, material: paint }),
    m.node('Cabin', { geo: cabin, material: glass }),
    m.node('Trim', { geo: trim, material: trimMat }),
    m.node('Headlights', { geo: lights, material: lamp }),
    m.node('Taillights', { geo: tails, material: tail }),
    m.node('Spoiler', { geo: spoiler, material: paint }),
    m.node('Exhaust', { translation: [0, 0.3, rear + 0.1] }),
    ...wheels,
  ];
  const root = m.node(spec.name, { children: kids });
  return m.write(file, root);
}

// ---- tracks

export const ROAD_HALF_WIDTH = 7;
export const CURB_WIDTH = 1.2;
export const BARRIER_OFFSET = ROAD_HALF_WIDTH + 2.4; // centre of the barrier from the racing line
export const SAMPLE_STEP = 3;

export const TRACKS = [
  {
    id: 'harbor',
    name: 'Harbor Loop',
    theme: 'harbor',
    points: [
      [0, 150], [0, -50], [20, -120], [80, -150], [150, -130], [180, -70], [150, -10], [170, 60], [230, 90],
      [245, 160], [190, 215], [100, 210], [40, 200],
    ],
  },
  {
    id: 'canyon',
    name: 'Sunset Canyon',
    theme: 'canyon',
    points: [
      [0, 200], [0, -150], [60, -260], [180, -250], [235, -150], [320, -115], [400, -200], [480, -150], [470, -20],
      [380, 40], [300, 120], [360, 220], [300, 320], [160, 330], [60, 300],
    ],
  },
  {
    id: 'neon',
    name: 'Neon Heights',
    theme: 'neon',
    points: [
      [0, 120], [0, -60], [30, -115], [90, -105], [115, -40], [170, -25], [205, -100], [265, -125], [305, -60],
      [285, 20], [215, 60], [235, 135], [175, 200], [110, 180], [65, 230], [10, 210],
    ],
  },
];

/** The closed Catmull-Rom spline through the control points, resampled every SAMPLE_STEP meters: [[x, z]…]. */
export function sampleTrack(points) {
  const dense = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n], p1 = points[i], p2 = points[(i + 1) % n], p3 = points[(i + 2) % n];
    for (let k = 0; k < 40; k++) {
      const t = k / 40, t2 = t * t, t3 = t2 * t;
      dense.push([0, 1].map((c) =>
        0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3),
      ));
    }
  }
  let total = 0;
  const cum = [0];
  for (let i = 0; i < dense.length; i++) {
    const a = dense[i], b = dense[(i + 1) % dense.length];
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cum.push(total);
  }
  const count = Math.round(total / SAMPLE_STEP);
  const step = total / count;
  const out = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const s = k * step;
    while (cum[j + 1] < s) j++;
    const a = dense[j], b = dense[(j + 1) % dense.length];
    const t = (s - cum[j]) / (cum[j + 1] - cum[j]);
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

/** Per sample: position, unit tangent and right vector, and the curvature (1/m). */
export function trackFrames(samples) {
  const n = samples.length;
  return samples.map((p, i) => {
    const a = samples[(i - 1 + n) % n], b = samples[(i + 1) % n];
    const t = norm([b[0] - a[0], 0, b[1] - a[1]]);
    const ta = norm([p[0] - a[0], 0, p[1] - a[1]]), tb = norm([b[0] - p[0], 0, b[1] - p[1]]);
    const turn = Math.atan2(ta[0] * tb[2] - ta[2] * tb[0], dot(ta, tb));
    return { p, t: [t[0], t[2]], r: [-t[2], t[0]], k: turn / SAMPLE_STEP };
  });
}

/** Problems with a layout: corners too tight for the road, or parts of the track that come too close. */
export function checkTrack(track) {
  const s = sampleTrack(track.points);
  const f = trackFrames(s);
  const problems = [];
  const minR = Math.min(...f.map((x) => 1 / Math.max(1e-6, Math.abs(x.k))));
  if (minR < ROAD_HALF_WIDTH * 2.2) problems.push(`tightest radius ${minR.toFixed(1)} m`);
  const n = s.length;
  const gap = (BARRIER_OFFSET + 1) * 2;
  for (let i = 0; i < n; i += 2) {
    for (let j = i + 40; j < n; j += 2) {
      if (n - j + i < 40) continue;
      const d = Math.hypot(s[i][0] - s[j][0], s[i][1] - s[j][1]);
      if (d < gap) {
        problems.push(`samples ${i} and ${j} are ${d.toFixed(1)} m apart`);
        j += 20;
      }
    }
  }
  return { length: n * SAMPLE_STEP, minRadius: minR, problems };
}

function distanceToTrack(samples, x, z) {
  let best = Infinity;
  for (const p of samples) best = Math.min(best, (p[0] - x) ** 2 + (p[1] - z) ** 2);
  return Math.sqrt(best);
}

const THEMES = {
  harbor: {
    ground: [70, 72, 76],
    shoulder: [0.09, 0.09, 0.1, 1],
    barrier: { a: [210, 210, 205], b: [190, 40, 30] },
    barrierEmissive: null,
    lampColor: [1, 0.78, 0.45],
    banner: [[230, 40, 40], [30, 30, 30]],
  },
  canyon: {
    ground: [170, 110, 70],
    shoulder: [0.32, 0.2, 0.12, 1],
    barrier: { a: [230, 230, 225], b: [40, 90, 200] },
    barrierEmissive: null,
    lampColor: null,
    banner: [[250, 160, 30], [40, 30, 30]],
  },
  neon: {
    ground: [32, 32, 40],
    shoulder: [0.04, 0.04, 0.06, 1],
    barrier: { a: [30, 30, 40], b: [30, 30, 40] },
    barrierEmissive: [0, 1, 0.9],
    lampColor: [0.75, 0.35, 1],
    banner: [[255, 40, 200], [20, 220, 255]],
  },
};

function buildTrack(track, file) {
  const samples = sampleTrack(track.points);
  const frames = trackFrames(samples);
  const n = frames.length;
  const theme = THEMES[track.theme];
  const r = rng(track.id.length * 977 + track.points.length);
  const m = new Model();

  const road = new Geo(), shoulder = new Geo(), curbs = new Geo(), barriers = new Geo(), barrierTop = new Geo();
  const at = (i, off, y) => {
    const f = frames[i % n];
    return [f.p[0] + f.r[0] * off, y, f.p[1] + f.r[1] * off];
  };
  const up = [0, 1, 0];
  for (let i = 0; i < n; i++) {
    const v0 = (i * SAMPLE_STEP) / 12, v1 = ((i + 1) * SAMPLE_STEP) / 12;
    road.quad(at(i, -ROAD_HALF_WIDTH, 0.03), at(i, ROAD_HALF_WIDTH, 0.03), at(i + 1, ROAD_HALF_WIDTH, 0.03), at(i + 1, -ROAD_HALF_WIDTH, 0.03),
      [[0, v0], [1, v0], [1, v1], [0, v1]], up);
    const c0 = (i * SAMPLE_STEP) / 4, c1 = ((i + 1) * SAMPLE_STEP) / 4;
    for (const s of [-1, 1]) {
      const a = s * ROAD_HALF_WIDTH, b = s * (ROAD_HALF_WIDTH + CURB_WIDTH);
      curbs.quad(at(i, a, 0.05), at(i, b, 0.07), at(i + 1, b, 0.07), at(i + 1, a, 0.05), [[0, c0], [1, c0], [1, c1], [0, c1]], up);
      const o = s * (BARRIER_OFFSET - 0.3);
      shoulder.quad(at(i, b, 0.025), at(i, o, 0.025), at(i + 1, o, 0.025), at(i + 1, b, 0.025), [[0, v0], [1, v0], [1, v1], [0, v1]], up);
      // The barrier: an inner face toward the road, a top and an outer face.
      const inner = s * (BARRIER_OFFSET - 0.3), outer = s * (BARRIER_OFFSET + 0.3);
      const fi = frames[i];
      const towardRoad = [-fi.r[0] * s, 0, -fi.r[1] * s];
      const bv0 = (i * SAMPLE_STEP) / 6, bv1 = ((i + 1) * SAMPLE_STEP) / 6;
      barriers.quad(at(i, inner, 0), at(i + 1, inner, 0), at(i + 1, inner, 1.0), at(i, inner, 1.0), [[bv0, 1], [bv1, 1], [bv1, 0], [bv0, 0]], towardRoad);
      barriers.quad(at(i, outer, 0), at(i + 1, outer, 0), at(i + 1, outer, 1.0), at(i, outer, 1.0), [[bv0, 1], [bv1, 1], [bv1, 0], [bv0, 0]], towardRoad.map((x) => -x));
      barrierTop.quad(at(i, inner, 1.0), at(i + 1, inner, 1.0), at(i + 1, outer, 1.0), at(i, outer, 1.0), undefined, up);
    }
  }

  // Start line and gantry at sample 0.
  const f0 = frames[0];
  const start = new Geo();
  const s0 = [f0.p[0] - f0.t[0] * 1.2, f0.p[1] - f0.t[1] * 1.2], s1 = [f0.p[0] + f0.t[0] * 1.2, f0.p[1] + f0.t[1] * 1.2];
  const R = (p, off, y) => [p[0] + f0.r[0] * off, y, p[1] + f0.r[1] * off];
  start.quad(R(s0, -ROAD_HALF_WIDTH, 0.04), R(s0, ROAD_HALF_WIDTH, 0.04), R(s1, ROAD_HALF_WIDTH, 0.04), R(s1, -ROAD_HALF_WIDTH, 0.04),
    [[0, 0], [ROAD_HALF_WIDTH / 2, 0], [ROAD_HALF_WIDTH / 2, 1], [0, 1]], up);
  const gantry = new Geo(), banner = new Geo();
  const yaw = Math.atan2(-f0.t[0], -f0.t[1]); // rotY that turns local -Z onto the tangent
  for (const s of [-1, 1]) gantry.box(R(f0.p, s * (BARRIER_OFFSET + 1.2), 3.6), [0.6, 7.2, 0.6], yaw);
  gantry.box(R(f0.p, 0, 7.4), [(BARRIER_OFFSET + 1.5) * 2, 0.5, 0.6], yaw);
  banner.box(R(f0.p, 0, 6.3), [ROAD_HALF_WIDTH * 2 + 2, 1.6, 0.3], yaw);

  // Lamps every 42 m, alternating sides, leaning over the road, with a pool of light under each head.
  const poles = new Geo(), heads = new Geo(), pools = new Geo();
  if (theme.lampColor) {
    let side = 1;
    for (let i = 0; i < n; i += 14, side = -side) {
      const f = frames[i];
      const yawL = Math.atan2(f.r[0] * side, f.r[1] * side);
      const base = at(i, side * (BARRIER_OFFSET + 1.4), 4);
      poles.box(base, [0.22, 8, 0.22], yawL);
      const arm = at(i, side * (BARRIER_OFFSET - 0.6), 7.9);
      poles.box(arm, [0.16, 0.16, 4.2], yawL);
      const head = at(i, side * (BARRIER_OFFSET - 2.4), 7.75);
      heads.box(head, [0.5, 0.18, 1.1], yawL);
      const c = at(i, side * (BARRIER_OFFSET - 3.5), 0.06);
      const h = 7;
      pools.quad([c[0] - h, 0.06, c[2] - h], [c[0] + h, 0.06, c[2] - h], [c[0] + h, 0.06, c[2] + h], [c[0] - h, 0.06, c[2] + h], [[0, 0], [1, 0], [1, 1], [0, 1]], up);
    }
  }

  // Ground: a big square under everything.
  const xs = samples.map((p) => p[0]), zs = samples.map((p) => p[1]);
  const minX = Math.min(...xs) - 400, maxX = Math.max(...xs) + 400, minZ = Math.min(...zs) - 400, maxZ = Math.max(...zs) + 400;
  const ground = new Geo();
  const gs = 16;
  ground.quad([minX, 0, minZ], [maxX, 0, minZ], [maxX, 0, maxZ], [minX, 0, maxZ],
    [[0, 0], [(maxX - minX) / gs, 0], [(maxX - minX) / gs, (maxZ - minZ) / gs], [0, (maxZ - minZ) / gs]], up);

  // Scenery, kept clear of the track.
  const clear = (x, z, radius) => distanceToTrack(samples, x, z) > BARRIER_OFFSET + 4 + radius;
  const scatter = (count, near, far, radiusOf, place) => {
    let placed = 0;
    for (let tries = 0; placed < count && tries < count * 40; tries++) {
      const i = Math.floor(r() * n);
      const f = frames[i];
      const side = r() < 0.5 ? -1 : 1;
      const d = near + r() * (far - near);
      const x = f.p[0] + f.r[0] * side * d, z = f.p[1] + f.r[1] * side * d;
      const rad = radiusOf();
      if (!clear(x, z, rad)) continue;
      place(x, z, rad, f);
      placed++;
    }
  };
  const scenery = [];
  if (track.theme === 'harbor') {
    const colors = [[0.6, 0.08, 0.05, 1], [0.05, 0.2, 0.5, 1], [0.08, 0.35, 0.12, 1], [0.7, 0.4, 0.05, 1]];
    const containers = colors.map(() => new Geo());
    scatter(140, 16, 90, () => 7, (x, z, _rad, f) => {
      const yawC = Math.atan2(f.t[0], f.t[1]) + (r() < 0.5 ? 0 : Math.PI / 2);
      const stack = 1 + Math.floor(r() * 3);
      for (let k = 0; k < stack; k++) containers[Math.floor(r() * 4)].box([x, 1.3 + k * 2.6, z], [2.5, 2.6, 12], yawC, 2.6);
    });
    const ribs = png(64, 64, (x) => (x % 16 < 3 ? [150, 150, 150, 255] : [225, 225, 225, 255]));
    colors.forEach((c, k) => scenery.push(['Containers ' + (k + 1), containers[k], m.material('Container ' + (k + 1), { color: c, texture: ribs, roughness: 0.7, metallic: 0.3 })]));
    const sheds = new Geo();
    scatter(26, 40, 160, () => 22, (x, z, _rad, f) => sheds.box([x, 6, z], [30 + r() * 20, 12, 18 + r() * 10], Math.atan2(f.t[0], f.t[1]), 6));
    scenery.push(['Warehouses', sheds, m.material('Warehouse', {
      texture: windowTexture(31, false, [0, 0, 0], [110, 112, 118]),
      emissiveTexture: windowTexture(31, true, [255, 200, 120]), emissive: [1, 1, 1], strength: 2,
    })]);
    const cranes = new Geo();
    scatter(7, 70, 150, () => 16, (x, z) => {
      for (const [dx, dz] of [[-5, -5], [5, -5], [-5, 5], [5, 5]]) cranes.box([x + dx, 14, z + dz], [0.8, 28, 0.8]);
      cranes.box([x, 28.5, z], [1.4, 1.4, 52]);
      cranes.box([x, 31, z - 6], [5, 4, 6]);
    });
    scenery.push(['Cranes', cranes, m.material('Crane', { color: [0.8, 0.5, 0.02, 1], roughness: 0.5, metallic: 0.4 })]);
  } else if (track.theme === 'canyon') {
    const mesas = new Geo(), rocks = new Geo(), cacti = new Geo();
    scatter(70, 30, 260, () => 26, (x, z) => {
      const sides = 7 + Math.floor(r() * 4), rad = 12 + r() * 16;
      const fp = Array.from({ length: sides }, (_, k) => {
        const a = (k / sides) * Math.PI * 2, rr = rad * (0.75 + r() * 0.35);
        return [Math.cos(a) * rr, Math.sin(a) * rr];
      });
      const h = 14 + r() * 40;
      mesas.prism([x, 0, z], fp, 0, h * 0.55, 0.92, 10);
      mesas.prism([x, 0, z], fp.map(([a, b]) => [a * 0.9, b * 0.9]), h * 0.55, h, 0.85, 10);
    });
    scatter(160, 14, 80, () => 3, (x, z) => {
      const sides = 5 + Math.floor(r() * 3), rad = 1 + r() * 2.5;
      const fp = Array.from({ length: sides }, (_, k) => {
        const a = (k / sides) * Math.PI * 2;
        return [Math.cos(a) * rad * (0.7 + r() * 0.5), Math.sin(a) * rad * (0.7 + r() * 0.5)];
      });
      rocks.prism([x, 0, z], fp, 0, rad * (0.6 + r()), 0.5, 4);
    });
    scatter(90, 12, 60, () => 1, (x, z) => {
      const h = 2 + r() * 3;
      cacti.cylinder([x, h / 2, z], 0.3, h, 8);
      if (r() < 0.7) {
        cacti.cylinder([x + 0.7, h * 0.55, z], 0.18, 0.2, 6, 'x', false);
        cacti.cylinder([x + 1.0, h * 0.7, z], 0.2, h * 0.4, 6);
      }
    });
    const strata = png(32, 64, (_x, y) => {
      const band = Math.floor(y / 8) % 4;
      const c = [[176, 92, 52], [196, 120, 70], [150, 74, 44], [205, 140, 90]][band];
      return [...c, 255];
    });
    scenery.push(['Mesas', mesas, m.material('Sandstone', { texture: strata, roughness: 0.95 })]);
    scenery.push(['Rocks', rocks, m.material('Rock', { color: [0.35, 0.18, 0.1, 1], roughness: 0.9 })]);
    scenery.push(['Cacti', cacti, m.material('Cactus', { color: [0.08, 0.22, 0.07, 1], roughness: 0.8 })]);
  } else {
    const towers = [new Geo(), new Geo(), new Geo()];
    const tints = [[40, 230, 255], [255, 60, 210], [255, 190, 90]];
    scatter(150, 18, 170, () => 12, (x, z, _rad, f) => {
      const w = 12 + r() * 16, d = 12 + r() * 16, h = 18 + r() * 75;
      towers[Math.floor(r() * 3)].box([x, h / 2, z], [w, h, d], Math.atan2(f.t[0], f.t[1]), 4);
    });
    towers.forEach((g, k) => scenery.push([`Towers ${k + 1}`, g, m.material(`Tower ${k + 1}`, {
      texture: windowTexture(50 + k, false, [0, 0, 0], [26, 26, 34]),
      emissiveTexture: windowTexture(50 + k, true, tints[k]), emissive: [1, 1, 1], strength: 3,
    })]));
    const signs = [new Geo(), new Geo()];
    scatter(30, BARRIER_OFFSET + 5, BARRIER_OFFSET + 14, () => 4, (x, z, _rad, f) => {
      const yawS = Math.atan2(f.t[0], f.t[1]);
      signs[0].box([x, 3, z], [0.3, 6, 0.3], yawS);
      signs[1].box([x, 7, z], [0.3, 3, 7], yawS);
    });
    scenery.push(['Billboard Posts', signs[0], m.material('Steel', { color: [0.2, 0.2, 0.22, 1], metallic: 0.8, roughness: 0.4 })]);
    scenery.push(['Billboards', signs[1], m.material('Billboard', {
      color: [0.1, 0.1, 0.1, 1], emissiveTexture: bannerTexture([255, 40, 200], [40, 200, 255]), emissive: [1, 1, 1], strength: 2.5,
    })]);
  }

  const asphalt = asphaltTexture(true);
  const kids = [
    m.node('Ground', { geo: ground, material: m.material('Ground', { texture: noiseTexture(7, theme.ground, 26), roughness: 0.95 }) }),
    m.node('Road', { geo: road, material: m.material('Asphalt', { texture: asphalt, roughness: 0.75 }) }),
    m.node('Shoulder', { geo: shoulder, material: m.material('Shoulder', { color: theme.shoulder, texture: asphaltTexture(false), roughness: 0.9 }) }),
    m.node('Curbs', { geo: curbs, material: m.material('Curb', { texture: stripeTexture([220, 30, 25], [235, 235, 235]), roughness: 0.6 }) }),
    m.node('Barriers', {
      geo: barriers,
      material: m.material('Barrier', {
        texture: stripeTexture(theme.barrier.a, theme.barrier.b),
        roughness: 0.7,
        ...(theme.barrierEmissive ? { emissive: theme.barrierEmissive, strength: 1.5, emissiveTexture: stripeTexture([255, 255, 255], [0, 0, 0]) } : {}),
      }),
    }),
    m.node('Barrier Tops', { geo: barrierTop, material: m.material('Barrier Top', { color: [0.5, 0.5, 0.5, 1], roughness: 0.8 }) }),
    m.node('Start Line', { geo: start, material: m.material('Checker', { texture: checkerTexture(), roughness: 0.6 }) }),
    m.node('Gantry', { geo: gantry, material: m.material('Gantry', { color: [0.12, 0.12, 0.13, 1], metallic: 0.7, roughness: 0.4 }) }),
    m.node('Banner', { geo: banner, material: m.material('Banner', { color: [0.05, 0.05, 0.05, 1], emissiveTexture: bannerTexture(...theme.banner), emissive: [1, 1, 1], strength: 2 }) }),
  ];
  if (theme.lampColor) {
    const lc = theme.lampColor;
    kids.push(m.node('Lamp Posts', { geo: poles, material: m.material('Lamp Post', { color: [0.15, 0.15, 0.16, 1], metallic: 0.6, roughness: 0.5 }) }));
    kids.push(m.node('Lamp Heads', { geo: heads, material: m.material('Lamp', { color: [1, 1, 1, 1], emissive: lc, strength: 6 }) }));
    kids.push(m.node('Light Pools', {
      geo: pools,
      material: m.material('Light Pool', { color: [...lc.map((c) => c * 0.35), 1], texture: radialTexture([255, 255, 255]), unlit: true, blend: true }),
    }));
  }
  for (const [name, geo, mat] of scenery) kids.push(m.node(name, { geo, material: mat }));
  const root = m.node(track.name, { children: kids });
  return m.write(file, root);
}

/** Writes every model into `assetsDir` (cars/, tracks/). Returns the files written. */
export function buildModels(assetsDir) {
  const out = [];
  for (const car of CARS) {
    const file = join(assetsDir, 'cars', `${car.name}.glb`);
    buildCar(car, file);
    out.push(file);
  }
  for (const track of TRACKS) {
    const check = checkTrack(track);
    if (check.problems.length) console.warn(`${track.name}: ${check.problems.join('; ')}`);
    const file = join(assetsDir, 'tracks', `${track.name}.glb`);
    const bytes = buildTrack(track, file);
    console.log(`${track.name}: ${check.length} m, tightest radius ${check.minRadius.toFixed(1)} m, ${(bytes / 1e6).toFixed(2)} MB`);
    out.push(file);
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) buildModels(join(here, '../assets'));
