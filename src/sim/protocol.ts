/**
 * What the server and a client tell each other. Each message is complete by itself: losing, repeating
 * or reordering some does no lasting harm. All of it survives being turned into JSON.
 */
import type { StarSystem } from "./map";
import type { Lobe } from "./nebula";
import { lightTicks, type MapSize, type Mode, type NebulaLevel, type Owner, type Policy, type SwarmPowers, type Topology } from "./rules";
import type { Fleet, Order, SimEvent, Task } from "./sim";

export interface Settings {
  seed: number;
  powers: SwarmPowers;
  topology: Topology;
  size: MapSize;
  nebulas: NebulaLevel;
  mode: Mode;
  /** Always true except in some duels. */
  swarm: boolean;
}

/**
 * What never changes during a match, as one player has it. The map is sent, since browsers may round differently
 * when generating it.
 */
export interface Welcome {
  settings: Settings;
  systems: StarSystem[];
  home: number;
  /** The other player's Command. */
  rival: number | null;
  nebulas: readonly Lobe[];
}

/** How fast matches for two go, in years per second. The same for both, so that neither gains from it. */
export const MATCH_SPEED = 0.5;

export type Action =
  | { kind: "order"; from: number; task: Task }
  /** Years per second. 0 pauses. Matches for two only pause and resume, at `MATCH_SPEED`. */
  | { kind: "speed"; speed: number };

/** Client to server. */
export interface Request {
  /** Last tick the client has the news of, or -1. */
  have: number;
  /** Everything not confirmed yet, numbered from 1 without gaps. */
  commands: { seq: number; action: Action }[];
}

/** Values in a row, as [value, times]. Most things stay the same from tick to tick. */
export type Runs<T> = [T, number][];

export interface HistoryRuns {
  owner: Runs<Owner>;
  human: Runs<number>;
  swarm: Runs<number>;
  other: Runs<number>;
  razed: Runs<number>;
  policy: Runs<Policy | null>;
}

export type Outcome = "won" | "lost";

/** Server to client: all that the player can see now, and the past since `since`. */
export interface Update {
  /** Grows with every update, also while the game is paused. */
  serial: number;
  tick: number;
  /** Years passed since that tick. */
  fraction: number;
  speed: number;
  outcome: Outcome | null;
  /** Last command carried out. */
  ack: number;
  /** All fleets seen leaving, until the whole sector has been seen after they landed. */
  fleets: Fleet[];
  /** Orders whose effect has not been seen. */
  orders: Order[];
  /** The tick that the client had, which what follows continues from. */
  since: number;
  /** One per system. */
  history: HistoryRuns[];
  totals: { human: Runs<number>; swarm: Runs<number>; other: Runs<number> };
  events: SimEvent[];
}

/** Ticks until news of each system reaches Command. */
export const delays = (systems: readonly StarSystem[]): number[] => systems.map((s) => lightTicks(s.dist));

/** Last tick known at `tick` of a place that far away. The survey of tick 0 is known from the start. */
export const lastKnown = (tick: number, delay: number): number => (tick < 0 ? -1 : Math.max(0, tick - delay));

/** Values from `start` to `end`, both included. */
export function pack<T>(values: readonly T[], start: number, end: number): Runs<T> {
  const runs: Runs<T> = [];
  for (let t = start; t <= end; t++) {
    const last = runs[runs.length - 1];
    if (last && last[0] === values[t]) last[1]++;
    else runs.push([values[t], 1]);
  }
  return runs;
}

/** Appends to `values` what comes after the first `skip`. */
export function unpack<T>(runs: Runs<T>, skip: number, values: T[]): void {
  for (const [value, times] of runs) {
    for (let k = skip; k < times; k++) values.push(value);
    skip = Math.max(0, skip - times);
  }
}
