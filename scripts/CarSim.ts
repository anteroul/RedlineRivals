import type { CarStats } from './GameData';
import { ROAD_HALF_WIDTH, WALL_LIMIT, type RacingLine } from './Tracks';

// Arcade car handling on a flat track, in plain numbers (no physics engine): a bicycle model whose turn rate is capped
// by grip, sideways speed that dies away (or doesn't, while the handbrake slides it), barriers from the racing line's
// lateral limit and round-ish cars that bump each other. The race manager steps every car with this at a fixed rate,
// for the player from input and for rivals from an AiDriver.

export interface CarInput {
  throttle: number;
  brake: number;
  /** -1 left … +1 right. */
  steer: number;
  handbrake: boolean;
  nitro: boolean;
}

export const WHEELBASE = 2.65;
/** Cars are two circles of this radius, ahead of and behind their centre by COLLIDER_OFFSET. */
export const COLLIDER_RADIUS = 1.05;
export const COLLIDER_OFFSET = 1.1;

const GEAR_STARTS = [0, 0.17, 0.32, 0.48, 0.65, 0.82];
/** Overall steering sensitivity: wheel lock, how fast the wheels turn, and how hard grip lets the car rotate. */
export const STEER_SENSITIVITY = 1.3;

export class CarSim {
  x = 0;
  z = 0;
  /** Heading in radians: 0 faces -Z, positive turns left (counterclockwise seen from above). */
  yaw = 0;
  vx = 0;
  vz = 0;
  steerAngle = 0;
  /** Wheel rotation, radians. */
  wheelSpin = 0;
  /** Nitrous left, 0…1. */
  nitroFuel = 1;
  nitroActive = false;
  /** Sideways speed (m/s) this step: drifting and skidding. */
  slip = 0;
  /** How hard it hit a barrier this step (m/s into it), 0 when it didn't. */
  wallImpact = 0;
  /** Strongest bump with another car this step. */
  bump = 0;
  surface: 'road' | 'curb' | 'runoff' = 'road';
  // Where it is along the track.
  trackIndex = -1;
  s = 0;
  lateral = 0;
  /** Whole laps since the start line was first crossed (−1 on the grid behind it). */
  lapCount = -1;
  /** s at the last step, to see the line being crossed. */
  private _lastS = 0;

  stats: CarStats;
  readonly line: RacingLine;

  constructor(stats: CarStats, line: RacingLine) {
    this.stats = stats;
    this.line = line;
  }

  get forwardX(): number {
    return -Math.sin(this.yaw);
  }
  get forwardZ(): number {
    return -Math.cos(this.yaw);
  }
  /** Speed along the car's heading (negative reversing). */
  get speed(): number {
    return this.vx * this.forwardX + this.vz * this.forwardZ;
  }
  /** Total distance raced: laps and the way into this one. */
  get progress(): number {
    return this.lapCount * this.line.length + this.s;
  }

  /** Places the car at distance `s` along the line, `lateral` to the right, facing along it, at rest. */
  place(s: number, lateral: number): void {
    const [x, z] = this.line.pointAt(s, lateral);
    this.x = x;
    this.z = z;
    this.yaw = this.line.headingAt(s);
    this.vx = this.vz = 0;
    this.steerAngle = 0;
    const p = this.line.locate(x, z);
    this.trackIndex = p.index;
    this._lastS = this.s = p.s;
    this.lateral = p.lateral;
  }

  /** The current gear (1…6) and how far through its rev range the engine is (0…1). */
  gearAndRevs(): [number, number] {
    const f = Math.max(0, Math.min(1, Math.abs(this.speed) / this.stats.topSpeed));
    let g = 0;
    while (g + 1 < GEAR_STARTS.length && f >= GEAR_STARTS[g + 1]) g++;
    const lo = GEAR_STARTS[g], hi = GEAR_STARTS[g + 1] ?? 1.02;
    return [g + 1, Math.max(0, Math.min(1, (f - lo) / (hi - lo)))];
  }

