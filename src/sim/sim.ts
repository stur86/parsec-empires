import { distance, generateMap, mulberry32, type StarSystem } from "./map";
import { generateNebulas, laneTable, type Lane, type Lobe } from "./nebula";
import {
  advance, contested, detachment, DIFFICULTIES, DT, friendly, HUMAN, land, legs, lightTicks, NEUTRAL, OTHER, raze, RULES,
  settle, SHIPS, surplus, SWARM, travelTicks, type Garrison, type Mode, type Owner, type Player, type Policy, type Side,
  type MapSize, type NebulaLevel, type SwarmPowers, type Topology, type Trip,
} from "./rules";
import { swarmThink } from "./swarm";

export interface Fleet {
  id: number;
  side: Side;
  from: number;
  to: number;
  ships: number;
  departTick: number;
  arriveTick: number;
  /** Stops still to make after `to`. */
  onward: number[];
}

/** Send ships once, replace the standing order (null: just accumulate), or stop production for a while. */
export type Task =
  | ({ kind: "send"; fraction: number } & Trip)
  | { kind: "standing"; policy: Policy | null }
  | { kind: "raze" };

export interface Order {
  id: number;
  side: Player;
  from: number;
  task: Task;
  issueTick: number;
  /** When the order reaches the system. */
  execTick: number;
}

export type EventKind =
  | "taken" | "battle" | "held" | "launch" | "halted" | "razed" | "order-failed" | "relay" | "standing";

/** Something that happened at a place and time. Command sees it later. */
export interface SimEvent {
  kind: EventKind;
  tick: number;
  at: number;
  /** Who did it, or who holds the system now. Not given for battles. */
  side?: Side;
  /** Who held it before. */
  before?: Owner;
  /** Where ships are bound for, and their first stop on the way. */
  to?: number;
  next?: number;
  ships?: number;
}

/** Garrison of one system at every tick since the start. */
export interface History {
  owner: Owner[];
  human: number[];
  swarm: number[];
  other: number[];
  razed: number[];
  /** Standing order in force for HUMAN. */
  policy: (Policy | null)[];
}
export interface FullHistory extends History {
  otherPolicy: (Policy | null)[];
}

/** Ticks until an order arrives. At least one, so that history already recorded never changes. */
export const orderTicks = (dist: number): number => Math.max(1, lightTicks(dist));

/** Whether an order makes sense, as far as the map goes. */
export function validOrder(
  map: { systems: readonly StarSystem[]; home: number; rival: number | null }, from: number, task: Task,
): boolean {
  if (!map.systems[from]) return false;
  if (task.kind === "raze") return from !== map.home && from !== map.rival;
  const trip = task.kind === "send" ? task : task.policy;
  if (trip) {
    const stops = legs(trip);
    if (!stops.every((to, k) => map.systems[k ? stops[k - 1] : from].near.includes(to))) return false;
  }
  if (task.kind === "send") return task.fraction > 0 && task.fraction <= 1;
  return !task.policy || (task.policy.keep >= 0 && task.policy.keep < 1);
}

/**
 * What is really going on. The interface and the bots must not read this:
 * they go through CommandView, which applies the light delay.
 */
export class Sim {
  readonly systems: StarSystem[];
  /** Command of the first player, and of the second one if there is one. */
  readonly home: number;
  readonly rival: number | null;
  readonly players: readonly Player[];
  readonly allied: boolean;
  readonly nebulas: readonly Lobe[];
  /** The way between two systems. */
  readonly lane: (from: number, to: number) => Lane;
  readonly rng: () => number;
  readonly state: Garrison[];
  readonly policies: (Policy | null)[];
  readonly otherPolicies: (Policy | null)[];
  readonly history: FullHistory[];
  /** Everything in the sector, fleets in flight included, per tick. */
  readonly totals = { human: [] as number[], swarm: [] as number[], other: [] as number[] };
  tick = 0;
  fleets: Fleet[] = [];
  /** Fleets that have landed, kept while any part of the sector is seen as it was before. */
  landed: Fleet[] = [];
  orders: Order[] = [];
  events: SimEvent[] = [];
  /** Turned off by tests that need an inert enemy. */
  swarmActive = true;
  private nextId = 1;

