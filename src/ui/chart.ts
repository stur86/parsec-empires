import { DT, type Ships } from "../sim/rules";
import { COLORS, FIRST_YEAR, fit, FONT } from "./theme";

export interface ChartData {
  now: number;
  /** Last tick seen. */
  knownTick: number;
  /** Value at a tick, seen or estimated. */
  at(tick: number): Ships;
  capacity?: number;
  /** When an order sent now would arrive. */
  orderTick?: number;
}

export const PAST_YEARS = 45;
export const FUTURE_YEARS = 30;
const PAD = { left: 30, right: 8, top: 12, bottom: 16 };

/**
 * Grid spacing and top of the vertical axis. The top moves in steps, so that
 * small changes in the data leave the scale alone.
 */
export function chartScale(values: Ships[], capacity = 0): { unit: number; top: number } {
  let peak = Math.max(10, capacity);
  for (const v of values) peak = Math.max(peak, v.human, v.swarm, v.other);
  peak *= 1.06;
  const unit = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000].find((u) => peak / u <= 3.2) ?? 1e4;
  return { unit, top: Math.ceil(peak / (unit / 2)) * (unit / 2) };
}

/** Time series with a bright known part and a faint projected one. */
export class Chart {
  /** The sides in this game, and what to call them. */
  sides: Partial<Record<keyof Ships, string>> = {};
  private hoverX: number | null = null;
  private data: ChartData | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly tip: (text: string | null, x: number, y: number) => void,
  ) {
    canvas.addEventListener("pointermove", (e) => {
      this.hoverX = e.offsetX;
      this.draw();
      this.showTip(e.clientX, e.clientY);
    });
    canvas.addEventListener("pointerleave", () => {
      this.hoverX = null;
      this.draw();
      tip(null, 0, 0);
    });
  }

  update(data: ChartData): void {
    this.data = data;
    this.draw();
  }

  private range(d: ChartData) {
    const from = Math.max(0, d.now - Math.round(PAST_YEARS / DT));
    // Far systems need more room, to show when an order arrives.
    const ahead = Math.max(Math.round(FUTURE_YEARS / DT), (d.orderTick ?? 0) - d.now + Math.round(2 / DT));
    return { from, to: from + Math.round(PAST_YEARS / DT) + ahead, last: d.now + ahead };
  }

  private hoverTick(d: ChartData): number | null {
    if (this.hoverX === null) return null;
    const { from, to, last } = this.range(d);
    const u = (this.hoverX - PAD.left) / (this.canvas.clientWidth - PAD.left - PAD.right);
    return Math.min(last, Math.max(from, Math.round(from + u * (to - from))));
  }

  private showTip(x: number, y: number): void {
    const d = this.data;
    const t = d && this.hoverTick(d);
    if (!d || t === null) return;
    const v = d.at(t);
    const label = t <= d.knownTick ? "seen" : "estimate";
    this.tip(
      `Year ${(FIRST_YEAR + t * DT).toFixed(1)}, ${label}\n` +
        Object.entries(this.sides).map(([k, name]) => `${name} ${Math.round(v[k as keyof Ships])}`).join("   "), x, y);
  }

  private draw(): void {
    const d = this.data;
    if (!d || !this.canvas.clientWidth) return;
    const { ctx, w, h } = fit(this.canvas);
    const { from, to, last } = this.range(d);
    // Every tick, even if several share a pixel: skipping some would catch a
    // narrow peak in one frame and miss it in the next.
    const ticks = Array.from({ length: last - from + 1 }, (_, k) => from + k);
    const values = ticks.map((t) => d.at(t));
    const { unit, top } = chartScale(values, d.capacity);
    const X = (t: number) => PAD.left + ((t - from) / (to - from)) * (w - PAD.left - PAD.right);
    const Y = (v: number) => h - PAD.bottom - (v / top) * (h - PAD.bottom - PAD.top);

    ctx.font = `10px ${FONT}`;
    ctx.lineWidth = 1;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let v = 0; v <= top; v += unit) {
      ctx.strokeStyle = "#1a2434";
      line(ctx, PAD.left, Y(v), w - PAD.right, Y(v));
      ctx.fillStyle = COLORS.dim;
      ctx.fillText(String(v), PAD.left - 5, Y(v));
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    for (let y = Math.ceil((from * DT) / 25) * 25; y <= to * DT; y += 25) {
      const x = X(y / DT);
      if (x > PAD.left + 8 && x < w - 16) ctx.fillText(String(FIRST_YEAR + y), x, h - 3);
    }
    if (d.capacity) {
      ctx.strokeStyle = COLORS.dim;
      ctx.setLineDash([2, 4]);
      line(ctx, PAD.left, Y(d.capacity), w - PAD.right, Y(d.capacity));
      ctx.setLineDash([]);
    }

    // Shade the time not seen yet.
    ctx.fillStyle = "rgba(223, 231, 242, 0.06)";
    ctx.fillRect(X(d.knownTick), PAD.top, X(d.now) - X(d.knownTick), h - PAD.top - PAD.bottom);
    ctx.strokeStyle = "rgba(223, 231, 242, 0.55)";
    line(ctx, X(d.now), PAD.top, X(d.now), h - PAD.bottom);
    ctx.fillStyle = COLORS.ink;
    ctx.fillText("today", X(d.now), 9);
    if (d.orderTick !== undefined) {
      const x = X(d.orderTick);
      ctx.strokeStyle = "rgba(223, 231, 242, 0.28)";
      line(ctx, x, PAD.top, x, h - PAD.bottom);
      ctx.fillStyle = COLORS.dim;
      // Clear of "today", and within the chart.
      const half = ctx.measureText("order").width / 2;
      ctx.fillText("order", Math.min(w - half - 1, Math.max(x, X(d.now) + 20 + half)), 9);
    }

    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    const edge = d.at(d.knownTick);
    for (const key of ["swarm", "other", "human"] as const) {
      if (!values.some((v) => v[key] > 0)) continue;
      ctx.strokeStyle = COLORS[key];
      for (const known of [false, true]) {
        ctx.globalAlpha = known ? 1 : 0.4;
        ctx.beginPath();
        if (!known) ctx.moveTo(X(d.knownTick), Y(edge[key]));
        ticks.forEach((t, k) => {
          if (known ? t <= d.knownTick : t > d.knownTick) ctx.lineTo(X(t), Y(values[k][key]));
        });
        if (known) ctx.lineTo(X(d.knownTick), Y(edge[key]));
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      if (edge[key] > 0) {
        ctx.fillStyle = COLORS[key];
        ctx.beginPath();
        ctx.arc(X(d.knownTick), Y(edge[key]), 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const hover = this.hoverTick(d);
    if (hover !== null) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = COLORS.dim;
      line(ctx, X(hover), PAD.top, X(hover), h - PAD.bottom);
    }
  }
}

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}