  step(dt: number, input: CarInput): void {
    const st = this.stats;
    const fx = this.forwardX, fz = this.forwardZ;
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    let vF = this.vx * fx + this.vz * fz;
    let vR = this.vx * rx + this.vz * rz;

    // Nitrous: burns a full tank in about 3.5 s, refills slowly, faster while sliding.
    const boost = [0, 0.55, 0.8, 1.05][st.nitro] ?? 0;
    this.nitroActive = input.nitro && st.nitro > 0 && this.nitroFuel > 0.01 && vF > 3 && input.throttle > 0.1;
    if (this.nitroActive) this.nitroFuel = Math.max(0, this.nitroFuel - dt / 3.5);
    else if (st.nitro > 0) this.nitroFuel = Math.min(1, this.nitroFuel + dt * (0.025 + Math.min(0.12, Math.abs(vR) * 0.012)));

    // Engine, brakes, drag.
    const top = st.topSpeed * (this.nitroActive ? 1 + 0.12 * boost : 1);
    const surfaceDrag = this.surface === 'runoff' ? 0.6 : this.surface === 'curb' ? 0.12 : 0;
    let a = 0;
    if (input.throttle > 0 && vF > -1) {
      const f = Math.max(0, vF) / top;
      a += st.accel * (this.nitroActive ? 1 + boost : 1) * input.throttle * Math.max(0, 1 - f * f * f) * (0.75 + 0.25 * (1 - f));
    }
    if (input.brake > 0) {
      if (vF > 0.5) a -= 24 * input.brake;
      else if (vF > -14) a -= 6 * input.brake; // reverse
    }
    if (input.throttle > 0 && vF < -0.5) a += 20 * input.throttle; // stop reversing first
    a -= 0.0012 * vF * Math.abs(vF) + Math.sign(vF) * (0.4 + surfaceDrag * Math.abs(vF) * 0.2);
    const before = vF;
    vF += a * dt;
    if (input.throttle === 0 && input.brake === 0 && Math.sign(vF) !== Math.sign(before)) vF = 0;

    // Steering: less lock at speed; the turn rate is what the wheels ask for, capped by grip.
    const sens = STEER_SENSITIVITY;
    const lock = (0.55 * sens) / (1 + Math.abs(vF) / (20 * sens * st.steer));
    this.steerAngle += (input.steer * lock - this.steerAngle) * Math.min(1, dt * 9 * sens * st.steer);
    const asked = (vF * Math.tan(this.steerAngle)) / WHEELBASE;
    const gripG = st.grip * (this.surface === 'runoff' ? 0.7 : 1);
    const cap = ((input.handbrake ? 1.5 : 1) * sens * gripG * 9.81) / Math.max(4, Math.abs(vF));
    const yawRate = Math.max(-cap, Math.min(cap, asked));
    this.yaw -= yawRate * dt;

    // Sideways speed dies away by grip; the handbrake lets the rear go. Sliding scrubs speed.
    const lat = input.handbrake ? 1.1 : st.latGrip * (this.surface === 'runoff' ? 0.5 : 1);
    // Turning while the velocity stays put makes the slide: re-express it in the new heading.
    const nfx = this.forwardX, nfz = this.forwardZ, nrx = Math.cos(this.yaw), nrz = -Math.sin(this.yaw);
    let wx = fx * vF + rx * vR, wz = fz * vF + rz * vR;
    vF = wx * nfx + wz * nfz;
    vR = wx * nrx + wz * nrz;
    vR *= Math.exp(-lat * dt);
    const scrub = Math.abs(vR) * (input.handbrake ? 0.5 : 0.25) + (Math.abs(asked) > cap ? Math.abs(vF) * 0.08 : 0);
    vF -= Math.sign(vF) * Math.min(Math.abs(vF), scrub * dt);
    if (input.handbrake && Math.abs(vF) > 0) vF -= Math.sign(vF) * Math.min(Math.abs(vF), 4 * dt);
    this.slip = Math.abs(vR) + (Math.abs(asked) > cap * 1.2 ? (Math.abs(asked) - cap) * 3 : 0);
    wx = nfx * vF + nrx * vR;
    wz = nfz * vF + nrz * vR;
    this.vx = wx;
    this.vz = wz;
    this.x += wx * dt;
    this.z += wz * dt;
    this.wheelSpin += (vF / 0.34) * dt;

    this.locate();
    this.collideWalls();
  }

