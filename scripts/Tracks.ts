import { BARRIER_OFFSET, ROAD_HALF_WIDTH, SAMPLE_STEP, TRACK_LINES } from './TrackData';

// The racing line of a track: its centre line sampled every few meters (from TrackData, which tools/generate.mjs
// writes from the same spline the track model is built from), and questions about it: where a point is along it and
// how far to the side, and how fast a car can take each part of it.

export { BARRIER_OFFSET, ROAD_HALF_WIDTH };

/** How far from the centre line a car's centre may go before it touches a barrier. */
export const WALL_LIMIT = BARRIER_OFFSET - 0.3 - 1.0;

export interface TrackPoint {
  /** Index of the sample at or before the point. */
  index: number;
  /** Distance along the line from the start, 0…length. */
  s: number;
  /** Signed distance to the right of the line. */
  lateral: number;
}

export class RacingLine {
  readonly n: number;
  readonly step = SAMPLE_STEP;
  readonly length: number;
  readonly x: Float32Array;
  readonly z: Float32Array;
  /** Unit tangents. */
  readonly tx: Float32Array;
  readonly tz: Float32Array;
  /** Signed curvature (1/m), positive turning right, smoothed. */
  readonly curvature: Float32Array;

  constructor(points: readonly number[]) {
    const n = (this.n = points.length / 2);
    this.length = n * this.step;
    this.x = new Float32Array(n);
    this.z = new Float32Array(n);
    this.tx = new Float32Array(n);
    this.tz = new Float32Array(n);
    this.curvature = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.x[i] = points[i * 2];
      this.z[i] = points[i * 2 + 1];
    }
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = this.wrapIndex(i - 1), b = this.wrapIndex(i + 1);
      let dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      this.tx[i] = dx;
      this.tz[i] = dz;
    }
    for (let i = 0; i < n; i++) {
      const a = this.wrapIndex(i - 1);
      // Heading change from the previous sample: right turns are clockwise seen from above (+Y).
      const cross = this.tx[a] * this.tz[i] - this.tz[a] * this.tx[i];
      raw[i] = Math.asin(Math.max(-1, Math.min(1, cross))) / this.step;
    }
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = -3; k <= 3; k++) sum += raw[this.wrapIndex(i + k)];
      this.curvature[i] = sum / 7;
    }
  }

  wrapIndex(i: number): number {
    return ((i % this.n) + this.n) % this.n;
  }

  wrap(s: number): number {
    return ((s % this.length) + this.length) % this.length;
  }

  /** The point on the line at distance `s`, pushed `lateral` meters to the right. */
  pointAt(s: number, lateral = 0): [number, number] {
    s = this.wrap(s);
    const i = Math.floor(s / this.step), j = this.wrapIndex(i + 1);
    const t = s / this.step - i;
    const tx = this.tx[i] + (this.tx[j] - this.tx[i]) * t, tz = this.tz[i] + (this.tz[j] - this.tz[i]) * t;
    const l = Math.hypot(tx, tz) || 1;
    return [this.x[i] + (this.x[j] - this.x[i]) * t + (-tz / l) * lateral, this.z[i] + (this.z[j] - this.z[i]) * t + (tx / l) * lateral];
  }

  /** The tangent at distance `s`, as a heading (yaw in radians, 0 = toward -Z). */
  headingAt(s: number): number {
    const i = this.wrapIndex(Math.floor(this.wrap(s) / this.step));
    return Math.atan2(-this.tx[i], -this.tz[i]);
  }

  curvatureAt(s: number): number {
    return this.curvature[this.wrapIndex(Math.floor(this.wrap(s) / this.step))];
  }

  /** Where (x, z) is along the line; `hint` is the index found last time (searched around first), -1 for anywhere. */
  locate(x: number, z: number, hint = -1): TrackPoint {
    let best = -1, bestD = Infinity;
    const scan = (from: number, to: number) => {
      for (let k = from; k <= to; k++) {
        const i = this.wrapIndex(k);
        const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    };
    if (hint >= 0) scan(hint - 10, hint + 10);
    if (best < 0 || bestD > 30 * 30) scan(0, this.n - 1);
    // Project onto the segment before or after the nearest sample, whichever holds the point.
    let i = best;
    const fx = x - this.x[i], fz = z - this.z[i];
    if (fx * this.tx[i] + fz * this.tz[i] < 0) i = this.wrapIndex(i - 1);
    const j = this.wrapIndex(i + 1);
    const sx = this.x[j] - this.x[i], sz = this.z[j] - this.z[i];
    const segLen = Math.hypot(sx, sz) || 1;
    const px = x - this.x[i], pz = z - this.z[i];
    const t = Math.max(0, Math.min(1, (px * sx + pz * sz) / (segLen * segLen)));
    // Right of the line: the cross product's sign with the tangent (right = (-tz, tx)).
    const lateral = (px * -sz + pz * sx) / segLen;
    return { index: i, s: (i + t) * this.step, lateral };
  }

  /**
   * The fastest speed (m/s) at each sample for a car with this much grip (in g), braking at `brake` m/s²: the corner
   * limit, then brought down before each corner so the car can slow in time.
   */
  speedProfile(grip: number, topSpeed: number, brake: number): Float32Array {
    const v = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const k = Math.abs(this.curvature[i]);
      v[i] = Math.min(topSpeed, k > 1e-5 ? Math.sqrt((grip * 9.81) / k) : topSpeed);
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = this.n - 1; i >= 0; i--) {
        const next = v[this.wrapIndex(i + 1)];
        v[i] = Math.min(v[i], Math.sqrt(next * next + 2 * brake * this.step));
      }
    }
    return v;
  }
}

const cache = new Map<string, RacingLine>();

/** The racing line of a track scene, or null when it has none. */
export function racingLine(scene: string): RacingLine | null {
  let line = cache.get(scene);
  if (!line) {
    const points = TRACK_LINES[scene];
    if (!points) return null;
    line = new RacingLine(points);
    cache.set(scene, line);
  }
  return line;
}
