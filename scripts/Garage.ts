import { AudioClip, Button, SFX_PRESETS, Script, Slider, Text2D, Toggle, audio, input, sceneManager, ui, type GameObject } from 'messier';
import {
  CARS, MAX_LEVEL, PAINTS, PAINT_COST, TRACKS, TUNING_KEYS, UPGRADES, carDef, careerStats, formatMoney, formatTime, kmh,
  loadCareer, newCareer, ordinal, paintColor, saveCareer, statBars, type Career,
} from './GameData';
import { paintCar } from './CarLook';

const TABS = ['Performance', 'Tuning', 'Paint', 'Race'] as const;
type Tab = (typeof TABS)[number];

const TUNING_TEXT: Record<string, string> = {
  gearing: 'Short gears pull harder out of corners; long gears reach a higher top speed.',
  steering: 'Quick steering turns in sharply; slow steering is calmer at speed.',
  balance: 'Grip keeps the car planted; drift lets the rear slide more easily (and refills nitrous faster).',
  downforce: 'More downforce sticks the car to the road in fast corners, at the cost of top speed.',
};

/**
 * The autoshop between races: buy performance parts, tune the car, repaint it and pick the next race. Every change is
 * saved to the career at once.
 */
export default class Garage extends Script {
  /** Camera orbit speed, degrees per second. */
  orbitSpeed = 6;
  private _career!: Career;
  private _tab: Tab = 'Performance';
  private _car: GameObject | null = null;
  private _camera: GameObject | null = null;
  private _orbit = 30;
  private _toastTime = 0;
  private _selectedUpgrade = 0;
  private readonly _buy = AudioClip.synth({ ...SFX_PRESETS.coin, volume: 0.4 });
  private readonly _deny = AudioClip.synth({ ...SFX_PRESETS.hit, frequency: 140, volume: 0.35 });
  private readonly _click = AudioClip.synth({ ...SFX_PRESETS.blip, volume: 0.3 });

  start(): void {
    this._career = loadCareer() ?? newCareer(CARS[1].id);
    saveCareer(this._career);
    this._camera = this.scene.findByName('Garage Camera');
    const lift = this.scene.findByName('Car Lift');
    for (const c of CARS) {
      const obj = lift?.find(c.name) ?? null;
      obj?.setActive(c.id === this._career.car);
      if (c.id === this._career.car) this._car = obj;
    }

    TABS.forEach((t) => this.button(`Tab ${t}`)?.clicked.connect(() => this.showTab(t), this));
    UPGRADES.forEach((u, i) => this.button(`Upgrade ${u.id}`)?.clicked.connect(() => this.buyUpgrade(i), this));
    for (const key of TUNING_KEYS) {
      const s = this.slider(`Tune ${key}`);
      if (!s) continue;
      s.value = this._career.tuning[key];
      s.changed.connect((v) => {
        this._career.tuning[key] = Math.round(v * 10) / 10;
        this.setText('Tuning Info', TUNING_TEXT[key]);
        this.commit();
      }, this);
    }
    this.button('Reset Tuning')?.clicked.connect(() => {
      for (const key of TUNING_KEYS) {
        this._career.tuning[key] = 0;
        const s = this.slider(`Tune ${key}`);
        if (s) s.value = 0;
      }
      this.toast('Tuning reset to the factory setup.');
      this.commit();
    }, this);
    PAINTS.forEach((_, i) => this.button(`Paint ${i}`)?.clicked.connect(() => this.buyPaint(i), this));
    const metallic = this.scene.findByName('Metallic')?.getComponent(Toggle);
    if (metallic) {
      metallic.checked = this._career.metallic;
      metallic.changed.connect((on) => {
        this._career.metallic = on;
        this.commit();
      }, this);
    }
    TRACKS.forEach((_, i) => this.button(`Track ${i}`)?.clicked.connect(() => this.selectTrack(i), this));
    this.button('Start Race')?.clicked.connect(() => this.startRace(), this);
    this.button('Main Menu')?.clicked.connect(() => void sceneManager.loadScene('Main Menu'), this);
    ui.cancelled.connect(() => void sceneManager.loadScene('Main Menu'), this);

    const result = this._career.lastResult;
    if (result) {
      const best = result.bestLap > 0 ? `   ·   best lap ${formatTime(result.bestLap)}` : '';
      this.setText('Result Banner', `${ordinal(result.position)} of ${result.racers} at ${result.track}   ·   prize ${formatMoney(result.prize)}${best}`);
      this._career.lastResult = null;
      saveCareer(this._career);
    } else this.setText('Result Banner', '');

    this.showTab('Performance', true);
    this.refresh();
  }

