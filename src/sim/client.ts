import { laneTable, type Lane, type Lobe } from "./nebula";
import type { StarSystem } from "./map";
import { delays, lastKnown, unpack, type Action, type Outcome, type Request, type Settings, type Update, type Welcome } from "./protocol";
import { HUMAN, type SwarmPowers } from "./rules";
import { orderTicks, validOrder, type Fleet, type History, type Order, type SimEvent, type Task } from "./sim";
import type { Source } from "./view";

/** One player's record of the match, put together from the server's updates alone. */
export class Client implements Source {
  readonly settings: Settings;
  readonly powers: SwarmPowers;
  readonly systems: readonly StarSystem[];
  readonly home: number;
  readonly rival: number | null;
  readonly allied: boolean;
  readonly nebulas: readonly Lobe[];
  readonly lane: (from: number, to: number) => Lane;
  readonly history: History[];
  readonly totals = { human: [] as number[], swarm: [] as number[], other: [] as number[] };
  readonly events: SimEvent[] = [];
  /** -1 until the first update. */
  tick = -1;
  /** Years passed since that tick. */
  fraction = 0;
  fleets: Fleet[] = [];
  landed: Fleet[] = [];
  outcome: Outcome | null = null;
  private confirmed: Order[] = [];
  private confirmedSpeed = 0;
  /** Not confirmed by the server yet. Orders appear as we expect them to be carried out. */
  private pending: { seq: number; action: Action; order?: Order }[] = [];
  private seq = 0;
  private serial = 0;
  private readonly delay: number[];

  constructor({ settings, systems, home, rival, nebulas }: Welcome) {
    this.settings = settings;
    this.powers = settings.powers;
    this.systems = systems;
    this.home = home;
    this.rival = rival;
    this.allied = settings.mode === "coop";
    this.nebulas = nebulas;
    this.lane = laneTable(systems, nebulas);
    this.delay = delays(systems);
    this.history = systems.map(() => ({ owner: [], human: [], swarm: [], other: [], razed: [], policy: [] }));
  }

  get orders(): Order[] {
    return [...this.confirmed, ...this.pending.flatMap((c) => c.order ?? [])];
  }

  /** As last chosen here, or else as the server says. */
  get speed(): number {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const { action } = this.pending[i];
      if (action.kind === "speed") return action.speed;
    }
    return this.confirmedSpeed;
  }

  setSpeed(speed: number): void {
    if (speed !== this.speed) this.command({ kind: "speed", speed });
  }

  issue(from: number, task: Task): Order | null {
    if (!validOrder(this, from, task)) return null;
    const { tick } = this;
    // Negative numbers are never used by the server.
    const order: Order = {
      id: -(this.seq + 1), side: HUMAN, from, task, issueTick: tick,
      execTick: tick + orderTicks(this.systems[from].dist),
    };
    this.command({ kind: "order", from, task }, order);
    return order;
  }

  private command(action: Action, order?: Order): void {
    this.pending.push({ seq: ++this.seq, action, order });
  }

  /** To send again and again: it repeats everything the server has not confirmed. */
  request(): Request {
    return { have: this.tick, commands: this.pending.map(({ seq, action }) => ({ seq, action })) };
  }

  receive(u: Update): void {
    // Old news, or the continuation of something we do not have. The next one will do.
    if (u.serial <= this.serial || u.since > this.tick) return;
    this.serial = u.serial;
    const extend = <T>(values: T[], runs: [T, number][], start: number) => unpack(runs, values.length - start, values);
    u.history.forEach((runs, i) => {
      const h = this.history[i];
      const start = lastKnown(u.since, this.delay[i]) + 1;
      extend(h.owner, runs.owner, start);
      extend(h.human, runs.human, start);
      extend(h.swarm, runs.swarm, start);
      extend(h.other, runs.other, start);
      extend(h.razed, runs.razed, start);
      extend(h.policy, runs.policy, start);
    });
    const start = lastKnown(u.since, Math.max(...this.delay)) + 1;
    extend(this.totals.human, u.totals.human, start);
    extend(this.totals.swarm, u.totals.swarm, start);
    extend(this.totals.other, u.totals.other, start);
    this.events.push(...u.events.filter((e) => e.tick + this.delay[e.at] > this.tick));
    this.tick = u.tick;
    this.fraction = u.fraction;
    this.fleets = u.fleets.filter((f) => f.arriveTick > u.tick);
    this.landed = u.fleets.filter((f) => f.arriveTick <= u.tick);
    this.outcome = u.outcome;
    this.confirmed = u.orders;
    this.confirmedSpeed = u.speed;
    this.pending = this.pending.filter((c) => c.seq > u.ack);
  }
}
