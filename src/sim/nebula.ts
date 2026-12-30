import { distance, mulberry32, type SectorMap, type StarSystem } from "./map";
import { NEBULAS, RULES, type NebulaLevel } from "./rules";

interface Place {
  x: number;
  y: number;
}

/** A nebula is a few of these, overlapping. */
export interface Lobe extends Place {
  r: number;
}

/** How deep a point lies inside the nebulas, in light years. Negative outside. */
export const depth = (lobes: readonly Lobe[], p: Place): number =>
  lobes.reduce((most, l) => Math.max(most, l.r - distance(l, p)), -Infinity);

/** A jump between two systems, and the parts of it where ships are slow. */
export interface Lane {
  length: number;
  /** Length of open space that takes as long to cross. */
  cost: number;
  /** Start and end of each part inside a nebula, as distances from the first system. */
  slow: [number, number][];
}

export function laneBetween(a: Place, b: Place, lobes: readonly Lobe[]): Lane {
  const length = distance(a, b);
  const parts: [number, number][] = [];
  for (const l of lobes) {
    // Where the line comes closest to the middle of the lobe, and how much of it is inside.
    const along = ((l.x - a.x) * (b.x - a.x) + (l.y - a.y) * (b.y - a.y)) / length;
    const half2 = l.r * l.r - (distance(a, l) ** 2 - along * along);
    if (half2 <= 0) continue;
    const half = Math.sqrt(half2);
    const from = Math.max(0, along - half);
    const to = Math.min(length, along + half);
    if (from < to) parts.push([from, to]);
  }
  parts.sort((p, q) => p[0] - q[0]);
  const slow: [number, number][] = [];
  for (const [from, to] of parts) {
    const last = slow[slow.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else slow.push([from, to]);
  }
  const inside = slow.reduce((sum, [from, to]) => sum + to - from, 0);
  return { length, cost: length + inside * (1 / RULES.nebula.speed - 1), slow };
}

/** Share of the distance covered after a share of the time. */
export function progress(lane: Lane, time: number): number {
  if (!lane.slow.length) return time;
  let left = time * lane.cost;
  let at = 0;
  for (const [from, to] of lane.slow) {
    if (left <= from - at) break;
    left -= from - at;
    const inside = (to - from) / RULES.nebula.speed;
    if (left <= inside) return (from + left * RULES.nebula.speed) / lane.length;
    left -= inside;
    at = to;
  }
  return (at + left) / lane.length;
}

/**
 * Nebulas across the lanes of a sector, mirrored if the sector is.
 * They do not depend on the generator of the sector, nor affect it.
 */
export function generateNebulas(
  seed: number, { systems, rival, mirror }: Pick<SectorMap, "systems" | "rival" | "mirror">, level: NebulaLevel,
): Lobe[] {
  const { lobes, radius, stretch, apart, clearing } = RULES.nebula;
  const rng = mulberry32(seed ^ 0x6eb01a);
  const within = (low: number, high: number) => low + (high - low) * rng();
  const count = Math.round(NEBULAS[level] * systems.length);
  const centres: Place[] = [];
  const all: Lobe[] = [];
  // Gives up when the sector has no room for more.
  for (let tries = 0; centres.length < count && tries < 400; tries++) {
    const a = systems[Math.floor(rng() * systems.length)];
    const b = systems[a.near[Math.floor(rng() * a.near.length)]];
    const centre = { x: (a.x + b.x) / 2 + within(-0.5, 0.5), y: (a.y + b.y) / 2 + within(-0.5, 0.5) };
    if (centres.some((c) => distance(c, centre) < apart)) continue;
    // Lobes lie along a line in any direction, off it by a little.
    const end = { x: within(-stretch, stretch), y: within(-stretch, stretch) };
    const cloud = Array.from({ length: lobes }, (_, i): Lobe => {
      const u = (2 * i) / (lobes - 1) - 1;
      return {
        x: centre.x + u * end.x + within(-0.5, 0.5),
        y: centre.y + u * end.y + within(-0.5, 0.5),
        r: within(radius[0], radius[1]) * (1 - 0.3 * Math.abs(u)),
      };
    });
    // Command itself stays in the open.
    if (depth(cloud, systems[0]) > -clearing) continue;
    if (rival !== null && depth(cloud, systems[rival]) > -clearing) continue;
    centres.push(centre);
    all.push(...cloud);
    if (!mirror) continue;
    centres.push(mirror(centre));
    all.push(...cloud.map((l) => ({ ...mirror(l), r: l.r })));
  }
  return all;
}

/** Looks up the way between two systems, working each out once. */
export function laneTable(systems: readonly StarSystem[], lobes: readonly Lobe[]): (from: number, to: number) => Lane {
  const lanes = new Map<number, Lane>();
  return (from, to) => {
    const key = from * systems.length + to;
    let lane = lanes.get(key);
    if (!lane) lanes.set(key, lane = laneBetween(systems[from], systems[to], lobes));
    return lane;
  };
}