  update(dt: number): void {
    if (input.pressed('KeyQ', 'GamepadLeftShoulder')) this.showTab(TABS[(TABS.indexOf(this._tab) + TABS.length - 1) % TABS.length]);
    if (input.pressed('KeyE', 'GamepadRightShoulder')) this.showTab(TABS[(TABS.indexOf(this._tab) + 1) % TABS.length]);

    // The upgrade under the focus explains itself.
    if (this._tab === 'Performance') {
      const f = ui.focused;
      const i = UPGRADES.findIndex((u) => this.button(`Upgrade ${u.id}`) === f);
      if (i >= 0 && i !== this._selectedUpgrade) {
        this._selectedUpgrade = i;
        this.describeUpgrade(i);
      }
    }

    this._orbit += this.orbitSpeed * dt;
    const cam = this._camera;
    if (cam) {
      const a = (this._orbit * Math.PI) / 180;
      const d = 7.4;
      const x = Math.sin(a) * d, z = Math.cos(a) * d;
      cam.transform.position = [x, 2.3, z];
      // Aim to the left of the car, so it sits in the free right half of the screen.
      const rx = Math.cos(a), rz = -Math.sin(a);
      cam.transform.lookAt([-rx * 2.4, 0.7, -rz * 2.4]);
    }

    if (this._toastTime > 0) {
      this._toastTime -= dt;
      if (this._toastTime <= 0) this.setText('Toast', '');
    }
  }

  private showTab(tab: Tab, quiet = false): void {
    this._tab = tab;
    for (const t of TABS) {
      this.scene.findByName(`Panel ${t}`)?.setActive(t === tab);
      const b = this.button(`Tab ${t}`);
      if (b) b.color = t === tab ? [0.85, 0.12, 0.16, 0.95] : [0.12, 0.13, 0.16, 0.92];
    }
    if (tab === 'Performance') {
      ui.focus(this.button(`Upgrade ${UPGRADES[this._selectedUpgrade].id}`));
      this.describeUpgrade(this._selectedUpgrade);
    } else if (tab === 'Tuning') {
      ui.focus(this.slider(`Tune ${TUNING_KEYS[0]}`));
      this.setText('Tuning Info', 'Drag a slider, or focus one and use the arrow keys. Tuning is free.');
    } else if (tab === 'Paint') ui.focus(this.button(`Paint ${this._career.paint}`));
    else {
      this.selectTrack(this._career.track, true);
      ui.focus(this.button('Start Race'));
    }
    if (!quiet) audio.play(this._click, { bus: 'sfx' });
  }

  private buyUpgrade(i: number): void {
    const u = UPGRADES[i];
    this._selectedUpgrade = i;
    const lvl = this._career.upgrades[u.id] ?? 0;
    if (lvl >= MAX_LEVEL) {
      this.toast(`${u.name} is fully upgraded.`);
      return;
    }
    const cost = this.upgradeCost(i, lvl);
    if (this._career.money < cost) {
      this.toast(`Not enough cash: ${u.name} level ${lvl + 1} costs ${formatMoney(cost)}.`, true);
      return;
    }
    this._career.money -= cost;
    this._career.upgrades[u.id] = lvl + 1;
    this.toast(`${u.name} upgraded to level ${lvl + 1}!`);
    audio.play(this._buy, { bus: 'sfx' });
    this.commit();
    this.describeUpgrade(i);
  }

  /** Parts cost more on faster cars. */
  private upgradeCost(i: number, lvl: number): number {
    const factor = { kestrel: 0.9, vesper: 1, brute: 1.15 }[this._career.car] ?? 1;
    return Math.round((UPGRADES[i].costs[lvl] * factor) / 50) * 50;
  }

  private describeUpgrade(i: number): void {
    const u = UPGRADES[i];
    const lvl = this._career.upgrades[u.id] ?? 0;
    const next = lvl >= MAX_LEVEL ? 'Fully upgraded.' : `Level ${lvl + 1}: ${formatMoney(this.upgradeCost(i, lvl))}.`;
    this.setText('Upgrade Info', `${u.name.toUpperCase()}\n${u.blurb}\n${next}`);
  }

  private buyPaint(i: number): void {
    if (i === this._career.paint) {
      this.toast(`Already painted ${PAINTS[i].name}.`);
      return;
    }
    if (this._career.money < PAINT_COST) {
      this.toast(`A respray costs ${formatMoney(PAINT_COST)}.`, true);
      return;
    }
    this._career.money -= PAINT_COST;
    this._career.paint = i;
    this.toast(`Resprayed in ${PAINTS[i].name}.`);
    audio.play(this._buy, { bus: 'sfx' });
    this.commit();
  }

