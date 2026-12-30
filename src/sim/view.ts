import { distance, routes, type StarSystem } from "./map";
import {
  advance, detachment, DT, friendly, HUMAN, land, legs, OTHER, raze, RULES, settle, SHIPS, surplus, SWARM,
  travelTicks, type Garrison, type Player, type Policy, type Ships, type SwarmPowers, type Trip,
} from "./rules";
import { progress, type Lane, type Lobe } from "./nebula";
import { delays } from "./protocol";
import type { Fleet, History, Order, SimEvent, Task } from "./sim";

export interface ObservedFleet extends Fleet {
  /** Where the light now reaching Command shows it. */
  x: number;
  y: number;
  /** How old that light is, in years. */
  age: number;
}

export interface Projection {
  /** First tick of each system's series: the last one actually seen. */
  start: number[];
  series: History[];
  /** Observed fleets, and launches that should result from orders sent. */
  fleets: (Fleet & { observed: boolean })[];
  totals: { start: number; human: number[]; swarm: number[]; other: number[] };
  endTick: number;
}

/** What a view is drawn from: a player's Client, their Seat on the server, or the Sim itself. */
export interface Source {
  readonly systems: readonly StarSystem[];
  readonly home: number;
  /** Command of the other player, if there is one. */
  readonly rival: number | null;
  /** Whether that is a friend. */
  readonly allied: boolean;
  readonly nebulas: readonly Lobe[];
  readonly powers: SwarmPowers;
  readonly tick: number;
  readonly history: readonly History[];
  readonly totals: { human: readonly number[]; swarm: readonly number[]; other: readonly number[] };
  readonly fleets: readonly Fleet[];
  readonly landed: readonly Fleet[];
  readonly orders: readonly Order[];
  readonly events: readonly SimEvent[];
  lane(from: number, to: number): Lane;
  issue(from: number, task: Task): Order | null;
}

/**
 * Everything Command can know at this moment: the record, cut off at the past
 * light cone, plus its own orders. Players reach the match only through this.
 */
export class CommandView {
  private cache: { key: string; value: Projection } | null = null;
  private delay: number[];
  private maxDelay: number;
  /** Cost of the fastest route between every two systems. */
  private costs: number[][];

  constructor(private readonly record: Source) {
    this.delay = delays(record.systems);
    this.maxDelay = Math.max(...this.delay);
    this.costs = routes(record.systems, (a, b) => (a === b ? 0 : record.lane(a.id, b.id).cost));
  }

  get tick(): number {
    return this.record.tick;
  }
  get time(): number {
    return this.tick * DT;
  }
  get systems(): readonly StarSystem[] {
    return this.record.systems;
  }
  get home(): number {
    return this.record.home;
  }
  get rival(): number | null {
    return this.record.rival;
  }
  get allied(): boolean {
    return this.record.allied;
  }
  get nebulas(): readonly Lobe[] {
    return this.record.nebulas;
  }

  /** Where a fleet is at a tick of its flight. */
  position(f: Fleet, tick: number): { x: number; y: number } {
    const a = this.systems[f.from];
    const b = this.systems[f.to];
    const u = progress(this.record.lane(f.from, f.to), (tick - f.departTick) / (f.arriveTick - f.departTick));
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
  }

  /** Latest tick of system `i` whose light has arrived. Negative: none yet. */
  knownTick(i: number): number {
    return this.record.tick - this.delay[i];
  }

  /**
   * State of system `i` as last seen. Before the first light of the game
   * arrives this is the opening survey, taken at tick 0.
   */
  known(i: number): Garrison {
    return this.at(i, Math.max(0, this.knownTick(i)));
  }

  /** Standing order of system `i` as last seen. */
  knownPolicy(i: number): Policy | null {
    return this.record.history[i].policy[Math.max(0, this.knownTick(i))];
  }

  /** The standing order last sent to `i`, else the one seen in force there. */
  intendedPolicy(i: number): { policy: Policy | null; confirmed: boolean } {
    for (const o of this.pendingOrders().reverse())
      if (o.from === i && o.task.kind === "standing")
        return { policy: o.task.policy, confirmed: false };
    return { policy: this.knownPolicy(i), confirmed: true };
  }

  /** State at a past tick, or null when that light has not arrived. */
  past(i: number, tick: number): Garrison | null {
    if (tick < 0 || tick > Math.max(0, this.knownTick(i))) return null;
    return this.at(i, tick);
  }

  private at(i: number, t: number): Garrison {
    const h = this.record.history[i];
    return { owner: h.owner[t], human: h.human[t], swarm: h.swarm[t], other: h.other[t], razed: h.razed[t] };
  }

