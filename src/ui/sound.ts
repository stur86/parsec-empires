/** Two synthesised sounds, a blip for the player's commands and a bleep for bad news, and the music. */
const STORE = "parsec-empires.muted";
/** Seconds between bleeps, so that a busy front does not become a siren. */
const ALERT_GAP = 1.5;

interface Track {
  file: string;
  /** Set so that the tracks are equally loud. */
  volume: number;
  /** Repeated part in seconds. Without it, the whole file repeats. */
  loop?: [start: number, end: number];
  /** Exists once the track has been asked for. */
  gain?: GainNode;
}

/**
 * The game's file has half a second of the loop's other end on both sides. The repeated part starts
 * inside it, so the silence that MP3 encoders add at the ends is never heard. It is 48 bars of
 * 4 beats at 112 BPM. The menu's piece ends in silence and needs none of this.
 */
const TRACKS: Record<"game" | "menu", Track> = {
  game: { file: "music.mp3", volume: 0.7, loop: [0.25, 0.25 + (48 * 4 * 60) / 112] },
  menu: { file: "menu.mp3", volume: 0.9 },
};
export type Music = keyof typeof TRACKS;

let ctx: AudioContext | null = null;
let muted = false;
let lastAlert = -Infinity;
let music: Music | null = null;
/** Whether the browser lets sound start. Most wait for the first click or key press. */
let awake = false;
try {
  muted = localStorage.getItem(STORE) === "1";
} catch { /* storage may be blocked: sound is then on at every visit */ }

export const isMuted = () => muted;

export function setMuted(m: boolean): void {
  muted = m;
  try {
    localStorage.setItem(STORE, m ? "1" : "0");
  } catch { /* as above */ }
  fadeMusic();
}

/** Creates the context on first use, which must follow a click or key press for browsers to let sound start. */
function audio(): AudioContext {
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

/** Fades over to other music, or to none. Each piece keeps its place while silent. */
export function setMusic(next: Music | null): void {
  if (music === next) return;
  music = next;
  fadeMusic();
}

function fadeMusic(): void {
  if (!awake) {
    if (music && !muted) askForSound();
    return;
  }
  for (const [name, track] of Object.entries(TRACKS)) {
    const audible = name === music && !muted;
    if (audible) {
      const ac = audio();
      if (!track.gain) void startTrack(track, ac);
    }
    if (!track.gain) continue;
    const { gain, context } = track.gain;
    gain.cancelScheduledValues(context.currentTime);
    gain.setTargetAtTime(audible ? track.volume : 0, context.currentTime, audible ? 0.4 : 0.15);
  }
}

async function startTrack(track: Track, ac: AudioContext): Promise<void> {
  const out = (track.gain = ac.createGain());
  out.gain.value = 0;
  out.connect(ac.destination);
  try {
    const response = await fetch(track.file);
    if (!response.ok) throw new Error(`${track.file}: ${response.status}`);
    const source = ac.createBufferSource();
    source.buffer = await ac.decodeAudioData(await response.arrayBuffer());
    source.loop = true;
    [source.loopStart, source.loopEnd] = track.loop ?? [0, 0];
    source.connect(out);
    source.start(0, source.loopStart);
    // Fade in from here: the fade that was asked for ran while the file loaded.
    out.gain.cancelScheduledValues(ac.currentTime);
    out.gain.setValueAtTime(0, ac.currentTime);
    fadeMusic();
  } catch (e) {
    // The game goes on without music; the next fade in tries again.
    console.warn("No music", e);
    out.disconnect();
    track.gain = undefined;
  }
}

/** Some browsers let sound start by itself, for example on sites where it is played often. */
function askForSound(): void {
  if (ctx) return;
  const ac = (ctx = new AudioContext());
  ac.addEventListener("statechange", () => {
    if (ac.state === "running") wakeSound();
  });
}

/** To call at a click or key press. */
export function wakeSound(): void {
  if (awake && ctx?.state === "running") return;
  awake = true;
  fadeMusic();
}

// On the window, so that it runs after the buttons: a click on Play does not start the menu's music.
for (const type of ["click", "keydown"]) addEventListener(type, wakeSound);

function tone(ac: AudioContext, type: OscillatorType, hz: number, start: number, length: number, volume: number): void {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.value = hz;
  // Short ramps at both ends: a bare cut would click.
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(volume, start + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(ac.destination);
  osc.start(start);
  osc.stop(start + length);
}

/** Always follows a click or key press. */
export function blip(): void {
  if (muted) return;
  const ac = audio();
  tone(ac, "square", 1500, ac.currentTime, 0.045, 0.05);
}

export function bleep(): void {
  if (muted || !ctx || ctx.state !== "running" || ctx.currentTime - lastAlert < ALERT_GAP) return;
  lastAlert = ctx.currentTime;
  tone(ctx, "triangle", 440, ctx.currentTime, 0.13, 0.16);
  tone(ctx, "triangle", 311, ctx.currentTime + 0.12, 0.2, 0.16);
}
