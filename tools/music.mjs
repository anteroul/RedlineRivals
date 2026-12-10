// Writes the game's soundtrack: five original songs made by a small synthesizer and sequencer, encoded to MP3 with
// `lame` (run inside `nix shell nixpkgs#nodejs_22 nixpkgs#lame`). Deterministic: the same code gives the same songs.
//   node tools/music.mjs [outDir]   (default: assets/music)
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 44100;
const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.argv[2] ?? join(here, '../assets/music'));

// ---- helpers

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const midiHz = (m) => 440 * 2 ** ((m - 69) / 12);
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];

/** A stereo float buffer with additive writes. */
class Track {
  constructor(seconds) {
    this.n = Math.ceil(seconds * RATE);
    this.l = new Float32Array(this.n);
    this.r = new Float32Array(this.n);
  }
  add(i, v, pan = 0) {
    if (i < 0 || i >= this.n) return;
    this.l[i] += v * Math.min(1, 1 - pan);
    this.r[i] += v * Math.min(1, 1 + pan);
  }
}

/** Chamberlin state-variable low-pass, per sample. */
function svf() {
  let low = 0, band = 0;
  return (x, cutoff, q = 0.7) => {
    const f = 2 * Math.sin((Math.PI * Math.min(cutoff, RATE / 6)) / RATE);
    low += f * band;
    const high = x - low - (1 / q) * band;
    band += f * high;
    return low;
  };
}

function saw(phase) {
  return 2 * (phase - Math.floor(phase + 0.5));
}
function square(phase, pw = 0.5) {
  return phase - Math.floor(phase) < pw ? 1 : -1;
}

// ---- instruments: each renders one note into a Track at sample `at`

function kick(t, at, gain = 1) {
  const len = Math.floor(0.45 * RATE);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const s = i / RATE;
    const f = 45 + 120 * Math.exp(-s * 28);
    ph += f / RATE;
    const env = Math.exp(-s * 7.5);
    const click = i < 60 ? (1 - i / 60) * 0.4 : 0;
    t.add(at + i, (Math.sin(2 * Math.PI * ph) * env + click) * 0.95 * gain);
  }
}

function snare(t, at, r, gain = 1) {
  const len = Math.floor(0.28 * RATE);
  let ph = 0, hp = 0, prev = 0;
  for (let i = 0; i < len; i++) {
    const s = i / RATE;
    ph += 190 / RATE;
    const noise = r() * 2 - 1;
    hp = 0.85 * (hp + noise - prev);
    prev = noise;
    const v = Math.sin(2 * Math.PI * ph) * Math.exp(-s * 30) * 0.5 + hp * Math.exp(-s * 14) * 0.55;
    t.add(at + i, v * gain, (r() - 0.5) * 0.2);
  }
}

function hat(t, at, r, open = false, gain = 1, pan = 0.25) {
  const len = Math.floor((open ? 0.22 : 0.05) * RATE);
  let hp = 0, prev = 0;
  for (let i = 0; i < len; i++) {
    const s = i / RATE;
    const noise = r() * 2 - 1;
    hp = 0.6 * (hp + noise - prev);
    prev = noise;
    t.add(at + i, hp * Math.exp(-s * (open ? 16 : 70)) * 0.32 * gain, pan);
  }
}

function bass(t, at, note, dur, opts = {}) {
  const len = Math.floor(dur * RATE);
  const f = midiHz(note);
  const lp = svf();
  let ph = 0, ph2 = 0;
  for (let i = 0; i < len + 400; i++) {
    const s = i / RATE;
    ph += f / RATE;
    ph2 += (f * 1.004) / RATE;
    const raw = opts.square ? square(ph, 0.35) * 0.7 + saw(ph2) * 0.3 : saw(ph) * 0.6 + saw(ph2) * 0.4;
    const cut = (opts.cutoff ?? 500) + (opts.env ?? 1800) * Math.exp(-s * (opts.decay ?? 12));
    const rel = i < len ? 1 : 1 - (i - len) / 400;
    const v = lp(raw, cut, 1.4) * rel * Math.min(1, i / 40);
    t.add(at + i, v * (opts.gain ?? 0.42));
  }
}

