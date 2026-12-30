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
export type Owner = 0 | 1 | 2;
export type Side = 1 | 2;

/** Years per simulation tick. */
export const DT = 0.05;

export const RULES = {
  systems: 26,
  sectorRadius: 11,
  minSeparation: 2.1,
  /** Farthest a fleet can travel in one jump. */
  jumpRange: 5,
  /** What a generated sector must satisfy, so that no region is cut off. */
  layout: {
    /** Longest route from Command, relative to the straight line. */
    detourFromCommand: 1.4,
    /** The same between any two systems that are close to each other. */
    detourNearby: 2.2,
    /** Widest angle around Command without a system in jump range, degrees. */
    blindAngle: 150,
  },
  /** Speed of human fleets, as a fraction of light speed. */
  humanSpeed: 0.6,
  /** Ships destroyed per year by each enemy ship present. */
  lethality: 0.35,
  /** Constant extra attrition, so that even battles end. */
  skirmish: 0.6,
  start: { [HUMAN]: 50, [SWARM]: 50 } as Record<Side, number>,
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

export interface Garrison {
  owner: Owner;
  human: number;
  swarm: number;
  /** Tick at which production resumes after a raze. */
  razed: number;
}

export interface Economy {
  capacity: number;
  /** Ships per year under human rule. */
  rate: number;
}

/** One tick of spawning or fighting, in place. */
export function advance(g: Garrison, eco: Economy, powers: SwarmPowers, tick: number): void {
  if (g.human > 0 && g.swarm > 0) {
    const h = g.human;
    const s = g.swarm;
    const dt = DT * powers.battle;
    g.human = Math.max(0, h - (RULES.lethality * s + RULES.skirmish) * dt);
    g.swarm = Math.max(0, s - (RULES.lethality * h + RULES.skirmish) * dt);
    return;
  }
  if (tick <= g.razed) return;
  if (g.owner === HUMAN && g.human < eco.capacity)
    g.human = Math.min(eco.capacity, g.human + eco.rate * DT);
  else if (g.owner === SWARM && g.swarm < eco.capacity)
    g.swarm = Math.min(eco.capacity, g.swarm + eco.rate * powers.growth * DT);
}

/** Hands the system to whoever is left standing, if that is not the owner. */
export function settle(g: Garrison): void {
  if (g.human > 0 && g.swarm <= 0) g.owner = HUMAN;
  else if (g.swarm > 0 && g.human <= 0) g.owner = SWARM;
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

/** Whether human ships can fly on from a system. */
export const passable = (g: Garrison): boolean => g.swarm <= 0 && g.owner !== SWARM;

/**
 * Lands the fleets that reach a system in the same tick. Returns those that fly on: they leave the
 * garrison and the ownership as they are. If the swarm is there, all stay and fight.
 */
export function land<F extends { side: Side; ships: number; onward: number[] }>(
  g: Garrison, fleets: F[],
): F[] {
  for (const f of fleets) if (f.side === SWARM) g.swarm += f.ships;
  const open = passable(g);
  const onward: F[] = [];
  for (const f of fleets) {
    if (f.side !== HUMAN) continue;
    if (open && f.onward.length) onward.push(f);
    else g.human += f.ships;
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
export function surplus(g: Garrison, eco: Economy, policy: Policy | null): number {
  if (!policy || g.owner !== HUMAN || g.swarm > 0) return 0;
  const excess = g.human - eco.capacity * policy.keep;
  return excess >= eco.capacity * RULES.relayBatch ? Math.floor(excess + 1e-9) : 0;
}

export function raze(g: Garrison, tick: number): void {
  g.razed = tick + Math.round(RULES.razeYears / DT);
}

export const travelTicks = (distance: number, speed: number): number =>
  Math.max(1, Math.ceil(distance / speed / DT));

export const lightTicks = (distance: number): number => Math.ceil(distance / DT - 1e-9);
