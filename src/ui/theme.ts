import { HUMAN, OTHER, SWARM, type Owner } from "../sim/rules";

export const COLORS = {
  bg: "#070b12",
  human: "#3d9be0",
  swarm: "#e8553a",
  /** The other player. */
  other: "#35c79a",
  /** Yellower than the other player's, so that it does not look like theirs. */
  victory: "#62cf3e",
  neutral: "#8d9bb0",
  ink: "#dfe7f2",
  dim: "#8d9bb0",
  /** From the edge of a nebula to its middle. */
  nebula: ["#5b3fa6", "#6d52b5", "#8169c4", "#9983d2", "#b3a2e0", "#cfc4ee"],
};
/** Loaded from Google Fonts in index.html. The rest are for when that fails. */
export const FONT = '"Cascadia Mono", ui-monospace, Consolas, Menlo, monospace';

export const factionColor = (o: Owner): string =>
  o === HUMAN ? COLORS.human : o === SWARM ? COLORS.swarm : o === OTHER ? COLORS.other : COLORS.neutral;

export const FIRST_YEAR = 2400;

/** Matches the canvas buffer to its CSS size; returns a context in CSS pixels. */
export function fit(canvas: HTMLCanvasElement) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}
