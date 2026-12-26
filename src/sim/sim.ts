import { distance, generateMap, mulberry32, type StarSystem } from "./map";
import {
  advance, detachment, DT, HUMAN, lightTicks, NEUTRAL, RULES, settle, SWARM, travelTicks,
  type Garrison, type Owner, type Side,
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
}

export interface Order {
  id: number;
  from: number;
  to: number;
  fraction: number;
  issueTick: number;
  /** When the order reaches the system. */
  execTick: number;
}

export type EventKind =
  | "colonised" | "captured" | "lost" | "swarm-spread" | "battle" | "held" | "launch"
  | "swarm-launch" | "order-failed";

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
}

/**
 * What is really going on. The interface and the bots must not read this:
 * they go through CommandView, which applies the light delay.
 */
export class Sim {
  readonly systems: StarSystem[];
  readonly home: number;
  readonly rng: () => number;
  readonly state: Garrison[];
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

  constructor(readonly seed: number) {
    const map = generateMap(seed);
    this.systems = map.systems;
    this.home = map.home;
    this.rng = mulberry32(seed ^ 0x5eed);
    this.state = map.systems.map(() => ({ owner: NEUTRAL, human: 0, swarm: 0 }));
    this.state[this.home] = { owner: HUMAN, human: RULES.start[HUMAN], swarm: 0 };
    for (const n of map.nests)
      this.state[n] = { owner: SWARM, human: 0, swarm: RULES.start[SWARM] };
    this.history = map.systems.map(() => ({ owner: [], human: [], swarm: [] }));
    this.record();
  }

  get time(): number {
    return this.tick * DT;
  }

  /** Sends an order from Command. It cannot be recalled. */
  issue(from: number, to: number, fraction: number): Order | null {
    if (!this.systems[from].near.includes(to) || !(fraction > 0 && fraction <= 1)) return null;
    const order: Order = {
      id: this.nextId++, from, to, fraction, issueTick: this.tick,
      // At least one tick, so that history already recorded never changes.
      execTick: this.tick + Math.max(1, lightTicks(this.systems[from].dist)),
    };
    this.orders.push(order);
    return order;
  }

  launch(side: Side, from: number, to: number, fraction: number): Fleet | null {
    const g = this.state[from];
    const key = side === HUMAN ? "human" : "swarm";
    const ships = detachment(g[key], fraction);
    if (ships < 1) return null;
    g[key] -= ships;
    const fleet: Fleet = {
      id: this.nextId++, side, from, to, ships, departTick: this.tick,
      arriveTick: this.tick + travelTicks(distance(this.systems[from], this.systems[to]), side),
    };
    this.fleets.push(fleet);
    this.emit(side === HUMAN ? "launch" : "swarm-launch", from, to, ships);
    return fleet;
  }

  step(): void {
    this.tick++;
    const arrivals = this.fleets.filter((f) => f.arriveTick === this.tick);
    this.state.forEach((g, i) => {
      const owner = g.owner;
      const wasBattle = g.human > 0 && g.swarm > 0;
      advance(g, this.systems[i]);
      for (const f of arrivals)
        if (f.to === i) g[f.side === HUMAN ? "human" : "swarm"] += f.ships;
      settle(g);
      this.report(i, owner, wasBattle);
    });
    if (arrivals.length) {
      this.landed.push(...arrivals);
      this.fleets = this.fleets.filter((f) => f.arriveTick > this.tick);
    }
    for (const o of this.orders) {
      if (o.execTick !== this.tick) continue;
      const ok = this.state[o.from].owner === HUMAN && this.launch(HUMAN, o.from, o.to, o.fraction);
      if (!ok) this.emit("order-failed", o.from, o.to);
    }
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