  /** Updates where the car is along the line, counting laps as it crosses the start. */
  locate(): void {
    const p = this.line.locate(this.x, this.z, this.trackIndex);
    this.trackIndex = p.index;
    const L = this.line.length;
    if (this._lastS > L * 0.75 && p.s < L * 0.25) this.lapCount++;
    else if (this._lastS < L * 0.25 && p.s > L * 0.75) this.lapCount--;
    this._lastS = this.s = p.s;
    this.lateral = p.lateral;
    const off = Math.abs(p.lateral);
    this.surface = off < ROAD_HALF_WIDTH ? 'road' : off < ROAD_HALF_WIDTH + 1.2 ? 'curb' : 'runoff';
  }

  private collideWalls(): void {
    this.wallImpact = 0;
    const over = Math.abs(this.lateral) - WALL_LIMIT;
    if (over <= 0) return;
    const i = this.trackIndex, line = this.line;
    const side = Math.sign(this.lateral);
    // Outward normal: the right vector (-tz, tx) times the side.
    const nx = -line.tz[i] * side, nz = line.tx[i] * side;
    this.x -= nx * over;
    this.z -= nz * over;
    const into = this.vx * nx + this.vz * nz;
    if (into > 0) {
      this.vx -= nx * into * 1.3;
      this.vz -= nz * into * 1.3;
      const keep = 1 - Math.min(0.45, 0.03 + into * 0.025);
      this.vx *= keep;
      this.vz *= keep;
      this.wallImpact = into;
      // Turn the nose away from the wall a little, so a scrape doesn't pin the car.
      const along = Math.atan2(-line.tx[i], -line.tz[i]);
      let d = along - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      if (Math.abs(d) < Math.PI / 2) this.yaw += d * Math.min(1, into * 0.04);
    }
    this.lateral -= side * over;
  }
}

/** Pushes overlapping cars apart and trades their speed along the contact, like equal masses. */
export function collideCars(cars: CarSim[]): void {
  for (const c of cars) c.bump = 0;
  const R = COLLIDER_RADIUS * 2;
  for (let a = 0; a < cars.length; a++) {
    for (let b = a + 1; b < cars.length; b++) {
      const A = cars[a], B = cars[b];
      if (Math.abs(A.x - B.x) > 6 || Math.abs(A.z - B.z) > 6) continue;
      for (const oa of [-COLLIDER_OFFSET, COLLIDER_OFFSET]) {
        for (const ob of [-COLLIDER_OFFSET, COLLIDER_OFFSET]) {
          const ax = A.x + A.forwardX * oa, az = A.z + A.forwardZ * oa;
          const bx = B.x + B.forwardX * ob, bz = B.z + B.forwardZ * ob;
          let dx = bx - ax, dz = bz - az;
          const d = Math.hypot(dx, dz);
          if (d >= R || d < 1e-4) continue;
          dx /= d;
          dz /= d;
          const push = (R - d) / 2;
          A.x -= dx * push;
          A.z -= dz * push;
          B.x += dx * push;
          B.z += dz * push;
          const rel = (B.vx - A.vx) * dx + (B.vz - A.vz) * dz;
          if (rel < 0) {
            const j = (-rel * 1.25) / 2;
            A.vx -= dx * j;
            A.vz -= dz * j;
            B.vx += dx * j;
            B.vz += dz * j;
            A.bump = Math.max(A.bump, -rel);
            B.bump = Math.max(B.bump, -rel);
          }
        }
      }
    }
  }
}

