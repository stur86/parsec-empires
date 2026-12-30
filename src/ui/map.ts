import { contested, DT, legs, NEUTRAL, OTHER, SHIPS, SWARM, type Side, type Trip } from "../sim/rules";
import type { StarSystem } from "../sim/map";
import { depth, type Lobe } from "../sim/nebula";
import type { ObservedFleet, Projection, CommandView } from "../sim/view";
import { COLORS, factionColor, fit, FONT } from "./theme";

/** Vertical squash of the sector plane: the slight tilt of the display. */
const TILT = 0.62;
const MIN_ZOOM = 12;
/** Direction from Command along which the rings are labelled. */
const BEARING = -0.3;

interface Place {
  x: number;
  y: number;
}

export interface Aim {
  from: number;
  x: number;
  y: number;
  /** Null while not over a system that ships can be sent to. */
  trip: Trip | null;
}

export interface Scene {
  view: CommandView;
  projection: Projection;
  /** Time including the fraction of a tick not simulated yet, in years. */
  time: number;
  selected: number | null;
  hovered: number | null;
  aim: Aim | null;
  /** The trip that a right-click would order. */
  preview: { from: number; trip: Trip } | null;
}

export class MapRenderer {
  zoom = 40;
  camX = 0;
  camY = 0;
  /** Middle of the sector, and how far the camera may go from it. */
  private middle: Place = { x: 0, y: 0 };
  private reach: Place = { x: 0, y: 0 };
  private w = 0;
  private h = 0;
  /** Dots of the nebulas, for one lattice spacing. */
  private dots: { lobes: readonly Lobe[]; spacing: number; at: Dot[] } | null = null;
  private tick = -1;
  /** Ticks between the last two pictures of the fleets. More than one for a guest, who gets fewer updates. */
  private span = 1;
  private now = new Map<number, ObservedFleet>();
  private before = new Map<number, ObservedFleet>();

  constructor(private readonly canvas: HTMLCanvasElement) {}