function pad(t, at, notes, dur, opts = {}) {
  const len = Math.floor(dur * RATE);
  const attack = (opts.attack ?? 0.35) * RATE;
  const release = Math.floor((opts.release ?? 0.4) * RATE);
  notes.forEach((n, k) => {
    const voices = [-0.09, 0, 0.08].map((d) => ({ f: midiHz(n + d), ph: (k * 0.31 + d) % 1 }));
    const lp = svf(), lp2 = svf();
    const pan = ((k % 3) - 1) * 0.45;
    for (let i = 0; i < len + release; i++) {
      let v = 0;
      for (const vo of voices) {
        vo.ph += vo.f / RATE;
        v += saw(vo.ph);
      }
      const env = Math.min(1, i / attack) * (i < len ? 1 : 1 - (i - len) / release);
      const cut = (opts.cutoff ?? 1400) * (1 + 0.25 * Math.sin((2 * Math.PI * (at + i)) / RATE / 4));
      v = lp2(lp(v, cut, 0.8), cut * 1.4, 0.7);
      t.add(at + i, v * env * (opts.gain ?? 0.06), pan);
    }
  });
}

function pluck(t, at, note, dur, opts = {}) {
  const len = Math.floor(Math.min(dur * 2.5, 0.8) * RATE);
  const f = midiHz(note);
  const lp = svf();
  let ph = 0, ph2 = 0.5;
  for (let i = 0; i < len; i++) {
    const s = i / RATE;
    ph += f / RATE;
    ph2 += (f * 1.007) / RATE;
    const raw = (opts.square ? square(ph, 0.25) : saw(ph)) * 0.6 + saw(ph2) * 0.4;
    const v = lp(raw, 600 + 5200 * Math.exp(-s * (opts.decay ?? 10)), 1.2) * Math.exp(-s * (opts.decay ?? 10) * 0.55);
    t.add(at + i, v * (opts.gain ?? 0.16) * Math.min(1, i / 30), opts.pan ?? 0);
  }
}

function lead(t, at, note, dur, opts = {}) {
  const len = Math.floor(dur * RATE);
  const rel = Math.floor(0.12 * RATE);
  const f = midiHz(note);
  const lp = svf();
  let ph = 0, ph2 = 0.25;
  for (let i = 0; i < len + rel; i++) {
    const s = i / RATE;
    const vib = 1 + (s > 0.18 ? 0.006 * Math.sin(2 * Math.PI * 5.5 * s) : 0);
    ph += (f * vib) / RATE;
    ph2 += (f * vib * 1.005) / RATE;
    const raw = opts.square ? square(ph, 0.5) * 0.5 + square(ph2, 0.45) * 0.5 : saw(ph) * 0.5 + saw(ph2) * 0.5;
    const env = Math.min(1, i / 300) * (i < len ? 1 - 0.25 * Math.min(1, s / 0.4) : 0.75 * (1 - (i - len) / rel));
    const v = lp(raw, opts.cutoff ?? 3200, 1.1) * env;
    t.add(at + i, v * (opts.gain ?? 0.13), opts.pan ?? 0);
  }
}

/** A stereo ping-pong delay over a track (in place on a copy that's mixed back). */
function delay(src, seconds, feedback, mix) {
  const d = Math.floor(seconds * RATE);
  const l = Float32Array.from(src.l), r = Float32Array.from(src.r);
  for (let i = d; i < src.n; i++) {
    l[i] += r[i - d] * feedback;
    r[i] += l[i - d] * feedback;
  }
  for (let i = 0; i < src.n; i++) {
    src.l[i] += (l[i] - src.l[i]) * mix;
    src.r[i] += (r[i] - src.r[i]) * mix;
  }
}

