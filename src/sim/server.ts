import { delays, lastKnown, pack, type Outcome, type Request, type Settings, type Update, type Welcome } from "./protocol";
import { DT } from "./rules";
import { Sim } from "./sim";
import { CommandView } from "./view";

/** Runs a match, and tells the player only what their Command can see. */
export class Server {
  readonly sim: Sim;
  private readonly view: CommandView;
  private readonly delay: number[];
  private readonly maxDelay: number;
  private speed = 0;
  /** Years passed since the last tick. */
  private fraction = 0;
  private outcome: Outcome | null = null;
  private serial = 0;
  /** Last command carried out. */
  private ack = 0;
  /** Last tick the client has confirmed. */
  private have = -1;

  constructor(private readonly settings: Settings) {
    const { seed, powers, topology, size, nebulas } = settings;
    this.sim = new Sim(seed, powers, topology, size, nebulas);
    this.view = new CommandView(this.sim);
    this.delay = delays(this.sim.systems);
    this.maxDelay = Math.max(...this.delay);
  }

  welcome(): Welcome {
    const { systems, home, nebulas } = this.sim;
    return { settings: this.settings, systems, home, nebulas };
  }

  receive(request: Request): void {
    this.have = Math.min(request.have, this.sim.tick);
    for (const { seq, action } of request.commands) {
      if (seq !== this.ack + 1) continue;
      this.ack = seq;
      if (this.outcome) continue;
      if (action.kind === "speed") this.speed = action.speed;
      else this.sim.issue(action.from, action.task);
    }
  }

  /** Lets time pass, in seconds. */
  advance(seconds: number): void {
    if (this.outcome) return;
    this.fraction += seconds * this.speed;
    while (this.fraction >= DT && !this.outcome) {
      this.fraction -= DT;
      this.sim.step();
      if (this.view.commandLost()) this.outcome = "lost";
      else if (this.view.swarmExtinct()) this.outcome = "won";
    }
  }

  update(): Update {
    const { sim, have: since, delay, maxDelay } = this;
    const { tick } = sim;
    const first = lastKnown(since, maxDelay) + 1;
    const last = lastKnown(tick, maxDelay);
    return {
      serial: ++this.serial, tick, fraction: this.fraction, speed: this.speed, outcome: this.outcome, ack: this.ack,
      fleets: [...sim.fleets, ...sim.landed]
        .filter((f) => f.departTick <= tick - delay[f.from] && f.arriveTick > tick - maxDelay),
      orders: this.view.pendingOrders(),
      since,
      history: sim.history.map((h, i) => {
        const a = lastKnown(since, delay[i]) + 1;
        const b = lastKnown(tick, delay[i]);
        return {
          owner: pack(h.owner, a, b), human: pack(h.human, a, b), swarm: pack(h.swarm, a, b),
          razed: pack(h.razed, a, b), policy: pack(h.policy, a, b),
        };
      }),
      totals: { human: pack(sim.totals.human, first, last), swarm: pack(sim.totals.swarm, first, last) },
      events: this.newEvents(since),
    };
  }

  /** Events whose light arrived after a tick. */
  private newEvents(since: number) {
    const { events, tick } = this.sim;
    let start = events.length;
    while (start > 0 && events[start - 1].tick + this.maxDelay > since) start--;
    return events.slice(start).filter((e) => {
      const seen = e.tick + this.delay[e.at];
      return seen > since && seen <= tick;
    });
  }
}
