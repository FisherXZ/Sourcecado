/**
 * The owl's three sounds. Web Audio makes each one, so there are no audio
 * files. The design board at brand/mascot/avo-owl-states.html plays the same
 * sounds. Change the two files together.
 */

export type MascotSound = "approval" | "error" | "click";

/** Where a sound goes: the live speakers, or an offline render in a check. */
export type MascotSoundOutput = {
  readonly context: BaseAudioContext;
  readonly node: AudioNode;
};

export const MASCOT_SOUND_KEY = "sourcecado.mascot.sound.v1";

// The sounds are on until the operator turns them off in Settings. Only a
// stored "0" means off.
export function readMascotSound(): boolean {
  try {
    return window.localStorage.getItem(MASCOT_SOUND_KEY) !== "0";
  } catch {
    return true;
  }
}

export function writeMascotSound(on: boolean) {
  try {
    window.localStorage.setItem(MASCOT_SOUND_KEY, on ? "1" : "0");
  } catch {
    // A full or unavailable store must never block the switch itself.
  }
}

type ToneOptions = {
  /** Slide the pitch to this frequency. */
  readonly to?: number;
  readonly slide?: number;
  readonly attack?: number;
  readonly lowpass?: number;
};

function strike(gain: AudioParam, at: number, peak: number, attack: number, decay: number) {
  gain.setValueAtTime(0.0001, at);
  gain.exponentialRampToValueAtTime(peak, at + attack);
  gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
}

function tone(
  { context, node }: MascotSoundOutput,
  type: OscillatorType,
  frequency: number,
  at: number,
  peak: number,
  decay: number,
  options: ToneOptions = {},
) {
  const attack = options.attack ?? 0.003;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, at);
  if (options.to) {
    oscillator.frequency.exponentialRampToValueAtTime(options.to, at + (options.slide ?? decay));
  }
  strike(gain.gain, at, peak, attack, decay);
  let last: AudioNode = oscillator;
  if (options.lowpass) {
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = options.lowpass;
    oscillator.connect(filter);
    last = filter;
  }
  last.connect(gain);
  gain.connect(node);
  oscillator.start(at);
  oscillator.stop(at + attack + decay + 0.06);
}

function noise(
  { context, node }: MascotSoundOutput,
  at: number,
  peak: number,
  decay: number,
  band: number,
  q: number,
) {
  const length = Math.ceil(context.sampleRate * (decay + 0.03));
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  source.buffer = buffer;
  filter.type = "bandpass";
  filter.frequency.value = band;
  filter.Q.value = q;
  strike(gain.gain, at, peak, 0.001, decay);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(node);
  source.start(at);
}

/** A knock on wood: a short thump that drops in pitch, and a band of noise. */
function knock(out: MascotSoundOutput, frequency: number, at: number) {
  tone(out, "sine", frequency, at, 0.6, 0.07, { to: frequency * 0.6, slide: 0.06 });
  noise(out, at, 0.5, 0.035, frequency * 3, 3);
}

/** A wood bar and a soft mallet: the note, its 4th harmonic, and a short tap. */
function marimba(out: MascotSoundOutput, frequency: number, at: number, decay: number) {
  tone(out, "sine", frequency, at, 0.5, decay);
  tone(out, "sine", frequency * 4, at, 0.1, decay * 0.22);
  noise(out, at, 0.12, 0.012, 1800, 1.2);
}

/** C5 D5 E5 G5 A5 C6. Each click on the owl plays the next note. */
const CLICK_SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];
let clickStep = 0;

/** Puts one sound on the output, to start at time `at` of its context. */
export function scheduleMascotSound(out: MascotSoundOutput, sound: MascotSound, at: number) {
  if (sound === "approval") {
    // Knock, knock.
    knock(out, 420, at);
    knock(out, 470, at + 0.16);
  } else if (sound === "error") {
    // One soft slide down.
    tone(out, "triangle", 311, at, 0.4, 0.3, { to: 175, slide: 0.26, lowpass: 1200, attack: 0.01 });
  } else {
    marimba(out, CLICK_SCALE[clickStep % CLICK_SCALE.length], at, 0.3);
    clickStep += 1;
  }
}

let speakers: (MascotSoundOutput & { readonly context: AudioContext }) | null = null;

/** A sound that cannot start in this time is dropped. */
const LATE_MS = 400;

/**
 * Plays one sound, if the sounds are on. It does nothing where there is no
 * Web Audio. A browser keeps the audio closed until the first click or key
 * press. A sound asked for before that is dropped: it must not wait and then
 * play late, together with every other sound that waited.
 */
export function playMascotSound(sound: MascotSound) {
  if (!readMascotSound() || typeof window.AudioContext !== "function") return;
  if (!speakers) {
    const context = new window.AudioContext();
    const node = context.createGain();
    const limit = context.createDynamicsCompressor();
    node.gain.value = 0.6;
    node.connect(limit);
    limit.connect(context.destination);
    speakers = { context, node };
  }
  const out = speakers;
  const start = () => scheduleMascotSound(out, sound, out.context.currentTime + 0.03);
  if (out.context.state === "running") {
    start();
    return;
  }
  // After a click or a key press the audio opens at once. Before one, this
  // promise settles only when the operator acts, which is too late.
  const asked = Date.now();
  void out.context.resume().then(() => {
    if (Date.now() - asked < LATE_MS) start();
  });
}