/** A small Schroeder reverb, mixed into the track. */
function reverb(src, mix) {
  const combs = [1557, 1617, 1491, 1422].map((n) => ({ buf: new Float32Array(n), i: 0 }));
  const aps = [225, 556].map((n) => ({ buf: new Float32Array(n), i: 0 }));
  for (let i = 0; i < src.n; i++) {
    const x = (src.l[i] + src.r[i]) * 0.5;
    let y = 0;
    for (const c of combs) {
      const out = c.buf[c.i];
      c.buf[c.i] = x + out * 0.8;
      c.i = (c.i + 1) % c.buf.length;
      y += out;
    }
    y *= 0.25;
    for (const a of aps) {
      const out = a.buf[a.i];
      a.buf[a.i] = y + out * 0.5;
      a.i = (a.i + 1) % a.buf.length;
      y = out - y * 0.5;
    }
    src.l[i] += y * mix;
    src.r[i] -= y * mix * 0.6;
  }
}

// ---- songs

/**
 * A song: `chords` are scale degrees (0-based) per bar of a 4-bar loop, `sections` lists [name, bars] in order, where
 * a name says which parts play.
 */
const SONGS = [
  {
    file: 'Neon Ignition',
    seed: 11,
    bpm: 108,
    root: 45, // A2
    scale: MINOR,
    chords: [0, 5, 2, 6],
    drums: 'four',
    bassStyle: 'eighths',
    leadSquare: false,
    arpRate: 4,
    sections: [['intro', 4], ['build', 4], ['full', 8], ['lead', 8], ['break', 4], ['lead', 8], ['outro', 4]],
  },
  {
    file: 'Chrome Bay',
    seed: 23,
    bpm: 94,
    root: 40, // E2
    scale: DORIAN,
    chords: [0, 3, 5, 4],
    drums: 'half',
    bassStyle: 'funk',
    leadSquare: true,
    arpRate: 2,
    sevenths: true,
    sections: [['intro', 4], ['full', 8], ['lead', 8], ['break', 4], ['full', 4], ['lead', 8], ['outro', 4]],
  },
  {
    file: 'Redline Fever',
    seed: 37,
    bpm: 138,
    root: 38, // D2
    scale: MINOR,
    chords: [0, 5, 3, 4],
    drums: 'four',
    bassStyle: 'offbeat',
    leadSquare: false,
    arpRate: 4,
    sections: [['build', 4], ['full', 8], ['lead', 8], ['break', 4], ['lead', 8], ['full', 8], ['outro', 4]],
  },
  {
    file: 'Overdrive Avenue',
    seed: 51,
    bpm: 126,
    root: 42, // F#2
    scale: MINOR,
    chords: [0, 6, 5, 6],
    drums: 'four',
    bassStyle: 'eighths',
    leadSquare: true,
    arpRate: 3,
    sections: [['intro', 4], ['full', 8], ['lead', 8], ['break', 4], ['full', 4], ['lead', 8], ['outro', 4]],
  },
  {
    file: 'Midnight Apex',
    seed: 73,
    bpm: 150,
    root: 36, // C2
    scale: MINOR,
    chords: [0, 3, 6, 4],
    drums: 'break',
    bassStyle: 'roll',
    leadSquare: false,
    arpRate: 4,
    sections: [['build', 4], ['full', 8], ['lead', 8], ['break', 4], ['lead', 8], ['full', 8], ['outro', 4]],
  },
];

function degreeNote(song, degree, octave = 0) {
  const s = song.scale;
  const d = ((degree % 7) + 7) % 7;
  return song.root + s[d] + 12 * (octave + Math.floor(degree / 7));
}

function chordNotes(song, degree) {
  const tones = [0, 2, 4].concat(song.sevenths ? [6] : []);
  return tones.map((k) => degreeNote(song, degree + k, 2));
}