/**
 * Drives a car round the racing line: steers at a point ahead (on its own lane, which bends toward the inside of
 * corners), holds the speed the car's grip allows there, and moves over to pass a slower car in front.
 */
export class AiDriver {
  private readonly profile: Float32Array;
  private lane: number;
  private laneTarget: number;
  private _wobble = 0;
  private _stuck = 0;
  /** Seconds left of a reverse to get unstuck. */
  private _reversing = 0;
  /** Extra pace from rubber banding, set by the race. */
  boost = 0;

  readonly car: CarSim;
  readonly skill: number;
  private readonly random: () => number;

  constructor(car: CarSim, skill: number, lane: number, random: () => number) {
    this.car = car;
    this.skill = skill;
    this.random = random;
    this.profile = car.line.speedProfile(car.stats.grip * 0.96, car.stats.topSpeed, 16);
    this.lane = this.laneTarget = lane;
  }

  drive(dt: number, others: readonly CarSim[]): CarInput {
    const car = this.car, line = car.line;
    const v = car.speed;

    // Pass slower cars ahead: pick the side with more room.
    let blocked = false;
    for (const o of others) {
      if (o === car) continue;
      let ahead = o.s - car.s;
      if (ahead < -line.length / 2) ahead += line.length;
      if (ahead > line.length / 2) ahead -= line.length;
      if (ahead > 2 && ahead < 16 && Math.abs(o.lateral - car.lateral) < 2.4 && o.speed < v + 1) {
        blocked = true;
        const right = o.lateral < 3.5 && (o.lateral < -1 || this.laneTarget >= o.lateral);
        this.laneTarget = right ? Math.min(5, o.lateral + 3.4) : Math.max(-5, o.lateral - 3.4);
      }
    }
    if (!blocked && this.random() < dt * 0.15) this.laneTarget = (this.random() * 2 - 1) * 3.5;
    this.lane += (this.laneTarget - this.lane) * Math.min(1, dt * 0.9);

    // Steer at a point ahead; corners pull the line toward their inside.
    const look = 7 + Math.max(0, v) * 0.42;
    const k = line.curvatureAt(car.s + look * 0.8);
    const apex = Math.max(-4.5, Math.min(4.5, k * 260));
    const lane = Math.max(-5, Math.min(5, this.lane * (1 - Math.min(1, Math.abs(k) * 25)) + apex));
    const [tx, tz] = line.pointAt(car.s + look, lane);
    const want = Math.atan2(-(tx - car.x), -(tz - car.z));
    let d = want - car.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this._wobble += (this.random() - 0.5) * dt * 2;
    this._wobble *= 0.98;
    const steer = Math.max(-1, Math.min(1, -d * 2.6 + this._wobble * (1 - this.skill) * 2));

    // Speed: the profile a little ahead, scaled by skill.
    const i = line.wrapIndex(Math.floor((car.s + Math.max(0, v) * 0.35) / line.step));
    const target = this.profile[i] * (this.skill + this.boost) * (blocked ? 0.97 : 1);
    let throttle = 0, brake = 0;
    if (v < target - 0.5) throttle = 1;
    else if (v > target + 1.5) brake = Math.min(1, (v - target) / 6);
    else throttle = 0.35;

    // Unstick: facing a wall at low speed for a while, back up and turn.
    if (this._reversing > 0) {
      this._reversing -= dt;
      return { throttle: 0, brake: 1, steer: -steer, handbrake: false, nitro: false };
    }
    if (Math.abs(v) < 2 && throttle > 0) this._stuck += dt;
    else this._stuck = 0;
    if (this._stuck > 1.6) {
      this._stuck = 0;
      this._reversing = 1.2;
    }

    const straight = Math.abs(line.curvatureAt(car.s + 60)) < 0.004 && Math.abs(k) < 0.004;
    const nitro = straight && v > 25 && car.nitroFuel > 0.35;
    return { throttle, brake, steer, handbrake: false, nitro };
  }
}
