/**
 * Every tunable number, plus the local physics of a single system.
 * Units: light years, years, ships. Light speed is 1 by construction.
 *
 * The functions here are shared by the true simulation and by the
 * best-guess projection, so a projection is wrong only when something
 * happened that Command could not have known about.
 */
export const NEUTRAL = 0;
export const HUMAN = 1;
export const SWARM = 2;
/** The second player. To each player's client, itself is HUMAN and the other one is OTHER. */
export const OTHER = 3;
export type Owner = 0 | 1 | 2 | 3;
export type Side = 1 | 2 | 3;
export type Player = typeof HUMAN | typeof OTHER;

/** Alone against the swarm, against each other, or together against the swarm. */
export type Mode = "solo" | "pvp" | "coop";

/** Ships of each side in one place. */
export interface Ships {
  human: number;
  swarm: number;
  other: number;
}
const SIDES = [HUMAN, SWARM, OTHER] as const;
export const SHIPS = { [HUMAN]: "human", [SWARM]: "swarm", [OTHER]: "other" } as const satisfies Record<Side, keyof Ships>;

/** Whether two owners are the same or, in a coop match, both players. */
export const friendly = (a: Owner, b: Owner, allied: boolean): boolean =>
  a === b || (allied && a !== NEUTRAL && a !== SWARM && b !== NEUTRAL && b !== SWARM);

const foesOf = (g: Ships, side: Side, allied: boolean): number =>
  SIDES.reduce((sum, s) => (friendly(side, s, allied) ? sum : sum + g[SHIPS[s]]), 0);

/** Whether there is a battle. */
export const contested = (g: Ships, allied: boolean): boolean =>
  (g.swarm > 0 && (g.human > 0 || g.other > 0)) || (!allied && g.human > 0 && g.other > 0);

/** Shapes of the sector. */
export const TOPOLOGIES = ["disc", "ring", "holes", "clusters", "triangle", "midway"] as const;
export type Topology = (typeof TOPOLOGIES)[number];

/** Area and number of systems, relative to the smallest map. */
export const MAP_SIZES = { standard: 1, large: 1.6, huge: 2.4 };
export type MapSize = keyof typeof MAP_SIZES;

/** Nebulas per system. */
export const NEBULAS = { none: 0, few: 0.15, many: 0.35 };
export type NebulaLevel = keyof typeof NEBULAS;

/** What a generated sector must satisfy, so that no region is cut off. */
export interface Layout {
  systems: number;
  /** Rounds of moving systems apart. */
  evenness: number;
  /** Longest route from Command, relative to the straight line. */
  detourFromCommand: number;
  /** The same between any two systems that are close to each other. */
  detourNearby: number;
  /** Widest angle around Command without a system in jump range, degrees. */
  blindAngle: number;
  /** Relative density of systems on bigger maps, where corridors are no wider. */
  thinning?: number;
}

/** Years per simulation tick. */
export const DT = 0.05;