  constructor(
    readonly seed: number, readonly powers: SwarmPowers = DIFFICULTIES.normal,
    readonly topology: Topology = "disc", readonly size: MapSize = "standard",
    readonly nebulaLevel: NebulaLevel = "none", readonly mode: Mode = "solo", swarm = true,
  ) {
    const map = generateMap(seed, swarm ? powers.nests : 0, topology, size, mode);
    this.systems = map.systems;
    this.home = map.home;
    this.rival = map.rival;
    this.players = map.rival === null ? [HUMAN] : [HUMAN, OTHER];
    this.allied = mode === "coop";
    this.nebulas = generateNebulas(seed, map, nebulaLevel);
    this.lane = laneTable(map.systems, this.nebulas);
    this.rng = mulberry32(seed ^ 0x5eed);
    this.state = map.systems.map(() => ({ owner: NEUTRAL, human: 0, swarm: 0, other: 0, razed: 0 }));
    this.policies = map.systems.map(() => null);
    this.otherPolicies = map.systems.map(() => null);
    for (const side of this.players)
      Object.assign(this.state[this.homeOf(side)], { owner: side, [SHIPS[side]]: RULES.start[side] });
    for (const n of map.nests)
      this.state[n] = { owner: SWARM, human: 0, swarm: RULES.start[SWARM], other: 0, razed: 0 };
    this.history = map.systems.map(() => ({ owner: [], human: [], swarm: [], other: [], razed: [], policy: [], otherPolicy: [] }));
    this.record();
  }

  get time(): number {
    return this.tick * DT;
  }

  homeOf(side: Player): number {
    return side === HUMAN ? this.home : this.rival!;
  }

  private policiesOf(side: Player): (Policy | null)[] {
    return side === HUMAN ? this.policies : this.otherPolicies;
  }

  /** The player whose Command this is, if any. */
  private commandAt(i: number): Player | undefined {
    return i === this.home ? HUMAN : i === this.rival ? OTHER : undefined;
  }

  /** Sends an order from a player's Command. It cannot be recalled. */
  issue(from: number, task: Task, side: Player = HUMAN): Order | null {
    if (!validOrder(this, from, task)) return null;
    const order: Order = {
      id: this.nextId++, side, from, task, issueTick: this.tick,
      execTick: this.tick + orderTicks(distance(this.systems[from], this.systems[this.homeOf(side)])),
    };
    this.orders.push(order);
    return order;
  }

  launch(side: Side, from: number, trip: Trip | number, fraction: number): Fleet | null {
    const g = this.state[from];
    const key = SHIPS[side];
    const ships = detachment(g[key], fraction);
    if (ships < 1) return null;
    g[key] -= ships;
    const stops = typeof trip === "number" ? [trip] : legs(trip);
    return this.depart(side, from, stops, ships, "launch");
  }

  private depart(side: Side, from: number, stops: number[], ships: number, kind: EventKind): Fleet {
    const [to, ...onward] = stops;
    const fleet: Fleet = {
      id: this.nextId++, side, from, to, onward, ships, departTick: this.tick,
      arriveTick: this.tick + travelTicks(this.lane(from, to).cost,
        side === SWARM ? this.powers.speed : RULES.humanSpeed),
    };
    this.fleets.push(fleet);
    this.emit(kind, from, { side, to: stops[stops.length - 1], next: to, ships });
    return fleet;
  }