  private selectTrack(i: number, quiet = false): void {
    this._career.track = i;
    const t = TRACKS[i];
    TRACKS.forEach((_, k) => {
      const b = this.button(`Track ${k}`);
      if (b) b.color = k === i ? [0.85, 0.12, 0.16, 0.95] : [0.12, 0.13, 0.16, 0.92];
    });
    const best = this._career.bestLaps[t.scene];
    const prizes = t.prizes.slice(0, 3).map((p, k) => `${ordinal(k + 1)} ${formatMoney(p)}`).join('   ');
    this.setText(
      'Race Info',
      `${t.scene.toUpperCase()}   ·   ${t.laps} laps   ·   5 rivals\n${t.blurb}\nPrizes: ${prizes}   (down to ${formatMoney(t.prizes[t.prizes.length - 1])} for last)\n` +
        `Entry fee: ${t.entry ? formatMoney(t.entry) : 'free'}${best ? `   ·   your best lap ${formatTime(best)}` : ''}`,
    );
    saveCareer(this._career);
    if (!quiet) audio.play(this._click, { bus: 'sfx' });
  }

  private startRace(): void {
    const t = TRACKS[this._career.track];
    if (this._career.money < t.entry) {
      this.toast(`The entry fee is ${formatMoney(t.entry)}. Race somewhere cheaper first.`, true);
      return;
    }
    this._career.money -= t.entry;
    saveCareer(this._career);
    audio.play(this._click, { bus: 'sfx' });
    void sceneManager.loadScene(t.scene);
  }

  /** Saves the career and shows it. */
  private commit(): void {
    saveCareer(this._career);
    this.refresh();
  }

  private refresh(): void {
    const c = this._career;
    const def = carDef(c.car);
    this.setText('Money', formatMoney(c.money));
    this.setText('Car Title', `${def.name}   ·   ${PAINTS[c.paint]?.name ?? ''}${c.metallic ? ' metallic' : ''}`);
    this.setText('Record', `${c.races} races   ·   ${c.wins} wins   ·   ${formatMoney(c.earnings)} won`);
    UPGRADES.forEach((u, i) => {
      const b = this.button(`Upgrade ${u.id}`);
      if (!b) return;
      const lvl = c.upgrades[u.id] ?? 0;
      const pips = '■'.repeat(lvl) + '□'.repeat(MAX_LEVEL - lvl);
      b.text = `${u.name}   ${pips}   ${lvl >= MAX_LEVEL ? 'MAXED' : formatMoney(this.upgradeCost(i, lvl))}`;
      b.textColor = lvl < MAX_LEVEL && c.money < this.upgradeCost(i, lvl) ? [1, 1, 1, 0.45] : [1, 1, 1, 1];
    });
    PAINTS.forEach((p, i) => {
      const b = this.button(`Paint ${i}`);
      if (b) b.text = i === c.paint ? `✓ ${p.name}` : p.name;
    });
    const stats = careerStats(c);
    const bars = statBars(stats);
    ['Stat Top', 'Stat Accel', 'Stat Handling', 'Stat Nitro'].forEach((n, k) => {
      const s = this.slider(n);
      if (s) s.value = bars[k];
    });
    this.setText(
      'Stat Numbers',
      `${kmh(stats.topSpeed)} km/h top   ·   0-100 in ${(27.8 / (stats.accel * 0.8)).toFixed(1)} s\n${stats.grip.toFixed(2)} g grip   ·   ${stats.nitro ? `nitrous level ${stats.nitro}` : 'no nitrous'}`,
    );
    if (this._car) paintCar(this._car, paintColor(c.paint), c.metallic, c.upgrades.aero ?? 0);
  }

  private toast(text: string, error = false): void {
    const t = this.text('Toast');
    if (t) {
      t.text = text;
      t.color = error ? [1, 0.45, 0.4, 1] : [0.6, 1, 0.65, 1];
    }
    this._toastTime = 3;
    if (error) audio.play(this._deny, { bus: 'sfx' });
  }

  private setText(name: string, value: string): void {
    const t = this.text(name);
    if (t) t.text = value;
  }
  private button(name: string): Button | null {
    return this.scene.findByName(name)?.getComponent(Button) ?? null;
  }
  private slider(name: string): Slider | null {
    return this.scene.findByName(name)?.getComponent(Slider) ?? null;
  }
  private text(name: string): Text2D | null {
    return this.scene.findByName(name)?.getComponent(Text2D) ?? null;
  }
}