export const RULES = {
  minSeparation: 2.1,
  /** Farthest a fleet can travel in one jump. */
  jumpRange: 5,
  layout: {
    disc: { systems: 26, evenness: 1, detourFromCommand: 1.4, detourNearby: 2.2, blindAngle: 150 },
    ring: { systems: 18, evenness: 2, detourFromCommand: 2, detourNearby: 2.2, blindAngle: 230 },
    holes: { systems: 28, evenness: 3, detourFromCommand: 1.8, detourNearby: 2.2, blindAngle: 150 },
    clusters: {
      systems: 19, evenness: 3, detourFromCommand: 1.6, detourNearby: 2.6, blindAngle: 150, thinning: 0.85,
    },
    triangle: {
      systems: 21, evenness: 3, detourFromCommand: 1.6, detourNearby: 2.6, blindAngle: 180, thinning: 0.85,
    },
    midway: {
      systems: 17, evenness: 3, detourFromCommand: 1.6, detourNearby: 2.6, blindAngle: 180, thinning: 0.85,
    },
  } satisfies Record<Topology, Layout> as Record<Topology, Layout>,
  /** Measures of the shapes in light years, for the smallest map. */
  shape: {
    disc: 11,
    /** Gaps wider than a jump, so that ships must go around. */
    ring: { inner: 4.5, outer: 9 },
    holes: { radius: 12, count: 3, hole: 3.1, passage: 2.8 },
    /** Two discs, mirrored around the middle, joined by one or two bent corridors. */
    clusters: { x: 6, y: 4, radius: 4.3, width: 2.6, bend: 5 },
    /** Three discs, each this far from the middle, joined by straight corridors. */
    triangle: { distance: 8, radius: 3.6, width: 2.6 },
    /** Three discs in a row, joined by straight corridors. No nest starts in the central one. */
    midway: { distance: 10.4, radius: 3.2, central: 4, width: 2.6 },
  },
  nebula: {
    /** Speed of ships inside, relative to open space. */
    speed: 0.5,
    lobes: 5,
    /** Smallest and largest radius of a lobe, in light years. */
    radius: [0.8, 1.4],
    /** Farthest that the lobes spread from the middle, along each axis. */
    stretch: 1.6,
    /** Least distance between the middles of two nebulas. */
    apart: 3.6,
    /** Free space around Command. */
    clearing: 0.6,
  },
  /** Speed of human fleets, as a fraction of light speed. */
  humanSpeed: 0.6,
  /** Ships destroyed per year by each enemy ship present. */
  lethality: 0.35,
  /** Constant extra attrition, so that even battles end. */
  skirmish: 0.6,
  start: { [HUMAN]: 50, [SWARM]: 50, [OTHER]: 50 } as Record<Side, number>,
  /** Years without production after a system is razed. */
  razeYears: 25,
  /** Smallest group a standing order sends, as a share of capacity. */
  relayBatch: 0.15,
  swarm: {
    /** Nests smaller than this stay put. */
    minShips: 14,
    colonise: 0.35,
    attack: 0.85,
    /** Attacks when it outnumbers what it sees by this factor. */
    confidence: 1.2,
    drift: 0.5,
  },
};

/** What the player can tune, fixed for the length of a game. */
export interface SwarmPowers {
  /** Spawn rate relative to a human system of the same size. */
  growth: number;
  /** Fleet speed, as a fraction of light speed. */
  speed: number;
  /** Years between decisions of one nest. */
  thinkEvery: number;
  /** Nests at the start. */
  nests: number;
  /** Pace of battles: scales all losses, so it changes how long they last but not who wins. */
  battle: number;
}

export const DIFFICULTIES = {
  easy: { growth: 0.75, speed: 0.3, thinkEvery: 5, nests: 1, battle: 0.1 },
  normal: { growth: 0.75, speed: 0.4, thinkEvery: 3, nests: 1, battle: 0.25 },
  hard: { growth: 1, speed: 0.4, thinkEvery: 3, nests: 1, battle: 0.5 },
  brutal: { growth: 1.25, speed: 0.4, thinkEvery: 1.5, nests: 1, battle: 1 },
} satisfies Record<string, SwarmPowers>;
export type Difficulty = keyof typeof DIFFICULTIES;

export interface Garrison extends Ships {
  owner: Owner;
  /** Tick at which production resumes after a raze. */
  razed: number;
}

export interface Economy {
  capacity: number;
  /** Ships per year under human rule. */
  rate: number;
}

/** Each side splits its fire among its enemies by their numbers. Allies share losses as if they were one side. */
function fight(g: Garrison, battle: number, allied: boolean): void {
  const before: Ships = { human: g.human, swarm: g.swarm, other: g.other };
  for (const side of SIDES) {
    const own = before[SHIPS[side]];
    if (own <= 0) continue;
    let loss = 0;
    let team = 0;
    for (const s of SIDES) {
      if (friendly(side, s, allied)) team += before[SHIPS[s]];
      else if (before[SHIPS[s]] > 0) loss += RULES.lethality * before[SHIPS[s]] * (own / foesOf(before, s, allied));
    }
    g[SHIPS[side]] = Math.max(0, own - (loss + RULES.skirmish * (own / team)) * (DT * battle));
  }
}

