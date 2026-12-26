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

export function generateMap(seed: number): SectorMap {
  const rng = mulberry32(seed);
  for (;;) {
    const map = attempt(rng);
    if (map) return map;
  }
}

function attempt(rng: () => number): SectorMap | null {
  const points = [{ x: 0, y: 0 }];
  for (let tries = 0; points.length < RULES.systems; tries++) {
    if (tries > 4000) return null;
    const r = RULES.sectorRadius * Math.sqrt(rng());
    const a = rng() * Math.PI * 2;
    const p = { x: r * Math.cos(a), y: r * Math.sin(a) };
    if (points.every((q) => distance(p, q) >= RULES.minSeparation)) points.push(p);
  }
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

  if (systems[0].near.length < 3) return null;
  const seen = new Set([0]);
  for (const id of seen) for (const n of systems[id].near) seen.add(n);
  if (seen.size < systems.length) return null;

  // The swarm enters from the rim; further nests start far from the first.
  const nests: number[] = [];
  while (nests.length < RULES.swarmNests) {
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
