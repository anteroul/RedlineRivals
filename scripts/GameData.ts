import { save } from 'messier';

// Everything the career keeps between races, and the numbers the cars and races are made of. A module: scripts import
// it, nothing attaches it.

export interface CarDef {
  id: string;
  name: string;
  blurb: string;
  /** Top speed in m/s. */
  topSpeed: number;
  /** Acceleration from rest in m/s². */
  accel: number;
  /** Cornering grip in g. */
  grip: number;
  /** Steering response (1 = average). */
  steer: number;
  /** Factory paint (an index into PAINTS). */
  paint: number;
}

export const CARS: CarDef[] = [
  {
    id: 'kestrel',
    name: 'Kestrel RS',
    blurb: 'A light, nimble hot hatch. It corners like it runs on rails, but runs out of breath on long straights.',
    topSpeed: 56,
    accel: 8.4,
    grip: 1.14,
    steer: 1.15,
    paint: 2,
  },
  {
    id: 'vesper',
    name: 'Vesper GT',
    blurb: 'A balanced grand tourer. Quick, composed and easy to drive fast.',
    topSpeed: 61,
    accel: 8.0,
    grip: 1.0,
    steer: 1.0,
    paint: 0,
  },
  {
    id: 'brute',
    name: 'Brute V8',
    blurb: 'Big engine, bigger attitude. Brutal on the straights, a handful in the bends.',
    topSpeed: 66,
    accel: 8.7,
    grip: 0.88,
    steer: 0.88,
    paint: 1,
  },
  {
    id: 'nimbus',
    name: 'Nimbus E',
    blurb: 'Silent and electric. Instant torque launches it out of every corner, but it tops out early.',
    topSpeed: 57,
    accel: 9.8,
    grip: 1.0,
    steer: 1.0,
    paint: 4,
  },
  {
    id: 'rook',
    name: 'Rook RX',
    blurb: 'A short rally hatch. It darts into corners and loves to slide, but it is the slowest down a straight.',
    topSpeed: 53,
    accel: 8.6,
    grip: 1.1,
    steer: 1.3,
    paint: 3,
  },
  {
    id: 'phantom',
    name: 'Phantom 9',
    blurb: 'A wedge-shaped supercar built for the highest top speed in the city. Slow off the line and lazy to turn.',
    topSpeed: 68,
    accel: 7.6,
    grip: 0.95,
    steer: 0.9,
    paint: 7,
  },
];

export interface UpgradeDef {
  id: string;
  name: string;
  blurb: string;
  costs: number[];
  /** Per level: fractions added to top speed, acceleration, grip and steering; nitrous adds a level of boost. */
  top?: number;
  accel?: number;
  grip?: number;
  steer?: number;
  nitro?: boolean;
}

export const UPGRADES: UpgradeDef[] = [
  { id: 'engine', name: 'Engine', blurb: 'Ported heads, hot cams and a remap: more top speed and more pull.', costs: [1800, 4200, 8500], top: 0.05, accel: 0.05 },
  { id: 'turbo', name: 'Turbo', blurb: 'Forced induction: much harder acceleration, a little more top end.', costs: [2500, 5500, 10000], top: 0.02, accel: 0.09 },
  { id: 'transmission', name: 'Transmission', blurb: 'A close-ratio gearbox with quicker shifts.', costs: [1500, 3500, 7000], top: 0.015, accel: 0.05 },
  { id: 'tires', name: 'Tires', blurb: 'Stickier compounds: more grip through every corner.', costs: [1200, 3000, 6000], grip: 0.07 },
  { id: 'suspension', name: 'Suspension', blurb: 'Coilovers and stiffer sway bars: sharper turn-in, more grip.', costs: [1400, 3200, 6500], grip: 0.03, steer: 0.07 },
  { id: 'aero', name: 'Aero Kit', blurb: 'A splitter and a rear wing: grip at speed. Fits a spoiler.', costs: [1600, 3600, 7000], grip: 0.045, top: -0.005 },
  { id: 'nitrous', name: 'Nitrous', blurb: 'A nitrous oxide kit: hold Shift (or A) for a burst of speed. Each level boosts harder.', costs: [3000, 6000, 11000], nitro: true },
];

