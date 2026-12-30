import { distance, type StarSystem } from "./map";
import { friendly, HUMAN, OTHER, SWARM, type Owner, type Player } from "./rules";
import type { Fleet, History, Order, Sim, SimEvent, Task } from "./sim";
import type { Source } from "./view";

/** Swaps the players. */
const FLIP = [0, OTHER, SWARM, HUMAN] as const;

/**
 * The match as one player has it: themselves as HUMAN, distances from their own Command, and nothing of what
 * only the other one knows. Still without light delay, which is up to the view.
 */
export class Seat implements Source {
  readonly systems: readonly StarSystem[];
  readonly home: number;
  readonly rival: number | null;
  private readonly flipped: boolean;
  private readonly swapped: History[] = [];

  constructor(private readonly sim: Sim, readonly side: Player) {
    this.flipped = side === OTHER;
    this.home = sim.homeOf(side);
    this.rival = this.flipped ? sim.home : sim.rival;
    this.systems = this.flipped
      ? sim.systems.map((s) => ({ ...s, dist: distance(s, sim.systems[this.home]) })) : sim.systems;
    if (this.flipped)
      this.swapped = sim.history.map((h) =>
        ({ owner: [], human: h.other, other: h.human, swarm: h.swarm, razed: h.razed, policy: h.otherPolicy }));
  }

  get nebulas() { return this.sim.nebulas; }
  get powers() { return this.sim.powers; }
  get allied() { return this.sim.allied; }
  get tick() { return this.sim.tick; }
  get lane() { return this.sim.lane; }

  get history(): readonly History[] {
    if (!this.flipped) return this.sim.history;
    // Only the owners need a copy, which catches up here.
    if (this.swapped[0].owner.length <= this.sim.tick)
      this.sim.history.forEach(({ owner }, i) => {
        const mine = this.swapped[i].owner;
        while (mine.length < owner.length) mine.push(FLIP[owner[mine.length]]);
      });
    return this.swapped;
  }

  get totals() {
    const { human, swarm, other } = this.sim.totals;
    return this.flipped ? { human: other, swarm, other: human } : this.sim.totals;
  }

  private own(side: Owner): boolean {
    return friendly(side, this.side, this.sim.allied);
  }

  /** A rival's fleet shows where it is headed now, but not where it goes from there. */
  private readonly fleet = (f: Fleet): Fleet =>
    f.side === SWARM || (!this.flipped && this.own(f.side)) ? f
    : { ...f, side: this.flipped ? FLIP[f.side] as Player : f.side, onward: this.own(f.side) ? f.onward : [] };

  get fleets(): Fleet[] { return this.sim.fleets.map(this.fleet); }
  get landed(): Fleet[] { return this.sim.landed.map(this.fleet); }

  get orders(): Order[] {
    const own = this.sim.orders.filter((o) => o.side === this.side);
    return this.flipped ? own.map((o) => ({ ...o, side: HUMAN })) : own;
  }

  /** Null for what only the other player gets to know. */
  readonly event = (e: SimEvent): SimEvent | null => {
    if (e.side === undefined) return e;
    const mine = e.side === this.side;
    if (!mine && ["halted", "order-failed", "relay", "standing"].includes(e.kind)) return null;
    const seen = { ...e };
    if (this.flipped) {
      seen.side = FLIP[e.side] as SimEvent["side"];
      if (e.before !== undefined) seen.before = FLIP[e.before];
    }
    if (e.side !== SWARM && !this.own(e.side)) seen.to = e.next;
    delete seen.next;
    return seen;
  };

  get events(): SimEvent[] {
    return this.sim.events.flatMap((e) => this.event(e) ?? []);
  }

  issue(from: number, task: Task): Order | null {
    return this.sim.issue(from, task, this.side);
  }
}
