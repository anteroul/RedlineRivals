import { AudioSource, Script, Time, audio, draw2d, save, type AudioClip, type AudioVoice } from 'messier';

// Plays the songs of its child Audio Sources (streamed MP3s) on the music bus, one after another. The voice isn't
// tied to an object, so a song keeps playing across a scene change: a scene whose player lists the song that's on
// lets it play on instead of starting over. Module state, because scripts' modules outlive scenes.

const playing: { voice: AudioVoice | null; name: string; since: number } = { voice: null, name: '', since: 0 };

export const SONG_ARTIST = 'Redline Rivals OST';

/** Applies the saved volumes to the mixer buses. */
export function applyVolumes(): void {
  audio.bus('music').volume = save.get('musicVolume', 0.7);
  audio.bus('sfx').volume = save.get('sfxVolume', 0.9);
}

/** The song playing now ('' for none). */
export function nowPlaying(): string {
  return playing.voice?.playing ? playing.name : '';
}

export default class MusicPlayer extends Script {
  /** 1: start on a random song and play them in a shuffled order. */
  shuffle = 0;
  /** 1: show the song's name for a few seconds when one starts. */
  announce = 1;
  private _songs: { name: string; clip: AudioClip }[] = [];
  private _order: number[] = [];
  private _at = 0;
  private _retry = 0;
  private _shownAt = -10;

  start(): void {
    applyVolumes();
    for (const child of this.object.children) {
      const source = child.getComponent(AudioSource);
      if (source?.clip) this._songs.push({ name: child.name, clip: source.clip });
    }
    this._order = this._songs.map((_, i) => i);
    if (this.shuffle) {
      for (let i = this._order.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [this._order[i], this._order[j]] = [this._order[j], this._order[i]];
      }
    }
    // A song of this list that's already on keeps going.
    const on = this._order.findIndex((i) => this._songs[i].name === playing.name);
    if (on >= 0 && playing.voice?.playing) {
      this._at = on;
      return;
    }
    playing.voice?.stop();
    playing.voice = null;
    playing.name = '';
    this._at = 0;
    this.playCurrent();
  }

  update(dt: number): void {
    if (!this._songs.length) return;
    if (playing.voice?.playing) {
      if (this.announce && playing.since !== this._shownAt) this._shownAt = playing.since;
      this.drawAnnouncement();
      return;
    }
    // Nothing on: the song ended (next one), or audio wasn't allowed yet (try again shortly).
    this._retry -= dt;
    if (this._retry > 0) return;
    this._retry = 0.5;
    if (playing.name && this._songs.some((s) => s.name === playing.name)) this._at = (this._at + 1) % this._order.length;
    this.playCurrent();
  }

  /** Skips to the next song. */
  next(): void {
    this._at = (this._at + 1) % this._order.length;
    playing.voice?.stop();
    this.playCurrent();
  }

  private playCurrent(): void {
    const song = this._songs[this._order[this._at]];
    if (!song) return;
    const voice = audio.play(song.clip, { bus: 'music', volume: 0.8, loop: this._songs.length === 1 });
    if (!voice) return;
    playing.voice = voice;
    playing.name = song.name;
    playing.since = Time.unscaledTime;
  }

  private drawAnnouncement(): void {
    const age = Time.unscaledTime - playing.since;
    if (!this.announce || age > 5 || !draw2d.height) return;
    const k = draw2d.height / 720;
    const alpha = Math.min(1, age * 3, (5 - age) * 2);
    const text = `Now playing: ${playing.name}`;
    const w = draw2d.measureText(text, { size: 15 * k }).width + 36 * k;
    const x = 20 * k, y = draw2d.height - 56 * k; // bottom left: every scene keeps that corner free
    draw2d.rect(x, y, w, 36 * k, { fill: [0.05, 0.05, 0.08, 0.75 * alpha], stroke: [1, 0.25, 0.3, alpha], strokeWidth: 1.5 * k }, 8 * k);
    draw2d.text(text, x + 18 * k, y + 18 * k, { size: 15 * k, color: [1, 1, 1, alpha], baseline: 'middle' });
  }
}