export const MAX_LEVEL = 3;

export interface Tuning {
  /** -1 short gears (acceleration) … +1 long gears (top speed). */
  gearing: number;
  /** -1 slow … +1 quick steering. */
  steering: number;
  /** -1 grip … +1 drift: how easily the rear lets go. */
  balance: number;
  /** -1 low … +1 high downforce: grip against top speed. */
  downforce: number;
}

export const TUNING_KEYS: (keyof Tuning)[] = ['gearing', 'steering', 'balance', 'downforce'];

export const PAINTS: { name: string; color: [number, number, number] }[] = [
  { name: 'Race Red', color: [0.7, 0.03, 0.02] },
  { name: 'Midnight Blue', color: [0.02, 0.07, 0.4] },
  { name: 'Solar Yellow', color: [0.85, 0.6, 0.02] },
  { name: 'Lime Rush', color: [0.25, 0.65, 0.03] },
  { name: 'Ghost White', color: [0.8, 0.8, 0.82] },
  { name: 'Carbon Black', color: [0.02, 0.02, 0.025] },
  { name: 'Sunset Orange', color: [0.9, 0.22, 0.02] },
  { name: 'Ultraviolet', color: [0.28, 0.04, 0.55] },
];

export const PAINT_COST = 400;

export interface TrackInfo {
  /** The scene that holds it (and the key into TRACK_LINES). */
  scene: string;
  blurb: string;
  laps: number;
  tier: number;
  /** Prize money by finishing position. */
  prizes: number[];
  entry: number;
  /** Rivals' pace (fraction of their car's limit) and their upgrade level. */
  aiSkill: number;
  aiUpgrades: number;
}

export const TRACKS: TrackInfo[] = [
  {
    scene: 'Harbor Loop',
    blurb: 'A night sprint between the container stacks. Wide, fast and forgiving: the place to start.',
    laps: 3,
    tier: 1,
    prizes: [4000, 2600, 1800, 1100, 700, 400],
    entry: 0,
    aiSkill: 0.84,
    aiUpgrades: 0,
  },
  {
    scene: 'Sunset Canyon',
    blurb: 'Long sweepers through the mesas at golden hour. Top speed matters here.',
    laps: 3,
    tier: 2,
    prizes: [8000, 5200, 3600, 2200, 1300, 800],
    entry: 500,
    aiSkill: 0.89,
    aiUpgrades: 1,
  },
  {
    scene: 'Neon Heights',
    blurb: 'Hairpins and chicanes under the downtown towers. Bring grip, and nerve.',
    laps: 3,
    tier: 3,
    prizes: [15000, 9500, 6500, 4000, 2400, 1500],
    entry: 1200,
    aiSkill: 0.93,
    aiUpgrades: 2,
  },
];

export interface RaceResult {
  track: string;
  position: number;
  racers: number;
  prize: number;
  time: number;
  bestLap: number;
}

export interface Career {
  car: string;
  money: number;
  upgrades: Record<string, number>;
  tuning: Tuning;
  paint: number;
  metallic: boolean;
  track: number;
  races: number;
  wins: number;
  earnings: number;
  /** Best lap per track scene, in seconds. */
  bestLaps: Record<string, number>;
  /** The race just finished, for the garage to announce; cleared once shown. */
  lastResult: RaceResult | null;
}

export const START_MONEY = 2500;

export function carDef(id: string): CarDef {
  return CARS.find((c) => c.id === id) ?? CARS[1];
}

