/** Two synthesised sounds: a blip for the player's commands, a bleep for bad news. */
const STORE = "parsec-empires.muted";
/** Seconds between bleeps, so that a busy front does not become a siren. */
const ALERT_GAP = 1.5;

let ctx: AudioContext | null = null;
let muted = false;
let lastAlert = -Infinity;
try {
  muted = localStorage.getItem(STORE) === "1";
} catch { /* storage may be blocked: sound is then on at every visit */ }

export const isMuted = () => muted;

export function setMuted(m: boolean): void {
  muted = m;
  try {
    localStorage.setItem(STORE, m ? "1" : "0");
  } catch { /* as above */ }
}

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

/** Always follows a click or key press, which is when browsers let sound start. */
export function blip(): void {
  if (muted) return;
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
  tone(ctx, "square", 1500, ctx.currentTime, 0.045, 0.05);
}

export function bleep(): void {
  if (muted || !ctx || ctx.state !== "running" || ctx.currentTime - lastAlert < ALERT_GAP) return;
  lastAlert = ctx.currentTime;
  tone(ctx, "triangle", 440, ctx.currentTime, 0.13, 0.16);
  tone(ctx, "triangle", 311, ctx.currentTime + 0.12, 0.2, 0.16);
}
