import {
  AudioClip, AudioSource, Button, CameraComponent, GameObject, ParticleSystem, SFX_PRESETS, Script, Text2D, Time, audio, draw2d,
  input, quat, save, sceneManager, ui, type AudioVoice,
} from 'messier';
import { CarSim, AiDriver, collideCars, type CarInput } from './CarSim';
import { WheelRig, paintCar } from './CarLook';
import {
  CARS, PAINTS, RIVALS, TRACKS, carDef, careerStats, computeStats, formatMoney, formatTime, kmh, loadCareer, newCareer,
  ordinal, paintColor, saveCareer, type CarDef, type Career, type TrackInfo,
} from './GameData';
import { racingLine, type RacingLine } from './Tracks';

type Phase = 'intro' | 'countdown' | 'racing' | 'finished' | 'results';

interface Racer {
  name: string;
  def: CarDef;
  sim: CarSim;
  ai: AiDriver | null;
  obj: GameObject;
  wheels: WheelRig;
  engine: AudioSource | null;
  smoke: ParticleSystem[];
  sparks: ParticleSystem | null;
  flame: ParticleSystem | null;
  lapStart: number;
  bestLap: number;
  lastLap: number;
  /** Laps completed when last checked, to time each one. */
  laps: number;
  finishTime: number;
  finishOrder: number;
  /** Smoothed body roll and pitch, degrees. */
  roll: number;
  pitch: number;
}

const ENGINE = AudioClip.synth({ ...SFX_PRESETS.hum, frequency: 62, lowpass: 900, volume: 0.32, vibratoDepth: 0.02, vibratoSpeed: 24 }, 'Engine');
const SKID = AudioClip.synth({ ...SFX_PRESETS.explosion, wave: 'noise', frequency: 900, slide: 0, punch: 0, attack: 0, sustain: 1, decay: 0, lowpass: 1800, volume: 0.25 }, 'Skid');
const BEEP = AudioClip.synth({ ...SFX_PRESETS.blip, frequency: 520, volume: 0.45 });
const GO = AudioClip.synth({ ...SFX_PRESETS.blip, frequency: 1040, sustain: 0.25, volume: 0.5 });
const CRASH = AudioClip.synth({ ...SFX_PRESETS.thump, volume: 0.6 });
const BUMP = AudioClip.synth({ ...SFX_PRESETS.hit, frequency: 220, volume: 0.45 });
const WHOOSH = AudioClip.synth({ ...SFX_PRESETS.explosion, wave: 'noise', frequency: 400, slide: 0.3, punch: 0, attack: 0.05, sustain: 0.2, decay: 0.4, lowpass: 2500, volume: 0.35 });
const LAP = AudioClip.synth({ ...SFX_PRESETS.coin, volume: 0.4 });

const CAMERA_MODES = ['chase', 'far', 'hood'] as const;

/**
 * Runs a race on its track scene: lines up the player's car and five rivals, counts down, drives every car at a fixed
 * rate (CarSim), keeps laps and positions, follows the player with the camera, draws the HUD, and pays out at the end.
 */
export default class RaceManager extends Script {
  /** Which race of GameData.TRACKS this scene is. */
  trackIndex = 0;
  /** Seconds of the opening fly-by before the countdown (any key skips it). */
  introSeconds = 4;
  private _track!: TrackInfo;
  private _line!: RacingLine;
  private _career!: Career;
  private _racers: Racer[] = [];
  private _player!: Racer;
  private _phase: Phase = 'intro';
  private _phaseTime = 0;
  private _raceTime = 0;
  private _finishCount = 0;
  private _camera: GameObject | null = null;
  private _cameraMode = 0;
  private _camPos: [number, number, number] = [0, 5, 10];
  private _shake = 0;
  private _paused = false;
  private _wrongWay = 0;
  private _skid: AudioVoice | null = null;
  private _countdownShown = 4;
  private _prize = 0;
  private _position = 0;
  private _message = '';
  private _messageTime = 0;
  private _lastNitro = false;
  private _minimap: [number, number][] = [];
  private _bounds = [0, 0, 1, 1];