export function newCareer(car: string): Career {
  return {
    car,
    money: START_MONEY,
    upgrades: {},
    tuning: { gearing: 0, steering: 0, balance: 0, downforce: 0 },
    paint: carDef(car).paint,
    metallic: true,
    track: 0,
    races: 0,
    wins: 0,
    earnings: 0,
    bestLaps: {},
    lastResult: null,
  };
}

/** The saved career, or null before the first one. Missing fields (an older save) get their defaults. */
export function loadCareer(): Career | null {
  const data = save.get<Partial<Career> | null>('career', null);
  if (!data || typeof data !== 'object' || typeof data.car !== 'string') return null;
  const c = { ...newCareer(data.car), ...data };
  c.tuning = { ...newCareer(c.car).tuning, ...(data.tuning ?? {}) };
  return c;
}

export function saveCareer(c: Career): void {
  save.set('career', c);
}

export function level(c: Career, upgrade: string): number {
  return Math.max(0, Math.min(MAX_LEVEL, c.upgrades[upgrade] ?? 0));
}

export interface CarStats {
  topSpeed: number;
  accel: number;
  grip: number;
  steer: number;
  /** 0 = no nitrous, 1…3 the kit's level. */
  nitro: number;
  /** How quickly a slide's sideways speed dies away, per second (lower drifts). */
  latGrip: number;
}

/** A car's numbers with upgrade levels and tuning applied. */
export function computeStats(def: CarDef, levels: Record<string, number>, tuning: Tuning): CarStats {
  let top = 1, accel = 1, grip = 1, steer = 1, nitro = 0;
  for (const u of UPGRADES) {
    const l = Math.max(0, Math.min(MAX_LEVEL, levels[u.id] ?? 0));
    top += (u.top ?? 0) * l;
    accel += (u.accel ?? 0) * l;
    grip += (u.grip ?? 0) * l;
    steer += (u.steer ?? 0) * l;
    if (u.nitro) nitro = l;
  }
  top *= 1 + 0.05 * tuning.gearing - 0.03 * tuning.downforce;
  accel *= 1 - 0.07 * tuning.gearing;
  grip *= 1 + 0.06 * tuning.downforce - 0.03 * tuning.balance;
  steer *= 1 + 0.15 * tuning.steering;
  return {
    topSpeed: def.topSpeed * top,
    accel: def.accel * accel,
    grip: def.grip * grip,
    steer: def.steer * steer,
    nitro,
    latGrip: 10 * (1 - 0.45 * tuning.balance) * Math.sqrt(def.grip * grip),
  };
}

export function careerStats(c: Career): CarStats {
  return computeStats(carDef(c.car), c.upgrades, c.tuning);
}

/** Bars for the UI, 0…1: top speed, acceleration, handling, nitrous. */
export function statBars(s: CarStats): [number, number, number, number] {
  const n = (v: number, lo: number, hi: number) => Math.max(0.04, Math.min(1, (v - lo) / (hi - lo)));
  return [n(s.topSpeed, 45, 85), n(s.accel, 6, 14), n(s.grip * 0.7 + s.steer * 0.3, 0.75, 1.5), s.nitro / MAX_LEVEL];
}

export function formatMoney(n: number): string {
  const s = Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (n < 0 ? '-$' : '$') + s;
}

export function formatTime(seconds: number): string {
  if (!isFinite(seconds) || seconds <= 0) return '--:--.--';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
}

export function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${suffix}`;
}

export function kmh(metersPerSecond: number): number {
  return Math.round(Math.abs(metersPerSecond) * 3.6);
}

/** Linear color of a paint with the career's finish, for a material's base color. */
export function paintColor(index: number): [number, number, number, number] {
  const p = PAINTS[index] ?? PAINTS[0];
  return [p.color[0], p.color[1], p.color[2], 1];
}

/** The rival names, by grid slot. */
export const RIVALS = ['Vex', 'Ronin', 'Kat', 'Diesel', 'Nova', 'Blaze'];
