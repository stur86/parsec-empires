import { delays, lastKnown, pack, type Outcome, type Request, type Settings, type Update, type Welcome } from "./protocol";
import { DT, HUMAN, type Player } from "./rules";
import { Seat } from "./seat";
import { Sim } from "./sim";
import { CommandView } from "./view";

/** The fastest that a match can go, in years per second. */
const TOP_SPEED = 2.5;

/** One player's place at the server: tells them only what their Command can see. */
export class Session {
  readonly seat: Seat;
  readonly view: CommandView;
  private readonly delay: number[];
  private readonly maxDelay: number;
  private serial = 0;
  /** Last command carried out. */
  private ack = 0;
  /** Last tick the client has confirmed. */
  private have = -1;

  constructor(private readonly server: Server, readonly side: Player) {
    this.seat = new Seat(server.sim, side);
    this.view = new CommandView(this.seat);
    this.delay = delays(this.seat.systems);
    this.maxDelay = Math.max(...this.delay);
  }

  welcome(): Welcome {
    const { systems, home, rival, nebulas } = this.seat;
    return { settings: this.server.settings, systems: [...systems], home, rival, nebulas };
  }

  receive(request: Request): void {
    this.have = Math.min(request.have, this.seat.tick);
    for (const { seq, action } of request.commands) {
      if (seq !== this.ack + 1) continue;
      this.ack = seq;
      if (this.server.over) continue;
      if (action.kind === "speed") this.server.setSpeed(action.speed, this.side);
      else this.seat.issue(action.from, action.task);
    }
  }

  update(): Update {
    const { seat, have: since, delay, maxDelay } = this;
    const { tick, totals } = seat;
    const { fraction, speed } = this.server;
    const first = lastKnown(since, maxDelay) + 1;
    const last = lastKnown(tick, maxDelay);
    return {
      serial: ++this.serial, tick, fraction, speed, outcome: this.server.outcome(this.side), ack: this.ack,
      fleets: [...seat.fleets, ...seat.landed]
        .filter((f) => f.departTick <= tick - delay[f.from] && f.arriveTick > tick - maxDelay),
      orders: this.view.pendingOrders(),
      since,
      history: seat.history.map((h, i) => {
        const a = lastKnown(since, delay[i]) + 1;
        const b = lastKnown(tick, delay[i]);
        return {
          owner: pack(h.owner, a, b), human: pack(h.human, a, b), swarm: pack(h.swarm, a, b),
          other: pack(h.other, a, b), razed: pack(h.razed, a, b), policy: pack(h.policy, a, b),
        };
      }),
      totals: {
        human: pack(totals.human, first, last), swarm: pack(totals.swarm, first, last),
        other: pack(totals.other, first, last),
      },
      events: this.newEvents(since),
    };
  }

  /** Events whose light arrived after a tick. */
  private newEvents(since: number) {
    const { events, tick } = this.server.sim;
    let start = events.length;
    while (start > 0 && events[start - 1].tick + this.maxDelay > since) start--;
    return events.slice(start).flatMap((e) => {
      const seen = e.tick + this.delay[e.at];
      return (seen > since && seen <= tick && this.seat.event(e)) || [];
    });
  }
}

/** Runs a match and its clock. */
export class Server {
  readonly sim: Sim;
  /** One per player. The first one hosts. */
  readonly sessions: Session[];
  speed = 0;
  /** What the clock goes back to when the second player resumes. */
  private resume = 0.5;
  /** Years passed since the last tick. */
  fraction = 0;
  /** Null while the match goes on. More than one winner in coop, and none if both fall at once. */
  private winners: Player[] | null = null;

  constructor(readonly settings: Settings) {
    const { seed, powers, topology, size, nebulas, mode, swarm } = settings;
    this.sim = new Sim(seed, powers, topology, size, nebulas, mode, swarm);
    this.sessions = this.sim.players.map((side) => new Session(this, side));
  }

  get over(): boolean {
    return this.winners !== null;
  }

  outcome(side: Player): Outcome | null {
    return this.winners && (this.winners.includes(side) ? "won" : "lost");
  }

  /** The host sets any speed. The second player pauses and resumes. */
  setSpeed(speed: number, side: Player): void {
    if (!(speed >= 0 && speed <= TOP_SPEED)) return;
    if (speed > 0 && side === HUMAN) this.resume = speed;
    this.speed = speed > 0 ? this.resume : 0;
  }

  /** Lets time pass, in seconds. */
  advance(seconds: number): void {
    if (this.over) return;
    this.fraction += seconds * this.speed;
    while (this.fraction >= DT && !this.over) {
      this.fraction -= DT;
      this.sim.step();
      this.winners = this.judge();
    }
  }

  /** A player whose Command falls has lost, and so does an ally. The swarm is beaten once a player sees it gone. */
  private judge(): Player[] | null {
    const { players, mode, state } = this.sim;
    const standing = players.filter((side) => state[this.sim.homeOf(side)].owner === side);
    if (standing.length < players.length) return mode === "pvp" ? standing : [];
    if (mode !== "pvp" && this.sessions.some((s) => s.view.swarmExtinct())) return [...players];
    return null;
  }
}