  start(): void {
    this._track = TRACKS[this.trackIndex] ?? TRACKS[0];
    const line = racingLine(this._track.scene);
    if (!line) throw new Error(`No racing line for ${this._track.scene}`);
    this._line = line;
    this._career = loadCareer() ?? newCareer(CARS[1].id);
    this._camera = this.scene.findByName('Race Camera');
    this.buildGrid();
    this.buildMinimap();

    this.button('Resume')?.clicked.connect(() => this.setPaused(false), this);
    this.button('Restart')?.clicked.connect(() => this.leave(this._track.scene), this);
    this.button('Quit Race')?.clicked.connect(() => this.leave('Garage'), this);
    this.button('Results Continue')?.clicked.connect(() => this.leave('Garage'), this);
    this.button('Results Retry')?.clicked.connect(() => this.retry(), this);
    ui.cancelled.connect(() => {
      if (this._paused) this.setPaused(false);
    }, this);
    this.scene.findByName('Pause Panel')?.setActive(false);
    this.scene.findByName('Results Panel')?.setActive(false);
    this.placeCamera(1, true);
  }

  onDestroy(): void {
    Time.timeScale = 1;
    this._skid?.stop();
  }

  // ---- setup

  private buildGrid(): void {
    const templates = this.scene.findByName('Templates');
    const fx = templates?.find('Car FX') ?? null;
    const random = seeded(this.trackIndex * 7919 + this._career.races * 31 + 17);
    const playerSlot = 3;
    const rivals = RIVALS.slice();
    const usedPaint = new Set([this._career.paint]);
    for (let slot = 0; slot < 6; slot++) {
      const isPlayer = slot === playerSlot;
      const def = isPlayer ? carDef(this._career.car) : CARS[Math.floor(random() * CARS.length)];
      const template = templates?.find(def.name);
      if (!template) throw new Error(`Templates/${def.name} is missing`);
      const obj = GameObject.instantiate(template, this.scene.root);
      obj.name = isPlayer ? 'Player' : `Rival ${slot}`;
      obj.setActive(true);
      let paint = this._career.paint;
      if (!isPlayer) {
        do paint = Math.floor(random() * PAINTS.length);
        while (usedPaint.has(paint) && usedPaint.size < PAINTS.length);
        usedPaint.add(paint);
      }
      paintCar(obj, paintColor(paint), isPlayer ? this._career.metallic : random() < 0.6, isPlayer ? (this._career.upgrades.aero ?? 0) : this._track.aiUpgrades);

      const stats = isPlayer
        ? careerStats(this._career)
        : computeStats(def, Object.fromEntries(['engine', 'turbo', 'transmission', 'tires', 'suspension', 'aero', 'nitrous'].map((k) => [k, this._track.aiUpgrades])), {
            gearing: 0, steering: 0, balance: 0, downforce: 0,
          });
      const sim = new CarSim(stats, this._line);
      const row = Math.floor(slot / 2), side = slot % 2 ? 3 : -3;
      sim.place(this._line.length - 10 - row * 10 - (slot % 2) * 3, side);
      const skill = this._track.aiSkill + (random() - 0.5) * 0.05;
      const ai = isPlayer ? null : new AiDriver(sim, skill, side, random);

      const effects = fx ? GameObject.instantiate(fx, obj) : null;
      effects?.setActive(true);
      const ps = (n: string) => effects?.find(n)?.getComponent(ParticleSystem) ?? null;
      const engine = obj.addComponent(AudioSource, {
        clip: ENGINE, loop: true, spatial: !isPlayer, minDistance: 6, maxDistance: 90, volume: isPlayer ? 0.55 : 0.5, bus: 'sfx',
      });
      engine.play();

      const racer: Racer = {
        name: isPlayer ? 'You' : rivals.splice(Math.floor(random() * rivals.length), 1)[0],
        def, sim, ai, obj,
        wheels: new WheelRig(obj),
        engine,
        smoke: [ps('Smoke L'), ps('Smoke R')].filter((p): p is ParticleSystem => !!p),
        sparks: ps('Sparks'),
        flame: ps('Nitro Flame'),
        lapStart: 0, bestLap: 0, lastLap: 0, laps: -1, finishTime: 0, finishOrder: 0, roll: 0, pitch: 0,
      };
      if (isPlayer) {
        this._player = racer;
        const lamp = templates?.find('Headlight');
        if (lamp) GameObject.instantiate(lamp, obj).setActive(true);
      }
      this._racers.push(racer);
      this.pose(racer, 0);
    }
  }

