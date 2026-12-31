// All sound is synthesized, with no audio files. The heart keeps time and everything else follows
// it: each beat plays its own thump, rush of blood and bar of music.
/** A minor scale without its uneasy notes, in semitones above A. */
const SCALE = [0, 3, 5, 7, 10];
const BASS = [0, 0, -4, -2];
/** Combos at which the music gains its bass, melody and shaker. */
const BASS_FROM = 2;
const MELODY_FROM = 5;
const SHAKER_FROM = 8;

let audio;
let out;
let mix;
let echo;
let music;
let hiss;
/** Leaves headroom for the busiest fights. */
const VOLUME = 0.55;
let muted = false;
let bar = 0;

const pitch = (semitones) => 110 * 2 ** (semitones / 12);
/** The nth note up the scale. */
const step = (n) => pitch(SCALE[n % SCALE.length] + 12 * Math.floor(n / SCALE.length));

/** Browsers allow sound only after a click or key press, so call this from one. */
export function wakeSound() {
  if (!audio) build();
  audio.resume();
}

export function pauseSound() {
  audio?.suspend();
}

export function toggleMute() {
  muted = !muted;
  if (audio) out.gain.setTargetAtTime(muted ? 0 : VOLUME, audio.currentTime, 0.02);
  return muted;
}

function build() {
  audio = new AudioContext();
  mix = new DynamicsCompressorNode(audio, { threshold: -14, ratio: 8, attack: 0.003, release: 0.18 });
  out = new GainNode(audio, { gain: muted ? 0 : VOLUME });
  mix.connect(out).connect(audio.destination);

  hiss = new AudioBuffer({ length: audio.sampleRate * 2, sampleRate: audio.sampleRate });
  const samples = hiss.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

  // The echo of a small wet space: noise that dies away.
  const tail = new AudioBuffer({ length: audio.sampleRate * 1.4, sampleRate: audio.sampleRate, numberOfChannels: 2 });
  for (const channel of [0, 1]) {
    const data = tail.getChannelData(channel);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 4;
  }
  echo = new GainNode(audio, { gain: 0.35 });
  echo.connect(new ConvolverNode(audio, { buffer: tail })).connect(mix);
  music = new BiquadFilterNode(audio, { type: "lowpass", frequency: 9000 });
  music.connect(mix);
  music.connect(echo);
}

