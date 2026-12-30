import { generateMap, mulberry32, type StarSystem } from "./map";
import { generateNebulas, laneBetween, type Lane, type Lobe } from "./nebula";
import {
  advance, detachment, DIFFICULTIES, DT, HUMAN, land, legs, lightTicks, NEUTRAL, raze, RULES, settle, surplus, SWARM,
  travelTicks, type Garrison, type Owner, type Policy, type Side,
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
  from: number;
  task: Task;
  issueTick: number;
  /** When the order reaches the system. */
  execTick: number;
}

export type EventKind =
  | "colonised" | "captured" | "lost" | "swarm-spread" | "battle" | "held" | "launch"
  | "swarm-launch" | "halted" | "razed" | "order-failed" | "relay" | "standing";

/** Something that happened at a place and time. Command sees it later. */
export interface SimEvent {
  kind: EventKind;
  tick: number;
  at: number;
  to?: number;
  ships?: number;
}

/** Garrison of one system at every tick since the start. */
export interface History {
  owner: Owner[];
  human: number[];
  swarm: number[];
  razed: number[];
  /** Human standing order in force. */
  policy: (Policy | null)[];
}

/**
 * What is really going on. The interface and the bots must not read this:
 * they go through CommandView, which applies the light delay.
 */
export class Sim {
  readonly systems: StarSystem[];
  readonly home: number;
  readonly nebulas: readonly Lobe[];
  private readonly lanes = new Map<number, Lane>();
  readonly rng: () => number;
  readonly state: Garrison[];
  readonly policies: (Policy | null)[];
  readonly history: History[];
  /** Everything in the sector, fleets in flight included, per tick. */
  readonly totals = { human: [] as number[], swarm: [] as number[] };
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
    readonly nebulaLevel: NebulaLevel = "none",
  ) {
    const map = generateMap(seed, powers.nests, topology, size);
    this.systems = map.systems;
    this.home = map.home;
    this.nebulas = generateNebulas(seed, map.systems, nebulaLevel);
    this.rng = mulberry32(seed ^ 0x5eed);
    this.state = map.systems.map(() => ({ owner: NEUTRAL, human: 0, swarm: 0, razed: 0 }));
    this.policies = map.systems.map(() => null);
    this.state[this.home] = { owner: HUMAN, human: RULES.start[HUMAN], swarm: 0, razed: 0 };
    for (const n of map.nests)
      this.state[n] = { owner: SWARM, human: 0, swarm: RULES.start[SWARM], razed: 0 };
    this.history = map.systems.map(() => ({ owner: [], human: [], swarm: [], razed: [], policy: [] }));
    this.record();
  }

  get time(): number {
    return this.tick * DT;
  }

  /** The way between two systems. */
  lane(from: number, to: number): Lane {
    const key = from * this.systems.length + to;
    let lane = this.lanes.get(key);
    if (!lane) this.lanes.set(key, lane = laneBetween(this.systems[from], this.systems[to], this.nebulas));
    return lane;
  }

  /** Sends an order from Command. It cannot be recalled. */
  issue(from: number, task: Task): Order | null {
    if (task.kind === "raze" && from === this.home) return null;
    const trip = task.kind === "send" ? task : task.kind === "standing" ? task.policy : null;
    if (trip && !this.connected(from, legs(trip))) return null;
    if (task.kind === "send" && !(task.fraction > 0 && task.fraction <= 1)) return null;
    if (task.kind === "standing" && task.policy && !(task.policy.keep >= 0 && task.policy.keep < 1))
      return null;
    const order: Order = {
      id: this.nextId++, from, task, issueTick: this.tick,
      // At least one tick, so that history already recorded never changes.
      execTick: this.tick + Math.max(1, lightTicks(this.systems[from].dist)),
    };
    this.orders.push(order);
    return order;
  }

  private connected(from: number, stops: number[]): boolean {
    return stops.every((to, k) => this.systems[k ? stops[k - 1] : from].near.includes(to));
  }

  launch(side: Side, from: number, trip: Trip | number, fraction: number): Fleet | null {
    const g = this.state[from];
    const key = side === HUMAN ? "human" : "swarm";
    const ships = detachment(g[key], fraction);
    if (ships < 1) return null;
    g[key] -= ships;
    const stops = typeof trip === "number" ? [trip] : legs(trip);
    return this.depart(side, from, stops, ships, side === HUMAN ? "launch" : "swarm-launch");
  }

  private depart(side: Side, from: number, stops: number[], ships: number, kind: EventKind): Fleet {
    const [to, ...onward] = stops;
    const fleet: Fleet = {
      id: this.nextId++, side, from, to, onward, ships, departTick: this.tick,
      arriveTick: this.tick + travelTicks(this.lane(from, to).cost,
        side === HUMAN ? RULES.humanSpeed : this.powers.speed),
    };
    this.fleets.push(fleet);
    this.emit(kind, from, stops[stops.length - 1], ships);
    return fleet;
  }

  step(): void {
    this.tick++;
    const arrivals = this.fleets.filter((f) => f.arriveTick === this.tick);
    this.state.forEach((g, i) => {
      const owner = g.owner;
      const wasBattle = g.human > 0 && g.swarm > 0;
      advance(g, this.systems[i], this.powers, this.tick);
      const landing = arrivals.filter((f) => f.to === i);
      const onward = land(g, landing);
      for (const f of landing)
        if (onward.includes(f)) this.depart(HUMAN, i, f.onward, f.ships, "relay");
        else if (f.onward.length) this.emit("halted", i, f.onward[f.onward.length - 1], f.ships);
      settle(g);
      if (g.owner !== HUMAN) this.policies[i] = null;
      this.report(i, owner, wasBattle);
    });
    if (arrivals.length) {
      this.landed.push(...arrivals);
      this.fleets = this.fleets.filter((f) => f.arriveTick > this.tick);
    }
    for (const o of this.orders) {
      if (o.execTick !== this.tick) continue;
      const ours = this.state[o.from].owner === HUMAN;
      if (ours && o.task.kind === "standing") {
        this.policies[o.from] = o.task.policy;
        this.emit("standing", o.from, o.task.policy?.to);
      } else if (ours && o.task.kind === "raze") {
        raze(this.state[o.from], this.tick);
        this.emit("razed", o.from);
      } else if (!ours || o.task.kind !== "send" ||
        !this.launch(HUMAN, o.from, o.task, o.task.fraction)) this.emit("order-failed", o.from);
    }
    this.policies.forEach((policy, i) => {
      const ships = surplus(this.state[i], this.systems[i], policy);
      if (!ships) return;
      this.state[i].human -= ships;
      this.depart(HUMAN, i, legs(policy!), ships, "relay");
    });
    if (this.swarmActive) swarmThink(this);
    this.record();
    if (this.tick % 200 === 0) this.prune();
  }

  private report(i: number, before: Owner, wasBattle: boolean): void {
    const g = this.state[i];
    const battle = g.human > 0 && g.swarm > 0;
    if (g.owner !== before) {
      if (g.owner === HUMAN) this.emit(before === NEUTRAL ? "colonised" : "captured", i);
      else this.emit(before === HUMAN ? "lost" : "swarm-spread", i);
    } else if (battle && !wasBattle) this.emit("battle", i);
    else if (wasBattle && !battle && g.owner === HUMAN) this.emit("held", i);
  }

  private emit(kind: EventKind, at: number, to?: number, ships?: number): void {
    this.events.push({ kind, tick: this.tick, at, to, ships });
  }

  private record(): void {
    let human = 0;
    let swarm = 0;
    this.state.forEach((g, i) => {
      const h = this.history[i];
      h.owner.push(g.owner);
      h.human.push(g.human);
      h.swarm.push(g.swarm);
      h.razed.push(g.razed);
      h.policy.push(this.policies[i]);
      human += g.human;
      swarm += g.swarm;
    });
    for (const f of this.fleets) {
      if (f.side === HUMAN) human += f.ships;
      else swarm += f.ships;
    }
    this.totals.human.push(human);
    this.totals.swarm.push(swarm);
  }

  private prune(): void {
    const horizon = this.tick - Math.max(...this.systems.map((s) => lightTicks(s.dist)));
    this.landed = this.landed.filter((f) => f.arriveTick >= horizon);
    this.orders = this.orders.filter((o) => o.execTick >= horizon);
  }
}