  private buildMinimap(): void {
    const l = this._line;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < l.n; i++) {
      minX = Math.min(minX, l.x[i]);
      maxX = Math.max(maxX, l.x[i]);
      minZ = Math.min(minZ, l.z[i]);
      maxZ = Math.max(maxZ, l.z[i]);
    }
    this._bounds = [minX, minZ, maxX - minX, maxZ - minZ];
    for (let i = 0; i < l.n; i += 2) this._minimap.push([l.x[i], l.z[i]]);
  }

  // ---- the frame

  fixedUpdate(dt: number): void {
    if (this._paused) return;
    const racing = this._phase === 'racing' || this._phase === 'finished' || this._phase === 'results';
    const sims = this._racers.map((r) => r.sim);
    for (const r of this._racers) {
      let control: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };
      if (racing) {
        if (r.ai) {
          // A little rubber banding keeps the pack together without cancelling out upgrades.
          const gap = r.sim.progress - this._player.sim.progress;
          r.ai.boost = Math.max(-0.035, Math.min(0.04, -gap / 9000));
          control = r.ai.drive(dt, sims);
          if (r.finishOrder) control.throttle = Math.min(control.throttle, 0.4); // a cool-down lap
        } else if (this._phase === 'racing') control = this.playerInput();
      }
      r.sim.step(dt, control);
    }
    collideCars(sims);
    if (racing) this.keepScore();
  }

  update(dt: number): void {
    this._phaseTime += dt;
    if (input.pressed('pause') && this._phase !== 'results') this.setPaused(!this._paused);
    if (this._paused) {
      this.drawHud();
      return;
    }
    if (input.pressed('camera')) this._cameraMode = (this._cameraMode + 1) % CAMERA_MODES.length;
    if (input.pressed('reset') && this._phase === 'racing') this.resetPlayer();

    switch (this._phase) {
      case 'intro':
        if (this._phaseTime > this.introSeconds || input.pressedCodes.length > 0) this.setPhase('countdown');
        break;
      case 'countdown': {
        const left = Math.ceil(3 - this._phaseTime);
        if (left !== this._countdownShown && left > 0) {
          this._countdownShown = left;
          audio.play(BEEP, { bus: 'sfx' });
        }
        if (this._phaseTime >= 3) {
          this.setPhase('racing');
          audio.play(GO, { bus: 'sfx' });
          this.flash('GO!', 1.2);
        }
        break;
      }
      case 'racing':
      case 'finished':
        this._raceTime += dt;
        break;
    }
    if (this._phase === 'finished' && (this._finishCount === this._racers.length || this._phaseTime > 14)) this.showResults();

    for (const r of this._racers) this.pose(r, dt);
    this.sounds();
    this.placeCamera(dt);
    if (this._messageTime > 0) this._messageTime -= dt;
    this.drawHud();
  }

  private playerInput(): CarInput {
    if (save.get('autopilot', false)) {
      this._player.ai ??= new AiDriver(this._player.sim, 0.97, 0, seeded(5));
      return this._player.ai.drive(Time.fixedDeltaTime, this._racers.map((r) => r.sim));
    }
    return {
      throttle: input.value('throttle'),
      brake: input.value('brake'),
      steer: input.axis('steer'),
      handbrake: input.isDown('handbrake'),
      nitro: input.isDown('nitro'),
    };
  }

  private setPhase(p: Phase): void {
    this._phase = p;
    this._phaseTime = 0;
    if (p === 'racing') for (const r of this._racers) r.lapStart = 0;
  }

  /** Laps, finishing and positions, after each fixed step. */
  private keepScore(): void {
    const laps = this._track.laps;
    for (const r of this._racers) {
      const done = r.sim.lapCount;
      if (done > r.laps) {
        if (done >= 1 && r.laps >= 0) {
          const t = this._raceTime - r.lapStart;
          r.lastLap = t;
          if (!r.bestLap || t < r.bestLap) r.bestLap = t;
          if (r === this._player && done < laps) {
            this.flash(done === laps - 1 ? 'FINAL LAP' : `LAP ${done + 1}`, 1.6);
            audio.play(LAP, { bus: 'sfx' });
          }
        }
        r.lapStart = this._raceTime;
        r.laps = done;
      }
      if (!r.finishOrder && done >= laps) {
        r.finishOrder = ++this._finishCount;
        r.finishTime = this._raceTime;
        if (r === this._player) this.playerFinished();
      }
    }
  }

  private standings(): Racer[] {
    return this._racers.slice().sort((a, b) => {
      if (a.finishOrder && b.finishOrder) return a.finishOrder - b.finishOrder;
      if (a.finishOrder || b.finishOrder) return a.finishOrder ? -1 : 1;
      return b.sim.progress - a.sim.progress;
    });
  }

  private playerFinished(): void {
    this._position = this._player.finishOrder;
    this._prize = this._track.prizes[this._position - 1] ?? 0;
    this.setPhase('finished');
    this._player.ai ??= new AiDriver(this._player.sim, 0.85, 0, seeded(9)); // drives the cool-down lap
    this.flash(this._position === 1 ? 'YOU WIN!' : `${ordinal(this._position)} PLACE`, 3);
    audio.play(AudioClip.synth({ ...SFX_PRESETS.powerup, volume: 0.45 }), { bus: 'sfx' });
    // Pay out at once, so leaving early keeps the prize.
    const c = this._career;
    c.money += this._prize;
    c.earnings += this._prize;
    c.races++;
    if (this._position === 1) c.wins++;
    const best = this._player.bestLap;
    const scene = this._track.scene;
    if (best && (!c.bestLaps[scene] || best < c.bestLaps[scene])) c.bestLaps[scene] = best;
    c.lastResult = {
      track: scene, position: this._position, racers: this._racers.length, prize: this._prize, time: this._player.finishTime, bestLap: best,
    };
    saveCareer(c);
  }

  private showResults(): void {
    if (this._phase === 'results') return;
    this.setPhase('results');
    const rows = this.standings().map((r, i) => {
      const time = r.finishOrder ? formatTime(r.finishTime) : 'racing';
      return `${ordinal(i + 1).padEnd(5)}${r.name.padEnd(8)}${r.def.name.padEnd(12)}${time.padStart(9)}`;
    });
    console.log(`${this._track.scene} results:\n${rows.join('\n')}`);
    const panel = this.scene.findByName('Results Panel');
    panel?.setActive(true);
    this.setText('Results Title', this._position === 1 ? 'VICTORY' : `${ordinal(this._position)} PLACE`);
    this.setText('Results Table', rows.join('\n'));
    const best = this._player.bestLap ? `Best lap ${formatTime(this._player.bestLap)}` : '';
    this.setText('Results Prize', `Prize ${formatMoney(this._prize)}   ·   Bank ${formatMoney(this._career.money)}\n${best}`);
    const retry = this.button('Results Retry');
    if (retry) {
      retry.text = this._track.entry ? `Race Again (${formatMoney(this._track.entry)})` : 'Race Again';
      retry.interactable = this._career.money >= this._track.entry;
    }
    ui.focus(this.button('Results Continue'));
  }

  private retry(): void {
    if (this._career.money < this._track.entry) return;
    this._career.money -= this._track.entry;
    saveCareer(this._career);
    this.leave(this._track.scene);
  }

  private leave(scene: string): void {
    Time.timeScale = 1;
    void sceneManager.loadScene(scene);
  }

  private setPaused(on: boolean): void {
    if (this._phase === 'results') return;
    this._paused = on;
    Time.timeScale = on ? 0 : 1;
    this.scene.findByName('Pause Panel')?.setActive(on);
    for (const r of this._racers) if (r.engine) r.engine.volume = on ? 0 : r === this._player ? 0.55 : 0.5;
    if (on) ui.focus(this.button('Resume'));
    else ui.focus(null);
  }

  private resetPlayer(): void {
    const sim = this._player.sim;
    sim.place(sim.s, 0);
    this.flash('RESET', 0.8);
  }

  // ---- looks and sounds

  /** Puts a racer's model where its simulation is, with body roll, pitch and turning wheels. */
  private pose(r: Racer, dt: number): void {
    const sim = r.sim;
    const t = r.obj.transform;
    t.position = [sim.x, 0, sim.z];
    const speed = sim.speed;
    const latAccel = (speed * Math.tan(sim.steerAngle)) / 2.65 * speed;
    const k = Math.min(1, dt * 6);
    r.roll += (Math.max(-4, Math.min(4, latAccel * 0.25)) - r.roll) * k;
    const accel = r === this._player && this._phase === 'racing' ? input.value('throttle') - input.value('brake') * 1.5 : 0;
    r.pitch += (accel * 1.2 - r.pitch) * k;
    const deg = Math.PI / 180;
    t.rotation = quat.multiply(quat.fromAxisAngle([0, 1, 0], sim.yaw), quat.multiply(quat.fromAxisAngle([1, 0, 0], r.pitch * deg), quat.fromAxisAngle([0, 0, 1], r.roll * deg)));
    r.wheels.update(sim.wheelSpin, sim.steerAngle);

    const sliding = sim.slip > 3.5 && Math.abs(speed) > 6;
    for (const s of r.smoke) s.rate = sliding ? Math.min(60, sim.slip * 8) : sim.surface === 'runoff' && Math.abs(speed) > 8 ? 5 : 0;
    if (r.flame) r.flame.rate = sim.nitroActive ? 90 : 0;
    if (sim.wallImpact > 1.5 && r.sparks) {
      r.sparks.transform.position = [Math.sign(sim.lateral) * 0.95, 0.5, -0.5];
      r.sparks.emit(Math.min(40, 6 + Math.round(sim.wallImpact * 3)));
    }
  }

  private sounds(): void {
    for (const r of this._racers) {
      if (!r.engine) continue;
      const [gear, revs] = r.sim.gearAndRevs();
      const idle = this._phase === 'intro' || this._phase === 'countdown';
      const rev = idle && r === this._player ? input.value('throttle') * 0.8 : 0;
      r.engine.pitch = idle ? 0.7 + rev : 0.62 + revs * 0.75 + gear * 0.05 + (r.sim.nitroActive ? 0.1 : 0);
      const near = r.sim;
      if (near.wallImpact > 3) {
        audio.play(CRASH, { bus: 'sfx', volume: Math.min(1, near.wallImpact / 15), position: [near.x, 0.5, near.z] });
        if (r === this._player) {
          this._shake = Math.min(1, this._shake + near.wallImpact / 20);
          input.rumble(0.6, 0.3, 0.2);
        }
      }
      if (near.bump > 2.5 && r === this._player) {
        audio.play(BUMP, { bus: 'sfx', volume: Math.min(1, near.bump / 10) });
        this._shake = Math.min(1, this._shake + near.bump / 25);
      }
    }
    const p = this._player.sim;
    const skidding = p.slip > 4 && Math.abs(p.speed) > 8;
    if (skidding && !this._skid?.playing) this._skid = audio.play(SKID, { bus: 'sfx', loop: true, volume: 0 });
    if (this._skid) {
      this._skid.volume = skidding ? Math.min(0.5, (p.slip - 4) * 0.06) : 0;
      if (!skidding && this._skid.playing) {
        this._skid.stop();
        this._skid = null;
      }
    }
    if (p.nitroActive && !this._lastNitro) audio.play(WHOOSH, { bus: 'sfx' });
    this._lastNitro = p.nitroActive;
  }

  private placeCamera(dt: number, snap = false): void {
    const cam = this._camera;
    if (!cam) return;
    const p = this._player.sim;
    const fx = p.forwardX, fz = p.forwardZ;
    let pos: [number, number, number], look: [number, number, number];
    const speedFrac = Math.min(1.3, Math.abs(p.speed) / 60);
    if (this._phase === 'intro') {
      // Sweep round the grid.
      const a = this._phaseTime * 0.35 + 1.2;
      const back = this._line.pointAt(p.s - 14);
      pos = [back[0] + Math.sin(a) * 26, 7 + this._phaseTime * 0.6, back[1] + Math.cos(a) * 26];
      look = [back[0], 1, back[1]];
      snap = true;
    } else if (this._phase === 'results' || (this._phase === 'finished' && this._phaseTime > 2.5)) {
      const a = this._phaseTime * 0.25;
      pos = [p.x + Math.sin(a) * 9, 3.2, p.z + Math.cos(a) * 9];
      look = [p.x, 0.8, p.z];
    } else {
      const mode = CAMERA_MODES[this._cameraMode];
      if (mode === 'hood') {
        pos = [p.x + fx * 0.2, 1.25, p.z + fz * 0.2];
        look = [p.x + fx * 20, 1.0, p.z + fz * 20];
        snap = true;
      } else {
        const dist = (mode === 'far' ? 9.5 : 6.4) + speedFrac * 1.2;
        const height = mode === 'far' ? 3.6 : 2.4;
        pos = [p.x - fx * dist, height, p.z - fz * dist];
        look = [p.x + fx * 4, 1.0, p.z + fz * 4];
      }
    }
    const k = snap ? 1 : Math.min(1, dt * 7);
    for (let i = 0; i < 3; i++) this._camPos[i] += (pos[i] - this._camPos[i]) * k;
    const shake = this._shake;
    this._shake = Math.max(0, this._shake - dt * 2.5);
    const jitter = () => (Math.random() - 0.5) * shake * 0.5;
    cam.transform.position = [this._camPos[0] + jitter(), this._camPos[1] + jitter(), this._camPos[2] + jitter()];
    cam.transform.lookAt(look);
    const lens = cam.getComponent(CameraComponent);
    if (lens) {
      const target = 60 + speedFrac * 12 + (p.nitroActive ? 8 : 0);
      lens.fovDeg += (target - lens.fovDeg) * Math.min(1, dt * 3);
    }
  }

  private flash(text: string, seconds: number): void {
    this._message = text;
    this._messageTime = seconds;
  }

  // ---- HUD

  private drawHud(): void {
    const W = draw2d.width, H = draw2d.height;
    if (!H) return;
    const k = H / 720;
    const p = this._player;
    const white: [number, number, number, number] = [1, 1, 1, 1];
    const dim: [number, number, number, number] = [1, 1, 1, 0.6];
    const accent: [number, number, number, number] = [1, 0.22, 0.25, 1];
    const panel = { fill: [0.03, 0.03, 0.05, 0.62] as [number, number, number, number] };
    const out = { outlineWidth: 2 * k, outlineColor: [0, 0, 0, 0.8] as [number, number, number, number] };

    if (this._phase === 'intro') {
      draw2d.text(this._track.scene.toUpperCase(), W / 2, H * 0.16, { size: 54 * k, bold: true, align: 'center', color: white, ...out });
      draw2d.text(`${this._track.laps} laps   ·   ${this._racers.length} racers   ·   win ${formatMoney(this._track.prizes[0])}`, W / 2, H * 0.16 + 62 * k, {
        size: 20 * k, align: 'center', color: white, ...out,
      });
      const help = 'W / ↑ throttle   S / ↓ brake   A D steer   Space handbrake   Shift nitrous   C camera   R reset   Esc pause';
      draw2d.rect(W / 2 - 470 * k, H - 120 * k, 940 * k, 40 * k, panel, 8 * k);
      draw2d.text(help, W / 2, H - 100 * k, { size: 15 * k, align: 'center', baseline: 'middle', color: dim });
      return;
    }
    if (this._phase === 'results') return;

    // Position and laps, top left.
    const standings = this.standings();
    const pos = standings.indexOf(p) + 1;
    draw2d.rect(24 * k, 24 * k, 230 * k, 120 * k, panel, 10 * k);
    draw2d.text(`${pos}`, 40 * k, 30 * k, { size: 74 * k, bold: true, color: white });
    draw2d.text(`/ ${this._racers.length}`, (48 + draw2d.measureText(`${pos}`, { size: 74 * k, bold: true }).width / k) * k, 66 * k, { size: 26 * k, color: dim });
    const lap = Math.max(1, Math.min(this._track.laps, p.sim.lapCount + 1));
    draw2d.text(`LAP ${lap}/${this._track.laps}`, 150 * k, 38 * k, { size: 20 * k, bold: true, color: accent });
    draw2d.text(formatTime(this._phase === 'countdown' ? 0 : this._raceTime - p.lapStart), 150 * k, 66 * k, { size: 17 * k, color: white });
    draw2d.text(`best ${formatTime(p.bestLap)}`, 150 * k, 90 * k, { size: 14 * k, color: dim });
    draw2d.text(`total ${formatTime(this._raceTime)}`, 40 * k, 116 * k, { size: 14 * k, color: dim });

    // Standings, under it.
    standings.forEach((r, i) => {
      const y = (160 + i * 24) * k;
      const me = r === p;
      draw2d.rect(24 * k, y, 230 * k, 22 * k, { fill: me ? [0.8, 0.1, 0.14, 0.75] : [0.03, 0.03, 0.05, 0.45] }, 5 * k);
      const gap = i === 0 ? '' : r.finishOrder ? formatTime(r.finishTime) : `+${Math.max(0, (standings[0].sim.progress - r.sim.progress) / Math.max(10, Math.abs(standings[0].sim.speed))).toFixed(1)}s`;
      draw2d.text(`${i + 1}  ${r.name}`, 34 * k, y + 11 * k, { size: 14 * k, baseline: 'middle', bold: me, color: white });
      draw2d.text(gap, 246 * k, y + 11 * k, { size: 13 * k, baseline: 'middle', align: 'right', color: dim });
    });

    // Minimap, top right.
    const size = 190 * k;
    const mx = W - size - 24 * k, my = 24 * k;
    draw2d.rect(mx - 10 * k, my - 10 * k, size + 20 * k, size + 20 * k, panel, 10 * k);
    const [bx, bz, bw, bh] = this._bounds;
    const s = size / Math.max(bw, bh);
    const ox = mx + (size - bw * s) / 2, oz = my + (size - bh * s) / 2;
    const map = (x: number, z: number): [number, number] => [ox + (x - bx) * s, oz + (z - bz) * s];
    draw2d.polyline(this._minimap.map(([x, z]) => map(x, z)), [1, 1, 1, 0.55], 3 * k, true);
    const [sx, sz] = map(this._line.x[0], this._line.z[0]);
    draw2d.rect(sx - 4 * k, sz - 2 * k, 8 * k, 4 * k, { fill: [1, 1, 1, 1] });
    for (const r of this._racers) {
      const [x, y] = map(r.sim.x, r.sim.z);
      if (r === p) draw2d.circle(x, y, 6 * k, { fill: accent, stroke: white, strokeWidth: 2 * k });
      else draw2d.circle(x, y, 4 * k, { fill: [1, 0.85, 0.3, 1] });
    }

    // Speedometer, bottom right.
    const cx = W - 140 * k, cy = H - 120 * k, R = 92 * k;
    draw2d.circle(cx, cy, R + 14 * k, panel);
    const top = p.sim.stats.topSpeed * 1.2;
    const frac = Math.min(1, Math.abs(p.sim.speed) / top);
    const a0 = Math.PI * 0.75, span = Math.PI * 1.5;
    const arc = (from: number, to: number) => {
      const pts: [number, number][] = [];
      for (let i = 0; i <= 40; i++) {
        const a = a0 + span * (from + ((to - from) * i) / 40);
        pts.push([cx + Math.cos(a) * R, cy + Math.sin(a) * R]);
      }
      return pts;
    };
    draw2d.polyline(arc(0, 1), [1, 1, 1, 0.18], 10 * k);
    if (frac > 0.005) draw2d.polyline(arc(0, frac), p.sim.nitroActive ? [0.3, 0.8, 1, 1] : accent, 10 * k);
    for (let i = 0; i <= 10; i++) {
      const a = a0 + span * (i / 10);
      draw2d.line(cx + Math.cos(a) * (R - 18 * k), cy + Math.sin(a) * (R - 18 * k), cx + Math.cos(a) * (R - 10 * k), cy + Math.sin(a) * (R - 10 * k), dim, 2 * k);
    }
    const na = a0 + span * frac;
    draw2d.line(cx, cy, cx + Math.cos(na) * (R - 6 * k), cy + Math.sin(na) * (R - 6 * k), white, 3 * k);
    draw2d.circle(cx, cy, 7 * k, { fill: accent });
    draw2d.text(`${kmh(p.sim.speed)}`, cx, cy + 32 * k, { size: 36 * k, bold: true, align: 'center', baseline: 'middle', color: white });
    draw2d.text('km/h', cx, cy + 58 * k, { size: 13 * k, align: 'center', baseline: 'middle', color: dim });
    const [gear] = p.sim.gearAndRevs();
    draw2d.text(p.sim.speed < -0.5 ? 'R' : `${gear}`, cx + 62 * k, cy - 6 * k, { size: 22 * k, bold: true, align: 'center', baseline: 'middle', color: accent });

    // Nitrous bar.
    if (p.sim.stats.nitro > 0) {
      const w = 220 * k, x = W - 140 * k - w / 2, y = H - 18 * k;
      draw2d.rect(x, y - 10 * k, w, 10 * k, { fill: [1, 1, 1, 0.15] }, 5 * k);
      draw2d.rect(x, y - 10 * k, w * p.sim.nitroFuel, 10 * k, { fill: p.sim.nitroActive ? [0.5, 0.9, 1, 1] : [0.2, 0.6, 1, 0.9] }, 5 * k);
      draw2d.text('N2O', x - 8 * k, y - 5 * k, { size: 13 * k, bold: true, align: 'right', baseline: 'middle', color: [0.4, 0.8, 1, 1] });
    }

    // Big messages in the middle.
    let big = '';
    if (this._phase === 'countdown') big = `${Math.max(1, Math.ceil(3 - this._phaseTime))}`;
    else if (this._messageTime > 0) big = this._message;
    else if (this._phase === 'racing') {
      const heading = this._line.headingAt(p.sim.s);
      const off = Math.atan2(Math.sin(p.sim.yaw - heading), Math.cos(p.sim.yaw - heading));
      this._wrongWay = Math.abs(off) > 2 && p.sim.speed > 3 ? this._wrongWay + Time.deltaTime : 0;
      if (this._wrongWay > 1.2) big = 'WRONG WAY';
    }
    if (big) draw2d.text(big, W / 2, H * 0.3, { size: 84 * k, bold: true, align: 'center', baseline: 'middle', color: big === 'WRONG WAY' ? accent : white, outlineWidth: 4 * k, outlineColor: [0, 0, 0, 0.85] });
    if (this._paused) draw2d.rect(0, 0, W, H, { fill: [0, 0, 0, 0.35] });
  }

  // ---- lookups

  private setText(name: string, value: string): void {
    const t = this.scene.findByName(name)?.getComponent(Text2D);
    if (t) t.text = value;
  }
  private button(name: string): Button | null {
    return this.scene.findByName(name)?.getComponent(Button) ?? null;
  }
}

/** A small seeded random generator, so a race's grid is the same each time you replay it. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