/** A two-bar motif in sixteenth steps: [step, length, chord-tone index or scale offset], made once per song. */
function motif(r) {
  const notes = [];
  let step = 0;
  const lens = [2, 2, 4, 1, 3, 2, 6, 4];
  while (step < 30) {
    const len = lens[Math.floor(r() * lens.length)];
    if (r() < 0.82) notes.push([step, Math.min(len, 32 - step), Math.floor(r() * 5) - 1]);
    step += len;
  }
  return notes;
}

function render(song) {
  const r = rng(song.seed);
  const beat = 60 / song.bpm;
  const sixteenth = beat / 4;
  const bars = song.sections.reduce((n, [, b]) => n + b, 0);
  const seconds = bars * 4 * beat;
  const drums = new Track(seconds), music = new Track(seconds), leads = new Track(seconds), pads = new Track(seconds);
  const at = (sec) => Math.floor(sec * RATE);
  const motifA = motif(r), motifB = motif(r);

  let bar = 0;
  for (const [section, count] of song.sections) {
    for (let b = 0; b < count; b++, bar++) {
      const t0 = bar * 4 * beat;
      const degree = song.chords[bar % song.chords.length];
      const chord = chordNotes(song, degree);
      const last = b === count - 1;
      const has = {
        kick: section !== 'intro' && section !== 'break',
        snare: section === 'full' || section === 'lead' || (section === 'build' && b >= count / 2),
        hats: section !== 'outro' || b < count - 1,
        bass: section !== 'intro' && section !== 'break' && section !== 'build',
        arp: section !== 'outro',
        lead: section === 'lead',
        pad: true,
      };

      // Drums
      for (let s = 0; s < 16; s++) {
        const ts = at(t0 + s * sixteenth + (s % 2 ? sixteenth * 0.04 : 0));
        if (has.kick) {
          const k =
            song.drums === 'four' ? s % 4 === 0 : song.drums === 'half' ? s === 0 || s === 10 : [0, 6, 10].includes(s);
          if (k) kick(drums, ts);
        }
        if (has.snare) {
          const sn = song.drums === 'half' ? s === 8 : song.drums === 'break' ? s === 4 || s === 12 || (s === 15 && bar % 2) : s === 4 || s === 12;
          if (sn) snare(drums, ts, r);
          if (last && s >= 12 && section !== 'outro') snare(drums, ts, r, 0.5 + (s - 12) * 0.12);
        }
        if (section === 'build' && !has.snare && b === count - 1 && s % 2 === 0) snare(drums, ts, r, 0.25 + s * 0.04);
        if (has.hats) {
          if (song.drums === 'half') {
            if (s % 2 === 0) hat(drums, ts, r, false, s % 4 === 2 ? 1 : 0.55);
          } else if (s % 4 === 2) hat(drums, ts, r, true, 0.7);
          else if (s % 2 === 0 || song.drums === 'break') hat(drums, ts, r, false, s % 2 ? 0.45 : 0.75, -0.25);
        }
      }

      // Bass
      if (has.bass) {
        const root = degreeNote(song, degree, 0) + (degree > 4 ? -12 : 0) + 12;
        const play = (s, len, n, o = {}) => bass(music, at(t0 + s * sixteenth), n, len * sixteenth * 0.92, o);
        if (song.bassStyle === 'eighths') for (let s = 0; s < 16; s += 2) play(s, 2, root + (s === 14 ? 12 : 0));
        else if (song.bassStyle === 'offbeat') for (let s = 0; s < 16; s += 4) {
          play(s + 2, 2, root);
          play(s + 3, 1, root + 12, { gain: 0.3 });
        }
        else if (song.bassStyle === 'roll') for (let s = 0; s < 16; s++) play(s, 1, root + (s % 8 === 7 ? 7 : 0), { gain: 0.36, decay: 18 });
        else {
          const pattern = [[0, 3, 0], [3, 1, 12], [6, 2, 0], [8, 2, 7], [11, 1, 10], [12, 3, 0], [15, 1, 12]];
          for (const [s, len, off] of pattern) play(s, len, root + off, { square: true, cutoff: 380, env: 1400 });
        }
      }

      // Pad
      pad(pads, at(t0), chord, 4 * beat * 0.98, { gain: section === 'intro' || section === 'break' ? 0.075 : 0.05, cutoff: section === 'break' ? 900 : 1500 });

      // Arpeggio
      if (has.arp) {
        const order = [0, 1, 2, 1, 0, 2, 1, 2];
        const stepEvery = 16 / (song.arpRate * 4);
        let k = 0;
        for (let s = 0; s < 16; s += stepEvery, k++) {
          const n = chord[order[k % order.length] % chord.length] + 12 * (k % 8 >= 6 ? 1 : 0);
          pluck(music, at(t0 + s * sixteenth), n, stepEvery * sixteenth, {
            gain: section === 'intro' ? 0.1 : 0.13,
            pan: k % 2 ? 0.35 : -0.35,
            square: song.leadSquare,
          });
        }
      }

      // Lead: the motif over two bars, the second half of each 4-bar phrase varied.
      if (has.lead) {
        const m = bar % 4 < 2 ? motifA : motifB;
        const half = bar % 2;
        for (const [s, len, idx] of m) {
          if (Math.floor(s / 16) !== half) continue;
          const tones = chordNotes(song, degree);
          const n = idx < 0 ? degreeNote(song, degree - 1, 3) : tones[idx % tones.length] + 12;
          lead(leads, at(t0 + (s % 16) * sixteenth), n, len * sixteenth * 0.95, { square: song.leadSquare, pan: 0.1 });
        }
      }
    }
  }

  delay(leads, beat * 0.75, 0.35, 0.35);
  delay(music, beat * 0.5, 0.25, 0.18);
  reverb(pads, 0.6);
  reverb(leads, 0.25);

  const out = new Track(seconds);
  for (const [src, g] of [[drums, 0.9], [music, 1], [leads, 0.9], [pads, 1]]) {
    for (let i = 0; i < out.n; i++) {
      out.l[i] += src.l[i] * g;
      out.r[i] += src.r[i] * g;
    }
  }
  // Soft clip, normalize to -1 dBFS, short fades so the loop point doesn't click.
  let peak = 0;
  for (let i = 0; i < out.n; i++) {
    out.l[i] = Math.tanh(out.l[i] * 1.1);
    out.r[i] = Math.tanh(out.r[i] * 1.1);
    peak = Math.max(peak, Math.abs(out.l[i]), Math.abs(out.r[i]));
  }
  const g = 0.89 / peak;
  const fade = Math.floor(0.01 * RATE);
  for (let i = 0; i < out.n; i++) {
    const f = Math.min(1, i / fade, (out.n - 1 - i) / fade);
    out.l[i] *= g * f;
    out.r[i] *= g * f;
  }
  return out;
}

function wav(track) {
  const data = Buffer.alloc(track.n * 4);
  for (let i = 0; i < track.n; i++) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, track.l[i])) * 32767), i * 4);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, track.r[i])) * 32767), i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 4, 28);
  h.writeUInt16LE(4, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

mkdirSync(outDir, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'redline-music-'));
try {
  for (const song of SONGS) {
    const track = render(song);
    const w = join(tmp, `${song.file}.wav`);
    writeFileSync(w, wav(track));
    const out = join(outDir, `${song.file}.mp3`);
    execFileSync('lame', ['--quiet', '-b', '128', '--tt', song.file, '--ta', 'Redline Rivals OST', w, out]);
    console.log(`${song.file}: ${(track.n / RATE).toFixed(1)} s -> ${out}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
