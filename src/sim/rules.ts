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
  systems: 24,
  sectorRadius: 11,
  minSeparation: 2.1,
  /** Farthest a fleet can travel in one jump. */
  jumpRange: 4.2,
  /** Fractions of light speed. */
  speed: { [HUMAN]: 0.6, [SWARM]: 0.45 } as Record<Side, number>,
  /** Multiplier on a system's base spawn rate. */
  growth: { [HUMAN]: 1, [SWARM]: 1.25 } as Record<Side, number>,
  /** Ships destroyed per year by each enemy ship present. */
  lethality: 0.35,
  /** Constant extra attrition, so that even battles end. */
  skirmish: 0.6,
  start: { [HUMAN]: 50, [SWARM]: 50 } as Record<Side, number>,
  swarmNests: 1,
  swarm: {
    /** Years between decisions of one nest. */
    thinkEvery: 1.5,
    /** Nests smaller than this stay put. */
    minShips: 14,
    colonise: 0.35,
    attack: 0.85,
    /** Attacks when it outnumbers what it sees by this factor. */
    confidence: 1.2,
    drift: 0.5,
  },
};

export interface Garrison {
  owner: Owner;
  human: number;
  swarm: number;
}

export interface Economy {
  capacity: number;
  /** Ships per year at growth multiplier 1. */
  rate: number;
}

/** One tick of spawning or fighting, in place. */
export function advance(g: Garrison, eco: Economy): void {
  if (g.human > 0 && g.swarm > 0) {
    const h = g.human;
    const s = g.swarm;
    g.human = Math.max(0, h - (RULES.lethality * s + RULES.skirmish) * DT);
    g.swarm = Math.max(0, s - (RULES.lethality * h + RULES.skirmish) * DT);
    return;
  }
  if (g.owner === HUMAN && g.human < eco.capacity)
    g.human = Math.min(eco.capacity, g.human + eco.rate * RULES.growth[HUMAN] * DT);
  else if (g.owner === SWARM && g.swarm < eco.capacity)
    g.swarm = Math.min(eco.capacity, g.swarm + eco.rate * RULES.growth[SWARM] * DT);
}

/** Hands the system to whoever is left standing, if that is not the owner. */
export function settle(g: Garrison): void {
  if (g.human > 0 && g.swarm <= 0) g.owner = HUMAN;
  else if (g.swarm > 0 && g.human <= 0) g.owner = SWARM;
}

/** Whole ships that an order for `fraction` of the garrison would launch. */
export const detachment = (ships: number, fraction: number): number =>
  Math.floor(ships * fraction + 1e-9);

export const travelTicks = (distance: number, side: Side): number =>
  Math.max(1, Math.ceil(distance / RULES.speed[side] / DT));

export const lightTicks = (distance: number): number => Math.ceil(distance / DT - 1e-9);
