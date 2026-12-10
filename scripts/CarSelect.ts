import { AudioClip, Button, SFX_PRESETS, Script, Slider, Text2D, audio, input, sceneManager, ui, type GameObject } from 'messier';
import { CARS, computeStats, kmh, newCareer, paintColor, saveCareer, START_MONEY, statBars, formatMoney } from './GameData';
import { paintCar } from './CarLook';

/** Choosing the first car of a new career: the cars on podiums, the camera gliding to the one in focus. */
export default class CarSelect extends Script {
  private _index = 1;
  private _cars: (GameObject | null)[] = [];
  private _camera: GameObject | null = null;
  private _camX = 0;
  private _angle = 0;
  private readonly _click = AudioClip.synth({ ...SFX_PRESETS.blip, volume: 0.3 });
  private readonly _confirm = AudioClip.synth({ ...SFX_PRESETS.powerup, volume: 0.35 });

  start(): void {
    const lineup = this.scene.findByName('Lineup');
    this._cars = CARS.map((c) => lineup?.find(c.name) ?? null);
    this._cars.forEach((obj, i) => obj && paintCar(obj, paintColor(CARS[i].paint), true, 0));
    this._camera = this.scene.findByName('Showroom Camera');
    this._camX = this._cars[this._index]?.transform.position[0] ?? 0;

    this.button('Prev')?.clicked.connect(() => this.select(this._index - 1), this);
    this.button('Next')?.clicked.connect(() => this.select(this._index + 1), this);
    this.button('Choose')?.clicked.connect(() => this.choose(), this);
    this.button('Back')?.clicked.connect(() => void sceneManager.loadScene('Main Menu'), this);
    ui.cancelled.connect(() => void sceneManager.loadScene('Main Menu'), this);
    const start = this.text('Start Money');
    if (start) start.text = `Your career starts with ${formatMoney(START_MONEY)}. Win races, earn cash, build your car.`;
    this.select(this._index, true);
    ui.focus(this.button('Choose'));
  }

  update(dt: number): void {
    // Arrow keys and the stick pick a car even while a button has the focus (the UI uses them for focus otherwise).
    if (input.pressed('KeyA', 'GamepadLeftShoulder')) this.select(this._index - 1);
    if (input.pressed('KeyD', 'GamepadRightShoulder')) this.select(this._index + 1);

    const target = this._cars[this._index]?.transform.position[0] ?? 0;
    this._camX += (target - this._camX) * Math.min(1, dt * 4);
    this._angle += dt * 20;
    const cam = this._camera;
    if (cam) {
      // Aimed left of the car, so it stands in the right half of the screen, clear of the info panel.
      cam.transform.position = [this._camX - 0.8, 2.0, 7.4];
      cam.transform.lookAt([this._camX - 2.2, 0.9, 0]);
    }
    const car = this._cars[this._index];
    if (car) car.transform.setEulerDeg(0, 215 + Math.sin(this._angle * 0.05) * 25, 0); // front three-quarters
  }

  private select(i: number, quiet = false): void {
    this._index = (i + CARS.length) % CARS.length;
    const def = CARS[this._index];
    const stats = computeStats(def, {}, { gearing: 0, steering: 0, balance: 0, downforce: 0 });
    const bars = statBars(stats);
    const name = this.text('Car Name');
    if (name) name.text = def.name;
    const blurb = this.text('Car Blurb');
    if (blurb) blurb.text = def.blurb;
    const numbers = this.text('Car Numbers');
    if (numbers) numbers.text = `Top speed ${kmh(stats.topSpeed)} km/h   ·   0-100 km/h ${(27.8 / (stats.accel * 0.8)).toFixed(1)} s   ·   Grip ${stats.grip.toFixed(2)} g`;
    ['Stat Top', 'Stat Accel', 'Stat Handling'].forEach((n, k) => {
      const s = this.slider(n);
      if (s) s.value = bars[k];
    });
    const count = this.text('Car Count');
    if (count) count.text = `${this._index + 1} / ${CARS.length}`;
    if (!quiet) audio.play(this._click, { bus: 'sfx' });
  }

  private choose(): void {
    const career = newCareer(CARS[this._index].id);
    saveCareer(career);
    audio.play(this._confirm, { bus: 'sfx' });
    void sceneManager.loadScene('Garage');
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