  /** Shows the whole sector, or as much as fits with Command clear of the side panels. */
  reset(systems: readonly StarSystem[], home: number): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const span = (v: number[]) => {
      const [low, high] = [Math.min(...v), Math.max(...v)];
      return [(low + high) / 2, (high - low) / 2 + 1];
    };
    const [x, rx] = span(systems.map((s) => s.x));
    const [y, ry] = span(systems.map((s) => s.y));
    this.middle = { x, y };
    this.reach = { x: rx + 1, y: ry + 1 };
    this.zoom = Math.max(MIN_ZOOM, Math.min(w / (2 * rx + 7), h / ((2 * ry + 3) * TILT)));
    // Offset from the report panel.
    this.camX = x + (w > 1000 ? 1.4 : 0);
    this.camY = y + 0.4;
    const [left, right] = [350, w - 420];
    if (left < right) {
      const [hx] = this.toScreen(systems[home].x, 0);
      this.camX += (hx - Math.max(left, Math.min(right, hx))) / this.zoom;
    }
    this.tick = -1;
    this.now.clear();
    this.before.clear();
  }

  toScreen(x: number, y: number): [number, number] {
    return [
      this.canvas.clientWidth / 2 + (x - this.camX) * this.zoom,
      this.canvas.clientHeight / 2 + (y - this.camY) * this.zoom * TILT,
    ];
  }

  pan(dx: number, dy: number): void {
    const limit = (v: number, k: "x" | "y") =>
      Math.max(this.middle[k] - this.reach[k], Math.min(this.middle[k] + this.reach[k], v));
    this.camX = limit(this.camX - dx / this.zoom, "x");
    this.camY = limit(this.camY - dy / (this.zoom * TILT), "y");
  }

  zoomAt(px: number, py: number, factor: number): void {
    const next = Math.max(MIN_ZOOM, Math.min(150, this.zoom * factor));
    const dx = px - this.canvas.clientWidth / 2;
    const dy = (py - this.canvas.clientHeight / 2) / TILT;
    this.camX += dx / this.zoom - dx / next;
    this.camY += dy / this.zoom - dy / next;
    this.zoom = next;
  }

  /** Nearest system to a point on screen, within reach of a finger. */
  pick(view: CommandView, px: number, py: number): number | null {
    let best: number | null = null;
    let reach = Math.max(20, this.zoom * 0.6);
    for (const s of view.systems) {
      const [x, y] = this.toScreen(s.x, s.y);
      const d = Math.hypot(px - x, (py - y) / 0.8);
      if (d < reach) {
        reach = d;
        best = s.id;
      }
    }
    return best;
  }

  draw(scene: Scene): void {
    const { ctx, w, h } = fit(this.canvas);
    this.w = w;
    this.h = h;
    this.track(scene.view);
    this.nebulas(ctx, scene.view.nebulas);
    this.rings(ctx, scene.view);
    this.links(ctx, scene);
    this.relays(ctx, scene);
    this.signals(ctx, scene);
    this.fleets(ctx, scene);
    for (const s of scene.view.systems) this.system(ctx, scene, s.id);
    if (scene.aim) this.aimLine(ctx, scene, scene.aim);
    else if (scene.preview) this.tripLine(ctx, scene, scene.preview.from, scene.preview.trip, 1);
  }

  private track(view: CommandView): void {
    if (view.tick === this.tick) return;
    this.before = this.now;
    this.now = new Map(view.fleets().map((f) => [f.id, f]));
    this.span = this.tick < 0 ? 1 : Math.max(1, view.tick - this.tick);
    this.tick = view.tick;
  }

  /** Dots on a hexagonal lattice, smaller and darker towards the edge. */
  private nebulas(ctx: CanvasRenderingContext2D, lobes: readonly Lobe[]): void {
    if (!lobes.length) return;
    // Halved each time the zoom doubles, which keeps the dots of the coarser lattice in place.
    // Never wider than a quarter light year, or small nebulas would lose their shape from afar.
    const spacing = Math.min(0.25, 2 ** Math.round(Math.log2(10 / this.zoom)));
    if (this.dots?.lobes !== lobes || this.dots.spacing !== spacing)
      this.dots = { lobes, spacing, at: lattice(lobes, spacing) };
    // Tiny dots look fainter than they are.
    ctx.globalAlpha = Math.min(0.75, Math.max(0.42, 2.6 / (spacing * this.zoom)));
    COLORS.nebula.forEach((color, shade) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const d of this.dots!.at) {
        if (d.shade !== shade) continue;
        const [x, y] = this.toScreen(d.x, d.y);
        if (x < -5 || y < -5 || x > this.w + 5 || y > this.h + 5) continue;
        const r = d.size * spacing * this.zoom * 0.3;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  private rings(ctx: CanvasRenderingContext2D, view: CommandView): void {
    const home = view.systems[view.home];
    const [cx, cy] = this.toScreen(home.x, home.y);
    const last = Math.ceil(Math.max(...view.systems.map((s) => s.dist)));
    ctx.lineWidth = 1;
    ctx.font = `10px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let r = 1; r <= last; r++) {
      const major = r % 5 === 0;
      ctx.strokeStyle = `rgba(255, 255, 255, ${major ? 0.38 : 0.17})`;
      ctx.setLineDash(major ? [7, 5] : [3, 6]);
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * this.zoom, r * this.zoom * TILT, 0, 0, Math.PI * 2);
      ctx.stroke();
      if (!major && this.zoom < 34) continue;
      // Labels climb a fixed bearing so they never crowd each other.
      const x = cx + Math.cos(BEARING) * r * this.zoom;
      const y = cy + Math.sin(BEARING) * r * this.zoom * TILT;
      const text = `${r} LY`;
      ctx.fillStyle = COLORS.bg;
      ctx.fillRect(x - 17, y - 6, 34, 12);
      ctx.fillStyle = `rgba(255, 255, 255, ${major ? 0.75 : 0.45})`;
      ctx.fillText(text, x, y);
    }
    ctx.setLineDash([]);
  }

  private links(ctx: CanvasRenderingContext2D, { view, selected, aim }: Scene): void {
    const id = aim?.from ?? selected;
    if (id === null) return;
    const a = view.systems[id];
    ctx.strokeStyle = "rgba(223, 231, 242, 0.22)";
    ctx.lineWidth = 1;
    for (const n of a.near) this.segment(ctx, a, view.systems[n]);
  }

  /** Standing orders: chevrons along the route, faint until seen in force. */
  private relays(ctx: CanvasRenderingContext2D, { view }: Scene): void {
    for (const a of view.systems) {
      const { policy, confirmed } = view.intendedPolicy(a.id);
      if (!policy) continue;
      let from = a;
      for (const id of legs(policy)) {
        this.chevrons(ctx, from, view.systems[id], confirmed ? 0.7 : 0.3);
        from = view.systems[id];
      }
    }
  }

  private chevrons(ctx: CanvasRenderingContext2D, a: Place, b: Place, alpha: number): void {
    const [ax, ay] = this.toScreen(a.x, a.y);
    const [bx, by] = this.toScreen(b.x, b.y);
    const length = Math.hypot(bx - ax, by - ay);
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(Math.atan2(by - ay, bx - ax));
    ctx.strokeStyle = COLORS.human;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let d = 14; d < length - 8; d += 12) {
      ctx.moveTo(d - 3, -3);
      ctx.lineTo(d, 0);
      ctx.lineTo(d - 3, 3);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** Orders on their way out, and news of them on its way back. */
  private signals(ctx: CanvasRenderingContext2D, { view, time }: Scene): void {
    const home = view.systems[view.home];
    for (const o of view.pendingOrders()) {
      const s = view.systems[o.from];
      if (s.dist === 0) continue;
      const out = (time - o.issueTick * DT) / s.dist;
      const u = out <= 1 ? out : 2 - out;
      if (u < 0 || out < 0) continue;
      const [x, y] = this.toScreen(home.x + (s.x - home.x) * u, home.y + (s.y - home.y) * u);
      ctx.strokeStyle = "rgba(223, 231, 242, 0.18)";
      ctx.setLineDash([1, 4]);
      this.segment(ctx, home, s);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x, y - 4);
      ctx.lineTo(x + 4, y);
      ctx.lineTo(x, y + 4);
      ctx.lineTo(x - 4, y);
      ctx.closePath();
      if (out <= 1) {
        ctx.fillStyle = COLORS.ink;
        ctx.fill();
      } else {
        ctx.strokeStyle = COLORS.dim;
        ctx.stroke();
      }
    }
  }

  private fleets(ctx: CanvasRenderingContext2D, { view, projection, time }: Scene): void {
    const alpha = Math.min(1, Math.max(0, (time / DT - view.tick) / this.span));
    for (const f of projection.fleets) {
      const a = view.systems[f.from];
      const b = view.systems[f.to];
      const [ax, ay] = this.toScreen(a.x, a.y);
      const [bx, by] = this.toScreen(b.x, b.y);
      const heading = Math.atan2(by - ay, bx - ax);
      const color = factionColor(f.side);
      const tick = time / DT;
      const flying = tick >= f.departTick && tick < f.arriveTick;
      const place = view.position(f, tick);
      const [gx, gy] = this.toScreen(place.x, place.y);

      const seen = f.observed ? this.now.get(f.id) : undefined;
      if (seen) {
        const old = this.before.get(f.id) ?? seen;
        const [x, y] = this.toScreen(
          old.x + (seen.x - old.x) * alpha, old.y + (seen.y - old.y) * alpha);
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.4;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(bx, by);
        for (const id of f.onward) ctx.lineTo(...this.toScreen(view.systems[id].x, view.systems[id].y));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        this.fleetIcon(ctx, f.side, x, y, heading, color, true);
        this.label(ctx, String(f.ships), x, y - 13, COLORS.ink);
        if (flying && Math.hypot(gx - x, gy - y) > 8) {
          ctx.globalAlpha = 0.45;
          this.fleetIcon(ctx, f.side, gx, gy, heading, color, false);
          ctx.globalAlpha = 1;
        }
      } else if (flying) {
        // Launched on our orders, as far as we can tell, but not seen yet.
        ctx.globalAlpha = 0.45;
        this.fleetIcon(ctx, f.side, gx, gy, heading, color, false);
        ctx.globalAlpha = 0.65;
        this.label(ctx, `~${f.ships}`, gx, gy - 13, COLORS.ink);
        ctx.globalAlpha = 1;
      }
    }
  }

  /** Our fleets are arrowheads, the other player's are chevrons, and the swarm's are clusters. */
  private fleetIcon(
    ctx: CanvasRenderingContext2D, side: Side, x: number, y: number, heading: number,
    color: string, solid: boolean,
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(heading);
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    if (side === OTHER) {
      ctx.moveTo(8, 0);
      ctx.lineTo(-3, 6);
      ctx.lineTo(-7, 6);
      ctx.lineTo(1, 0);
      ctx.lineTo(-7, -6);
      ctx.lineTo(-3, -6);
      ctx.closePath();
    } else if (side !== SWARM) {
      ctx.moveTo(8, 0);
      ctx.lineTo(-6, 5);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-6, -5);
      ctx.closePath();
    } else {
      for (const [dx, dy] of [[5, 0], [-3, 4.5], [-3, -4.5]]) {
        ctx.moveTo(dx + 2.8, dy);
        ctx.arc(dx, dy, 2.8, 0, Math.PI * 2);
      }
    }
    if (solid) ctx.fill();
    else ctx.stroke();
    ctx.restore();
  }

  private system(ctx: CanvasRenderingContext2D, scene: Scene, id: number): void {
    const { view, projection } = scene;
    const s = view.systems[id];
    const [x, y] = this.toScreen(s.x, s.y);
    if (x < -80 || y < -80 || x > this.w + 80 || y > this.h + 80) return;
    const g = view.known(id);
    const guess = view.expected(projection, id, view.tick);
    const color = factionColor(g.owner);
    const k = Math.max(0.55, Math.min(1.7, this.zoom / 44));
    const core = (3.5 + s.size) * k;
    const outer = core + (5 + s.size * 4.5) * k;

    // Clear a hole so that rings and routes do not run through the icon.
    ctx.fillStyle = COLORS.bg;
    ctx.globalAlpha = 0.75;
    ctx.beginPath();
    ctx.ellipse(x, y, outer, outer * TILT, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.lineWidth = 1;
    const age = Math.max(0, scene.time - s.dist);
    for (let p = 0; p < s.size; p++) {
      const r = core + (5 + (p + 0.5) * 4.5) * k;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.4;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * TILT, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      const a = id * 2.4 + p * 2.1 + age / (1.5 + p * 1.6);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * r, y + Math.sin(a) * r * TILT, (1.3 + (p % 2) * 0.6) * k, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, core, 0, Math.PI * 2);
    ctx.fill();
    if (g.owner === NEUTRAL) {
      ctx.fillStyle = COLORS.bg;
      ctx.beginPath();
      ctx.arc(x, y, core - 1.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (g.owner === SWARM) {
      // A dark centre, so faction does not depend on colour alone.
      ctx.fillStyle = COLORS.bg;
      ctx.beginPath();
      ctx.arc(x, y, core * 0.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (g.owner === OTHER) {
      const r = core * 0.5;
      ctx.fillStyle = COLORS.bg;
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r, y);
      ctx.fill();
    }
    const razed = guess.razed > view.tick;
    const seenRazed = g.razed > Math.max(0, view.knownTick(id));
    if (razed || seenRazed) {
      // Crossed out, faintly while its start or end has not been seen yet.
      ctx.strokeStyle = COLORS.ink;
      ctx.globalAlpha = razed && seenRazed ? 0.9 : 0.4;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (const side of [-1, 1]) {
        ctx.moveTo(x - outer * 0.8, y - side * outer * 0.8 * TILT);
        ctx.lineTo(x + outer * 0.8, y + side * outer * 0.8 * TILT);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (id === view.home || id === view.rival) {
      ctx.strokeStyle = id === view.home ? COLORS.ink : COLORS.other;
      ctx.strokeRect(x - core - 3, y - core - 3, core * 2 + 6, core * 2 + 6);
    }

    const ring = outer + 4;
    const battle = contested(g, view.allied);
    if (battle) {
      // The ring splits by share of the ships present.
      const total = g.human + g.other + g.swarm;
      let from = -Math.PI / 2;
      ctx.lineWidth = 3;
      for (const side of ["human", "other", "swarm"] as const) {
        if (g[side] <= 0) continue;
        const to = from + (g[side] / total) * Math.PI * 2;
        ctx.strokeStyle = COLORS[side];
        ctx.beginPath();
        ctx.ellipse(x, y, ring, ring * TILT, 0, from, to);
        ctx.stroke();
        from = to;
      }
    } else if (guess.owner !== g.owner) {
      // Believed to have changed hands already, not confirmed.
      ctx.strokeStyle = factionColor(guess.owner);
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.ellipse(x, y, ring, ring * TILT, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    if (id === scene.selected || id === scene.hovered) {
      const b = outer + 8;
      const c = b * TILT + 4;
      ctx.strokeStyle = COLORS.ink;
      ctx.globalAlpha = id === scene.selected ? 1 : 0.45;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        ctx.moveTo(x + sx * b, y + sy * (c - 7));
        ctx.lineTo(x + sx * b, y + sy * c);
        ctx.lineTo(x + sx * (b - 7), y + sy * c);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const below = y + outer * TILT + 11;
    const sides = view.allied ? [g.human + g.other, g.swarm] : [g.human, g.other, g.swarm];
    const count =
      battle ? sides.filter((n) => n > 0).map(Math.ceil).join(" v ")
      : g.owner === NEUTRAL ? ""
      // Allies share a system.
      : g.human > 0 && g.other > 0 ? `${Math.round(g.human)} + ${Math.round(g.other)}`
      : String(Math.round(g[SHIPS[g.owner]]));
    this.label(ctx, s.name, x, y - outer * TILT - 9, g.owner === NEUTRAL ? COLORS.dim : COLORS.ink);
    if (count) this.label(ctx, count, x, below, COLORS.ink, 12);
  }

  private aimLine(ctx: CanvasRenderingContext2D, scene: Scene, aim: Aim): void {
    if (aim.trip) return this.tripLine(ctx, scene, aim.from, aim.trip, 2);
    const a = scene.view.systems[aim.from];
    ctx.strokeStyle = COLORS.dim;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(...this.toScreen(a.x, a.y));
    ctx.lineTo(aim.x, aim.y);
    ctx.stroke();
  }

  private tripLine(
    ctx: CanvasRenderingContext2D, { view }: Scene, from: number, trip: Trip, width: number,
  ): void {
    ctx.strokeStyle = COLORS.human;
    ctx.lineWidth = width;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (const id of [from, ...legs(trip)])
      ctx.lineTo(...this.toScreen(view.systems[id].x, view.systems[id].y));
    ctx.stroke();
  }

  private segment(ctx: CanvasRenderingContext2D, a: Place, b: Place): void {
    ctx.beginPath();
    ctx.moveTo(...this.toScreen(a.x, a.y));
    ctx.lineTo(...this.toScreen(b.x, b.y));
    ctx.stroke();
  }

  private label(
    ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, size = 11,
  ): void {
    ctx.font = `${size}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.strokeStyle = COLORS.bg;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }
}

interface Dot extends Place {
  size: number;
  /** Index of its colour. */
  shade: number;
}

/** Points of a hexagonal lattice inside the nebulas, as seen on the tilted map. */
function lattice(lobes: readonly Lobe[], spacing: number): Dot[] {
  const dots: Dot[] = [];
  const shades = COLORS.nebula.length;
  const rowHeight = (spacing * Math.sqrt(3)) / 2 / TILT;
  const left = Math.min(...lobes.map((l) => l.x - l.r));
  const right = Math.max(...lobes.map((l) => l.x + l.r));
  const top = Math.min(...lobes.map((l) => l.y - l.r));
  const bottom = Math.max(...lobes.map((l) => l.y + l.r));
  for (let row = Math.floor(top / rowHeight); row * rowHeight <= bottom; row++) {
    const shift = row / 2;
    for (let i = Math.floor(left / spacing - shift); (i + shift) * spacing <= right; i++) {
      const p = { x: (i + shift) * spacing, y: row * rowHeight };
      // A slow ripple, so that the edge does not look like circles.
      const ripple = 0.12 * (Math.sin(p.x * 4.1 + p.y * 1.7) + Math.sin(p.y * 3.3 - p.x * 2.3));
      const deep = depth(lobes, p) + ripple;
      const size = Math.min(1, deep / 0.7);
      if (size <= 0.12) continue;
      dots.push({ ...p, size, shade: Math.min(shades - 1, Math.floor((deep / 1.2) * shades)) });
    }
  }
  return dots;
}