/** One tick of spawning or fighting, in place. */
export function advance(g: Garrison, eco: Economy, powers: SwarmPowers, tick: number, allied = false): void {
  if (contested(g, allied)) return fight(g, powers.battle, allied);
  if (tick <= g.razed) return;
  if (g.owner === HUMAN && g.human < eco.capacity)
    g.human = Math.min(eco.capacity, g.human + eco.rate * DT);
  else if (g.owner === OTHER && g.other < eco.capacity)
    g.other = Math.min(eco.capacity, g.other + eco.rate * DT);
  else if (g.owner === SWARM && g.swarm < eco.capacity)
    g.swarm = Math.min(eco.capacity, g.swarm + eco.rate * powers.growth * DT);
}

/**
 * Hands the system to whoever is left standing, if that is not the owner. Between allies it goes to the
 * one with more ships, except that a Command stays with its player, `home`.
 */
export function settle(g: Garrison, allied = false, home?: Player): void {
  if (contested(g, allied)) return;
  if (g.swarm > 0) g.owner = SWARM;
  else if (g.human > 0 || g.other > 0) {
    if (allied && home) g.owner = home;
    else if (g.human !== g.other) g.owner = g.human > g.other ? HUMAN : OTHER;
    else if (g.owner !== OTHER) g.owner = HUMAN;
  }
}

/** Whole ships that an order for `fraction` of the garrison would launch. */
export const detachment = (ships: number, fraction: number): number =>
  Math.floor(ships * fraction + 1e-9);

/** Where to send ships: `to`, stopping over at each system in `via`. */
export interface Trip {
  to: number;
  via?: number[];
}

export const legs = (trip: Trip): number[] => [...(trip.via ?? []), trip.to];

/** Whether a player's ships can fly on from a system. */
export const passable = (g: Garrison, side: Player = HUMAN, allied = false): boolean =>
  foesOf(g, side, allied) <= 0 && (g.owner === NEUTRAL || friendly(g.owner, side, allied));

/**
 * Lands the fleets that reach a system in the same tick. Returns those that fly on: they leave the
 * garrison and the ownership as they are. If an enemy is there, all stay and fight.
 */
export function land<F extends { side: Side; ships: number; onward: number[] }>(
  g: Garrison, fleets: F[], allied = false,
): F[] {
  for (const f of fleets) if (!f.onward.length) g[SHIPS[f.side]] += f.ships;
  const { owner, human, swarm, other } = g;
  // Judged on what was there before any of them stopped, so that their order does not matter.
  const there = { owner, human, swarm, other, razed: 0 };
  const onward: F[] = [];
  for (const f of fleets) {
    if (!f.onward.length) continue;
    if (f.side !== SWARM && passable(there, f.side, allied)) onward.push(f);
    else g[SHIPS[f.side]] += f.ships;
  }
  return onward;
}

/** Standing order of a system: pass everything above `keep` on. */
export interface Policy extends Trip {
  /** Share of capacity that stays behind. */
  keep: number;
}

/**
 * Ships a standing order launches right now, or 0. It waits until a worthwhile
 * group has gathered, and never sends ships out of a battle.
 */
export function surplus(
  g: Garrison, eco: Economy, policy: Policy | null, side: Player = HUMAN, allied = false,
): number {
  if (!policy || !friendly(g.owner, side, allied) || foesOf(g, side, allied) > 0) return 0;
  const excess = g[SHIPS[side]] - eco.capacity * policy.keep;
  return excess >= eco.capacity * RULES.relayBatch ? Math.floor(excess + 1e-9) : 0;
}

export function raze(g: Garrison, tick: number): void {
  g.razed = tick + Math.round(RULES.razeYears / DT);
}

export const travelTicks = (distance: number, speed: number): number =>
  Math.max(1, Math.ceil(distance / speed / DT));

export const lightTicks = (distance: number): number => Math.ceil(distance / DT - 1e-9);