/** A gain that jumps to `volume` and dies away. */
function fading(volume, start, seconds, attack = 0.004) {
  const gain = new GainNode(audio, { gain: 0 });
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(volume, start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
  return gain;
}

function tone({ type = "sine", from, to = from, seconds, volume, delay = 0, bright = 20000, into = mix }) {
  const start = audio.currentTime + delay;
  const source = new OscillatorNode(audio, { type, frequency: from });
  source.frequency.setValueAtTime(from, start);
  source.frequency.exponentialRampToValueAtTime(to, start + seconds);
  source.connect(new BiquadFilterNode(audio, { type: "lowpass", frequency: bright })).connect(fading(volume, start, seconds)).connect(into);
  source.start(start);
  source.stop(start + seconds);
}

/** Noise through a filter that slides from one pitch to another. */
function rush({ type = "bandpass", from, to, q = 1, seconds, volume, delay = 0, attack, into = mix }) {
  const start = audio.currentTime + delay;
  const source = new AudioBufferSourceNode(audio, { buffer: hiss, loop: true });
  const filter = new BiquadFilterNode(audio, { type, frequency: from, Q: q });
  filter.frequency.setValueAtTime(from, start);
  filter.frequency.exponentialRampToValueAtTime(to, start + seconds);
  source.connect(filter).connect(fading(volume, start, seconds, attack)).connect(into);
  source.start(start, Math.random());
  source.stop(start + seconds);
}

export const play = {
  /** `seconds` is how long this beat lasts at the present pulse, and `strength` is at most 1. */
  beat(combo, seconds, strength) {
    // Lub-dub. The higher layer carries it on speakers too small for the low one.
    tone({ from: 74, to: 36, seconds: 0.26, volume: 0.75 * strength });
    tone({ type: "triangle", from: 150, to: 62, seconds: 0.13, volume: 0.34 * strength });
    tone({ from: 88, to: 44, seconds: 0.2, volume: 0.42 * strength, delay: seconds * 0.28 });
    tone({ type: "triangle", from: 172, to: 80, seconds: 0.09, volume: 0.2 * strength, delay: seconds * 0.28 });
    rush({ from: 240, to: 620, q: 0.7, seconds: seconds * 0.95, volume: 0.3 * strength, attack: seconds * 0.25 });

    const root = BASS[Math.floor(bar / 4) % BASS.length];
    if (combo >= BASS_FROM) {
      for (const half of [0.5, 0.75]) tone({ type: "sawtooth", from: pitch(root), seconds: seconds * 0.24, volume: 0.5, delay: seconds * half, bright: 520, into: music });
    }
    if (combo >= MELODY_FROM) {
      for (let i = 0; i < 4; i++) {
        const note = 5 + ((bar * 3 + i * 2) % 8);
        tone({ type: "triangle", from: step(note), seconds: seconds * 0.3, volume: 0.24, delay: (seconds * i) / 4, into: music });
      }
    }
    if (combo >= SHAKER_FROM) {
      for (const half of [0.25, 0.5, 0.75]) rush({ type: "highpass", from: 6000, to: 7500, seconds: 0.05, volume: 0.22, delay: seconds * half, into: music });
    }
    bar++;
  },

  dash(onBeat) {
    // A squirt of serum under the rush.
    rush({ type: "highpass", from: 2400, to: 6500, seconds: 0.13, volume: 0.16, attack: 0.02 });
    rush({ from: 380, to: onBeat ? 2600 : 1300, q: 1.6, seconds: 0.2, volume: onBeat ? 1.6 : 1.3, attack: 0.03 });
    if (!onBeat) return;
    tone({ from: 880, seconds: 0.4, volume: 0.2, into: music });
    tone({ from: 1318.5, seconds: 0.5, volume: 0.14, delay: 0.03, into: music });
  },

  /** A wet burst, with a note that climbs as the combo grows. */
  kill(combo) {
    rush({ type: "lowpass", from: 2600, to: 170, q: 9, seconds: 0.17, volume: 0.9 });
    rush({ from: 500, to: 1500, q: 5, seconds: 0.09, volume: 1.1, delay: 0.05 });
    tone({ from: 260, to: 70, seconds: 0.14, volume: 0.36 });
    tone({ type: "triangle", from: step(5 + Math.min(combo, 10)), seconds: 0.35, volume: 0.32, into: music });
  },

  /** A deep bell and a wash outwards. */
  pulse() {
    tone({ from: 220, to: 55, seconds: 0.7, volume: 0.7 });
    rush({ from: 300, to: 5200, q: 0.8, seconds: 0.6, volume: 1.1, attack: 0.05 });
    [12, 19, 24, 31].forEach((note, i) => tone({ type: "triangle", from: pitch(note + 12), seconds: 0.9, volume: 0.16, delay: i * 0.04, into: music }));
  },

  /** A dash bounces off armour. */
  glance() {
    for (const note of [1720, 2590]) tone({ type: "triangle", from: note, to: note * 0.96, seconds: 0.22, volume: 0.22 });
  },

  bossArrives() {
    [0, 1, 6].forEach((note) => tone({ type: "sawtooth", from: pitch(note - 12), to: pitch(note - 17), seconds: 1.8, volume: 0.3, bright: 420 }));
  },

  bossStruck() {
    tone({ from: 120, to: 40, seconds: 0.3, volume: 0.8 });
    rush({ type: "lowpass", from: 1800, to: 120, q: 8, seconds: 0.3, volume: 1 });
  },

  hurt() {
    // The vial cracks, and once the thud has passed its serum hisses out.
    for (const [pause, note] of [[0, 3100], [0.03, 4300], [0.07, 2500], [0.12, 5200]]) {
      tone({ type: "triangle", from: note, to: note * 0.8, seconds: 0.16, volume: 0.16, delay: pause });
      rush({ type: "highpass", from: 5200, to: 7000, seconds: 0.05, volume: 0.3, delay: pause });
    }
    rush({ from: 900, to: 4200, q: 1.2, seconds: 0.7, volume: 0.5, delay: 0.35, attack: 0.2 });
    tone({ from: 130, to: 32, seconds: 0.5, volume: 0.9 });
    rush({ type: "lowpass", from: 900, to: 90, seconds: 0.4, volume: 0.9 });
    // The music goes under water for a moment.
    const now = audio.currentTime;
    music.frequency.setValueAtTime(260, now);
    music.frequency.exponentialRampToValueAtTime(9000, now + 1.4);
  },

  /** The syringe, over an opening lasting `seconds`; story.blood sets when each part happens. */
  inject(seconds) {
    const at = (share) => share * seconds;
    // Steel slides in and breaks the wall.
    rush({ from: 1800, to: 3600, q: 5, seconds: at(0.13), volume: 0.35, attack: at(0.1) });
    rush({ type: "lowpass", from: 1500, to: 140, q: 7, seconds: 0.25, volume: 1, delay: at(0.12) });
    tone({ from: 150, to: 52, seconds: 0.2, volume: 0.5, delay: at(0.12) });
    // The plunger drives the serum down the needle, and you with it.
    rush({ from: 500, to: 3200, q: 2.5, seconds: at(0.2), volume: 1.1, delay: at(0.32), attack: at(0.16) });
    tone({ from: 110, to: 440, seconds: at(0.16), volume: 0.12, delay: at(0.33), into: music });
    rush({ type: "lowpass", from: 3400, to: 200, q: 6, seconds: 0.45, volume: 1, delay: at(0.48) });
    [0, 7, 12, 19].forEach((note, i) => tone({ type: "triangle", from: pitch(note + 12), seconds: 1.3, volume: 0.13, delay: at(0.5) + i * 0.07, into: music }));
    // And the needle pulls out.
    rush({ from: 1400, to: 420, q: 4, seconds: at(0.16), volume: 0.5, delay: at(0.7), attack: at(0.04) });
  },

  /** The heart fails, and stops with one long quiet note. */
  lose() {
    tone({ type: "sawtooth", from: 110, to: 41, seconds: 3.6, volume: 0.34, bright: 260 });
    tone({ type: "sawtooth", from: 116.5, to: 42.5, seconds: 3.6, volume: 0.3, bright: 240 });
    for (let i = 0; i < 9; i++) rush({ type: "lowpass", from: 900 - i * 60, to: 120, q: 8, seconds: 0.3, volume: 0.4, delay: 0.25 + i * 0.32 + Math.random() * 0.15 });
    tone({ from: 660, seconds: 2.2, volume: 0.13, delay: 3.3, into: music });
  },

  /** The last viruses dissolve into a slow rising chord. */
  win() {
    [0, 7, 12, 16, 19, 24, 28].forEach((note, i) => {
      tone({ type: "triangle", from: pitch(note + 12), seconds: 2.4, volume: 0.17, delay: i * 0.36, bright: 5000, into: music });
    });
    [0, 7].forEach((note) => tone({ type: "sawtooth", from: pitch(note - 12), seconds: 3.8, volume: 0.2, bright: 380, into: music }));
  },
};
