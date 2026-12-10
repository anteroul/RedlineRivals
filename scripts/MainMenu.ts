import { AudioClip, Button, SFX_PRESETS, Script, Slider, Text2D, audio, sceneManager, save, ui, type GameObject } from 'messier';
import { applyVolumes } from './MusicPlayer';
import { CARS, carDef, formatMoney, loadCareer, paintColor } from './GameData';
import { paintCar } from './CarLook';

/** The title screen: continue or start a career, settings, how to play and quit, over a car on a turntable. */
export default class MainMenu extends Script {
  /** Turntable speed, degrees per second. */
  spin = 14;
  private _turntable: GameObject | null = null;
  private _angle = 0;
  private _resetArmed = false;
  private readonly _click = AudioClip.synth({ ...SFX_PRESETS.select, volume: 0.35 });

  start(): void {
    applyVolumes();
    const career = loadCareer();
    this._turntable = this.scene.findByName('Turntable');
    // Show the career's car in its paint, or the Vesper in red.
    const shown = career ? carDef(career.car) : CARS[1];
    for (const c of CARS) {
      const obj = this._turntable?.find(c.name);
      if (!obj) continue;
      obj.setActive(c.id === shown.id);
      if (c.id === shown.id) paintCar(obj, paintColor(career?.paint ?? shown.paint), career?.metallic ?? true, career?.upgrades.aero ?? 0);
    }

    const info = this.text('Career Info');
    if (info) info.text = career ? `${shown.name}  ·  ${formatMoney(career.money)}  ·  ${career.wins} wins in ${career.races} races` : '';

    const cont = this.button('Continue');
    if (cont) {
      cont.interactable = !!career;
      cont.clicked.connect(() => this.go('Garage'), this);
    }
    this.button('New Career')?.clicked.connect(() => this.go('Car Select'), this);
    this.button('Settings')?.clicked.connect(() => this.showPanel('Settings Panel'), this);
    this.button('How To Play')?.clicked.connect(() => this.showPanel('Help Panel'), this);
    this.button('Settings Back')?.clicked.connect(() => this.showPanel(null), this);
    this.button('Help Back')?.clicked.connect(() => this.showPanel(null), this);
    this.button('Quit')?.clicked.connect(() => this.quit(), this);
    this.button('Quit Back')?.clicked.connect(() => this.showPanel(null), this);

    const music = this.slider('Music Volume');
    if (music) {
      music.value = save.get('musicVolume', 0.7);
      music.changed.connect((v) => {
        save.set('musicVolume', v);
        applyVolumes();
      }, this);
    }
    const sfx = this.slider('SFX Volume');
    if (sfx) {
      sfx.value = save.get('sfxVolume', 0.9);
      sfx.changed.connect((v) => {
        save.set('sfxVolume', v);
        applyVolumes();
        audio.play(this._click, { bus: 'sfx' });
      }, this);
    }
    const reset = this.button('Reset Career');
    if (reset) {
      reset.interactable = !!career;
      reset.clicked.connect(() => {
        if (!this._resetArmed) {
          this._resetArmed = true;
          reset.text = 'Click again to erase';
          return;
        }
        save.delete('career');
        reset.text = 'Career erased';
        reset.interactable = false;
        if (cont) cont.interactable = false;
        if (info) info.text = '';
      }, this);
    }

    ui.cancelled.connect(() => this.showPanel(null), this);
    this.showPanel(null);
  }

  update(dt: number): void {
    this._angle += this.spin * dt;
    this._turntable?.transform.setEulerDeg(0, this._angle, 0);
  }

  private showPanel(name: string | null): void {
    for (const p of ['Settings Panel', 'Help Panel', 'Quit Panel']) this.scene.findByName(p)?.setActive(p === name);
    this.scene.findByName('Menu Buttons')?.setActive(name === null);
    const focus =
      name === 'Settings Panel' ? this.slider('Music Volume') : name === 'Help Panel' ? this.button('Help Back') : name === 'Quit Panel' ? this.button('Quit Back') : null;
    if (focus) ui.focus(focus);
    else {
      const cont = this.button('Continue');
      ui.focus(cont?.interactable ? cont : this.button('New Career'));
    }
    if (name) audio.play(this._click, { bus: 'sfx' });
  }

  /**
   * Closes the window where the host allows it (a desktop wrapper, or a window the game was opened in). Browsers refuse
   * to close a tab the player opened themselves, so the game says goodbye instead.
   */
  private quit(): void {
    (globalThis as { close?: () => void }).close?.();
    this.showPanel('Quit Panel');
  }

  private go(scene: string): void {
    audio.play(this._click, { bus: 'sfx' });
    void sceneManager.loadScene(scene);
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