  step(): void {
    this.tick++;
    const arrivals = this.fleets.filter((f) => f.arriveTick === this.tick);
    this.state.forEach((g, i) => {
      const owner = g.owner;
      const wasBattle = contested(g, this.allied);
      advance(g, this.systems[i], this.powers, this.tick, this.allied);
      const landing = arrivals.filter((f) => f.to === i);
      const onward = land(g, landing, this.allied);
      for (const f of landing)
        if (onward.includes(f)) this.depart(f.side, i, f.onward, f.ships, "relay");
        else if (f.onward.length)
          this.emit("halted", i, { side: f.side, to: f.onward[f.onward.length - 1], ships: f.ships });
      settle(g, this.allied, this.commandAt(i));
      for (const side of this.players)
        if (!friendly(g.owner, side, this.allied)) this.policiesOf(side)[i] = null;
      this.report(i, owner, wasBattle);
    });
    if (arrivals.length) {
      this.landed.push(...arrivals);
      this.fleets = this.fleets.filter((f) => f.arriveTick > this.tick);
    }
    for (const o of this.orders) {
      if (o.execTick !== this.tick) continue;
      const { side } = o;
      const { owner } = this.state[o.from];
      const ours = friendly(owner, side, this.allied);
      if (ours && o.task.kind === "standing") {
        this.policiesOf(side)[o.from] = o.task.policy;
        this.emit("standing", o.from, { side, to: o.task.policy?.to });
      } else if (owner === side && o.task.kind === "raze") {
        raze(this.state[o.from], this.tick);
        this.emit("razed", o.from, { side });
      } else if (!ours || o.task.kind !== "send" ||
        !this.launch(side, o.from, o.task, o.task.fraction)) this.emit("order-failed", o.from, { side });
    }
    for (const side of this.players)
      this.policiesOf(side).forEach((policy, i) => {
        const ships = surplus(this.state[i], this.systems[i], policy, side, this.allied);
        if (!ships) return;
        this.state[i][SHIPS[side]] -= ships;
        this.depart(side, i, legs(policy!), ships, "relay");
      });
    if (this.swarmActive) swarmThink(this);
    this.record();
    if (this.tick % 200 === 0) this.prune();
  }

  private report(i: number, before: Owner, wasBattle: boolean): void {
    const g = this.state[i];
    const battle = contested(g, this.allied);
    if (g.owner !== before) {
      // Between allies it changes hands without anything happening.
      if (g.owner !== NEUTRAL && !friendly(g.owner, before, this.allied)) this.emit("taken", i, { side: g.owner, before });
    } else if (battle && !wasBattle) this.emit("battle", i);
    else if (wasBattle && !battle && g.owner !== SWARM && g.owner !== NEUTRAL) this.emit("held", i, { side: g.owner });
  }

  private emit(kind: EventKind, at: number, more: Partial<SimEvent> = {}): void {
    this.events.push({ kind, tick: this.tick, at, ...more });
  }

  private record(): void {
    let human = 0;
    let swarm = 0;
    let other = 0;
    this.state.forEach((g, i) => {
      const h = this.history[i];
      h.owner.push(g.owner);
      h.human.push(g.human);
      h.swarm.push(g.swarm);
      h.other.push(g.other);
      h.razed.push(g.razed);
      h.policy.push(this.policies[i]);
      h.otherPolicy.push(this.otherPolicies[i]);
      human += g.human;
      swarm += g.swarm;
      other += g.other;
    });
    for (const f of this.fleets) {
      if (f.side === HUMAN) human += f.ships;
      else if (f.side === SWARM) swarm += f.ships;
      else other += f.ships;
    }
    this.totals.human.push(human);
    this.totals.swarm.push(swarm);
    this.totals.other.push(other);
  }

  private prune(): void {
    const horizon = this.tick - Math.max(...this.players.flatMap((side) =>
      this.systems.map((s) => lightTicks(distance(s, this.systems[this.homeOf(side)])))));
    this.landed = this.landed.filter((f) => f.arriveTick >= horizon);
    this.orders = this.orders.filter((o) => o.execTick >= horizon);
  }
}
