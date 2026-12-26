import { RULES, type Economy } from "./rules";

export interface StarSystem extends Economy {
  id: number;
  name: string;
  x: number;
  y: number;
  /** Distance to Command, which sits at the origin. */
  dist: number;
  /** 1 to 4: sets capacity, spawn rate and the number of planets drawn. */
  size: number;
  /** Ids of the systems within one jump, nearest first. */
  near: number[];
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = (
  "Kestrel Ansible Meridian Tarn Ostrava Halcyon Brandt Corvid Lethe Isolde Verge Pallas " +
  "Quillon Sabine Thule Umbra Wexford Yarrow Zephyr Cinder Dunmore Erebor Farrow Gallant " +
  "Hesper Ixion Juno Karst Lacuna Morrow Nadir Orison Perdita Rook Sorrel Tycho"
).split(" ").filter((n) => n !== "Erebor");

export const distance = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
  Math.hypot(a.x - b.x, a.y - b.y);

export interface SectorMap {
  systems: StarSystem[];
  /** Always 0. */
  home: number;
  nests: number[];
}

export function generateMap(seed: number, nestCount = 1): SectorMap {
  const rng = mulberry32(seed);
  for (;;) {
    const map = attempt(rng, nestCount);
    if (map) return map;
  }
}

interface Point {
  x: number;
  y: number;
}

/** Random points, then each moved to the middle of the area closest to it. */
function scatter(rng: () => number): Point[] {
  const R = RULES.sectorRadius;
  const points: Point[] = [{ x: 0, y: 0 }];
  while (points.length < RULES.systems) {
    const r = R * Math.sqrt(rng());
    const a = rng() * Math.PI * 2;
    points.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
  }
  const sums = points.map(() => ({ x: 0, y: 0, n: 0 }));
  for (let x = -R; x <= R; x++)
    for (let y = -R; y <= R; y++) {
      if (Math.hypot(x, y) > R) continue;
      let best = 0;
      let reach = Infinity;
      // Runs millions of times over the rejected attempts, hence the plain loop.
      for (let i = 0; i < points.length; i++) {
        const dx = points[i].x - x;
        const dy = points[i].y - y;
        const d = dx * dx + dy * dy;
        if (d < reach) {
          reach = d;
          best = i;
        }
      }
      sums[best].x += x;
      sums[best].y += y;
      sums[best].n++;
    }
  // Command stays at the origin.
  return points.map((p, i) =>
    i === 0 || !sums[i].n ? p : { x: sums[i].x / sums[i].n, y: sums[i].y / sums[i].n });
}

/** Shortest route between every two points, in jumps within range. */
export function routes(points: readonly Point[]): number[][] {
  const d = points.map((a) =>
    points.map((b) => (distance(a, b) <= RULES.jumpRange ? distance(a, b) : Infinity)));
  for (let k = 0; k < d.length; k++) {
    const via = d[k];
    for (const row of d) {
      const first = row[k];
      if (first === Infinity) continue;
      for (let j = 0; j < row.length; j++)
        if (first + via[j] < row[j]) row[j] = first + via[j];
    }
  }
  return d;
}

/** Rejects crowding, unreachable corners, long ways round and blind sides. */
export function wellConnected(points: readonly Point[]): boolean {
  const { detourFromCommand, detourNearby, blindAngle } = RULES.layout;
  for (let i = 0; i < points.length; i++)
    for (let j = 0; j < i; j++)
      if (distance(points[i], points[j]) < RULES.minSeparation) return false;

  const bearings = points.slice(1)
    .filter((p) => distance(p, points[0]) <= RULES.jumpRange)
    .map((p) => (Math.atan2(p.y, p.x) * 180) / Math.PI)
    .sort((a, b) => a - b);
  if (!bearings.length) return false;
  bearings.push(bearings[0] + 360);
  if (bearings.some((b, i) => i > 0 && b - bearings[i - 1] > blindAngle)) return false;

  const route = routes(points);
  for (let i = 0; i < points.length; i++)
    for (let j = 0; j < i; j++) {
      const straight = distance(points[i], points[j]);
      if (j === 0 && route[i][j] > straight * detourFromCommand) return false;
      if (straight < RULES.jumpRange * 1.6 && route[i][j] > straight * detourNearby) return false;
    }
  return true;
}

function attempt(rng: () => number, nestCount: number): SectorMap | null {
  const points = scatter(rng);
  if (!wellConnected(points)) return null;
  const names = [...NAMES];
  const systems = points.map((p, id): StarSystem => {
    const size = id === 0 ? 4 : 1 + Math.floor(rng() * 3.4);
    const capacity = 20 + size * 20;
    return {
      id,
      name: id === 0 ? "Command" : names.splice(Math.floor(rng() * names.length), 1)[0],
      ...p,
      dist: Math.hypot(p.x, p.y),
      size,
      capacity,
      rate: capacity / 25,
      near: [],
    };
  });
  for (const s of systems)
    s.near = systems
      .filter((o) => o !== s && distance(o, s) <= RULES.jumpRange)
      .sort((a, b) => distance(a, s) - distance(b, s))
      .map((o) => o.id);

  // The swarm enters from the rim; further nests start far from the first.
  const nests: number[] = [];
  while (nests.length < nestCount) {
    const score = (s: StarSystem) =>
      s.dist + nests.reduce((sum, n) => sum + distance(s, systems[n]) / 2, 0);
    const pick = systems
      .filter((s) => s.id !== 0 && !nests.includes(s.id))
      .reduce((a, b) => (score(b) > score(a) ? b : a));
    pick.size = 4;
    pick.capacity = 100;
    pick.rate = 4;
    nests.push(pick.id);
  }
  return { systems, home: 0, nests };
}