  /** Total strength at a tick old enough for the whole sector to be seen. */
  pastTotals(tick: number): Ships | null {
    if (tick < 0 || tick > Math.max(0, this.record.tick - this.maxDelay)) return null;
    const { human, swarm, other } = this.record.totals;
    return { human: human[tick], swarm: swarm[tick], other: other[tick] };
  }

  /** Orders whose execution, or failure, has not been seen yet. */
  pendingOrders(): Order[] {
    return this.record.orders.filter((o) => o.execTick > this.knownTick(o.from));
  }

  /** Events whose light has reached Command, oldest first by arrival. */
  events(): (SimEvent & { seenTick: number })[] {
    return this.record.events
      .map((e) => ({ ...e, seenTick: e.tick + this.delay[e.at] }))
      .filter((e) => e.seenTick <= this.record.tick)
      .sort((a, b) => a.seenTick - b.seenTick);
  }

  fleets(): ObservedFleet[] {
    const out: ObservedFleet[] = [];
    for (const f of [...this.record.fleets, ...this.record.landed]) {
      if (f.departTick > this.knownTick(f.from) || f.arriveTick <= this.knownTick(f.to)) continue;
      // Light left the fleet at t and got here now: t + distance(position(t), home) = now.
      // Slower than light, so the left side only grows and bisection works.
      let lo = f.departTick;
      let hi = Math.min(f.arriveTick, this.record.tick);
      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2;
        const p = this.position(f, mid);
        if (mid * DT + distance(p, this.systems[this.home]) > this.time) hi = mid;
        else lo = mid;
      }
      out.push({ ...f, ...this.position(f, lo), age: this.time - lo * DT });
    }
    return out;
  }

  /** No swarm left anywhere, seen from Command. */
  swarmExtinct(): boolean {
    return (
      this.systems.every((_, i) => this.known(i).owner !== SWARM && this.known(i).swarm <= 0) &&
      !this.fleets().some((f) => f.side === SWARM)
    );
  }

  /** Command has no light delay, so its own fall is known at once. */
  commandLost(): boolean {
    return this.known(this.home).owner !== HUMAN;
  }

  /**
   * Best guess from known information only: each system runs on from its last
   * seen state, fleets seen in flight arrive, orders already sent get carried
   * out. Nobody else is assumed to do anything they have not been seen doing.
   */
  project(horizonYears: number): Projection {
    const endTick = this.record.tick + Math.round(horizonYears / DT);
    const pending = this.pendingOrders();
    const key = `${endTick}/${pending.map((o) => o.id).join()}`;
    if (this.cache?.key === key) return this.cache.value;

    const n = this.systems.length;
    const start = this.systems.map((_, i) => Math.max(0, this.knownTick(i)));
    const state = this.systems.map((_, i) => this.known(i));
    const policies = this.systems.map((_, i) => this.knownPolicy(i));
    const series: History[] = state.map((g, i) => ({
      owner: [g.owner], human: [g.human], swarm: [g.swarm], other: [g.other], razed: [g.razed], policy: [policies[i]],
    }));
    const fleets: Projection["fleets"] = this.fleets()
      .map(({ x: _x, y: _y, age: _age, ...f }) => ({ ...f, observed: true }));
    const arrivals = new Map<number, Fleet[]>();
    const expect = (f: Fleet) => {
      const list = arrivals.get(f.arriveTick);
      if (list) list.push(f);
      else arrivals.set(f.arriveTick, [f]);
    };
    fleets.forEach(expect);
    let guessId = 0;
    const depart = (from: number, stops: number[], ships: number, t: number, side: Player = HUMAN) => {
      const [to, ...onward] = stops;
      const f = {
        id: --guessId, side, from, to, onward, ships, departTick: t,
        arriveTick: t + this.legTicks(from, to),
        observed: false,
      };
      fleets.push(f);
      expect(f);
    };

    const due = new Map<number, Order[]>();
    for (const o of pending) due.set(o.execTick, [...(due.get(o.execTick) ?? []), o]);

    const { allied, home, rival } = this;
    const first = Math.min(...start);
    for (let t = first + 1; t <= endTick; t++) {
      const landing = arrivals.get(t);
      for (let i = 0; i < n; i++) {
        if (t <= start[i]) continue;
        const g = state[i];
        advance(g, this.systems[i], this.record.powers, t, allied);
        if (landing?.some((f) => f.to === i))
          for (const f of land(g, landing.filter((f) => f.to === i), allied))
            depart(i, f.onward, f.ships, t, f.side as Player);
        settle(g, allied, i === home ? HUMAN : i === rival ? OTHER : undefined);
        if (!friendly(g.owner, HUMAN, allied)) policies[i] = null;
      }
      for (const o of due.get(t) ?? []) {
        const g = state[o.from];
        if (!friendly(g.owner, HUMAN, allied)) continue;
        if (o.task.kind === "standing") {
          policies[o.from] = o.task.policy;
          continue;
        }
        if (o.task.kind === "raze") {
          if (g.owner === HUMAN) raze(g, t);
          continue;
        }
        const ships = detachment(g.human, o.task.fraction);
        if (ships < 1) continue;
        g.human -= ships;
        depart(o.from, legs(o.task), ships, t);
      }
      for (let i = 0; i < n; i++) {
        if (t <= start[i]) continue;
        const ships = surplus(state[i], this.systems[i], policies[i], HUMAN, allied);
        if (!ships) continue;
        state[i].human -= ships;
        depart(i, legs(policies[i]!), ships, t);
      }
      for (let i = 0; i < n; i++) {
        if (t <= start[i]) continue;
        const s = series[i];
        const g = state[i];
        s.owner.push(g.owner);
        s.human.push(g.human);
        s.swarm.push(g.swarm);
        s.other.push(g.other);
        s.razed.push(g.razed);
        s.policy.push(policies[i]);
      }
    }

    // Fleets seen to land within the window were in flight for part of it.
    const flown: Fleet[] = this.record.landed.filter((f) => f.arriveTick <= this.knownTick(f.to));
    flown.push(...fleets);
    const zeros = () => new Array<number>(endTick - first + 1).fill(0);
    const totals = { start: first, human: zeros(), swarm: zeros(), other: zeros() };
    // One system at a time, then one fleet at a time: much faster than tick by tick.
    for (let i = 0; i < n; i++) {
      const past = this.record.history[i];
      const next = series[i];
      for (let t = first; t < start[i]; t++) {
        totals.human[t - first] += past.human[t];
        totals.swarm[t - first] += past.swarm[t];
        totals.other[t - first] += past.other[t];
      }
      for (let t = start[i]; t <= endTick; t++) {
        totals.human[t - first] += next.human[t - start[i]];
        totals.swarm[t - first] += next.swarm[t - start[i]];
        totals.other[t - first] += next.other[t - start[i]];
      }
    }
    for (const f of flown) {
      const sum = totals[SHIPS[f.side]];
      const end = Math.min(f.arriveTick - 1, endTick);
      for (let t = Math.max(first, f.departTick); t <= end; t++) sum[t - first] += f.ships;
    }
    const value = { start, series, fleets, totals, endTick };
    this.cache = { key, value };
    return value;
  }

  /** Projected state of a system at a tick at or after its last seen one. */
  expected(p: Projection, i: number, tick: number): Garrison {
    const s = p.series[i];
    const k = Math.min(Math.max(0, tick - p.start[i]), s.owner.length - 1);
    return { owner: s.owner[k], human: s.human[k], swarm: s.swarm[k], other: s.other[k], razed: s.razed[k] };
  }

  /** Whether an order sent now is expected to find a system of ours, or ships of ours at a friend's. */
  commandable(p: Projection, i: number): boolean {
    const ours = (g: Garrison) => g.owner === HUMAN || (g.human >= 1 && friendly(g.owner, HUMAN, this.allied));
    return ours(this.known(i)) || ours(this.expected(p, i, this.tick + this.delay[i]));
  }

  /** The fastest trip between two systems. */
  route(from: number, to: number): Trip {
    const via: number[] = [];
    const cost = (at: number, next: number) => this.record.lane(at, next).cost + this.costs[next][to];
    let at = from;
    while (at !== to) {
      at = this.systems[at].near.reduce((a, b) => (cost(at, b) < cost(at, a) ? b : a));
      if (at !== to) via.push(at);
    }
    return { to, via };
  }

  private legTicks(from: number, to: number): number {
    return travelTicks(this.record.lane(from, to).cost, RULES.humanSpeed);
  }

  send(from: number, trip: Trip | number, fraction: number): Order | null {
    return this.issue(from, { kind: "send", ...(typeof trip === "number" ? { to: trip } : trip), fraction });
  }

  issue(from: number, task: Task): Order | null {
    return this.record.issue(from, task);
  }

  /** Timeline of an order sent now, in years from now. `stops` has the arrival at each system. */
  schedule(from: number, trip: Trip | number) {
    const exec = Math.max(1, this.delay[from]);
    let at = from;
    let arrive = exec;
    let lost = 0;
    const stops = (typeof trip === "number" ? [trip] : legs(trip)).map((id) => {
      arrive += this.legTicks(at, id);
      const lane = this.record.lane(at, id);
      if (id !== at) lost += (lane.cost - lane.length) / RULES.humanSpeed;
      at = id;
      return { id, tick: this.record.tick + arrive };
    });
    return {
      exec: exec * DT,
      arrive: arrive * DT,
      confirm: (arrive + this.delay[at]) * DT,
      arriveTick: this.record.tick + arrive,
      /** Years that nebulas add. */
      lost,
      stops,
    };
  }
}
