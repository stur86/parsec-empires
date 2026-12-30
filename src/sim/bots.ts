/**
 * Stand-in players for balancing. They use CommandView only, so they suffer
 * the same light delay as a person does.
 */
import { distance } from "./map";
import { DT, friendly, HUMAN, NEUTRAL, SWARM, type Garrison, type Owner, type Trip } from "./rules";
import type { CommandView } from "./view";

export type Bot = (view: CommandView) => void;

export const passive: Bot = () => {};

/** Reacts to the picture on screen as if it were current, one hop at a time. */
export const naive: Bot = (v) => {
  const busy = new Set(v.pendingOrders().map((o) => o.from));
  for (const s of v.systems) {
    const g = v.known(s.id);
    if (g.owner !== HUMAN || g.swarm > 0 || g.human < s.capacity * 0.5 || busy.has(s.id)) continue;
    const empty = s.near.find((n) => v.known(n).owner === NEUTRAL);
    if (empty !== undefined) {
      v.send(s.id, empty, 0.5);
      continue;
    }
    const prey = s.near
      .filter((n) => v.known(n).owner === SWARM && v.known(n).swarm < g.human * 0.75)
      .sort((a, b) => v.known(a).swarm - v.known(b).swarm)[0];
    if (prey !== undefined) v.send(s.id, prey, 0.75);
  }
};

/** Plans on projections: rescues, concentrates, and moves reserves forward, with or without routes and razing. */
const plan = (routes: boolean, razing: boolean): Bot => (v) => {
  const p = v.project(45);
  // The swarm, and a player who is not an ally.
  const hostile = (o: Owner) => o !== NEUTRAL && !friendly(o, HUMAN, v.allied);
  const foes = (g: Garrison) => g.swarm + (v.allied ? 0 : g.other);
  const pendingFrom = new Set(v.pendingOrders().map((o) => o.from));
  const inbound = (to: number) =>
    p.fleets.some((f) => f.side === HUMAN && f.to === to && f.arriveTick > v.tick);
  const execTick = (i: number) => v.tick + Math.round(v.systems[i].dist / DT);
  const ready = v.systems.filter(
    (s) => v.commandable(p, s.id) && !pendingFrom.has(s.id) && foes(v.known(s.id)) <= 0,
  );
  const used = new Set<number>();
  const strength = (i: number) => v.expected(p, i, execTick(i)).human;
  const send = (from: number, to: number, fraction: number) => {
    used.add(from);
    v.send(from, to, Math.min(1, fraction));
  };

  // Which of ours are projected to fall? Help only if it can arrive in time.
  for (const s of v.systems) {
    if (v.known(s.id).owner !== HUMAN) continue;
    const fall = p.series[s.id].owner.findIndex(hostile);
    if (fall < 0) continue;
    const deadline = p.start[s.id] + fall;
    let helped = false;
    for (const n of s.near) {
      if (used.has(n) || !ready.some((r) => r.id === n)) continue;
      if (v.schedule(n, s.id).arriveTick >= deadline) continue;
      send(n, s.id, 0.7);
      helped = true;
    }
    if (razing && !helped && s.id !== v.home && ready.includes(s) && execTick(s.id) < deadline &&
      v.expected(p, s.id, deadline).razed <= deadline) {
      used.add(s.id);
      v.issue(s.id, { kind: "raze" });
    }
  }

  // Free land first, with the smallest useful party.
  const claims = new Set<number>();
  for (const s of ready) {
    if (used.has(s.id) || strength(s.id) < 12) continue;
    const goal = s.near
      .filter((n) => !claims.has(n) && !inbound(n))
      .filter((n) => v.expected(p, n, v.schedule(s.id, n).arriveTick).owner === NEUTRAL)
      .sort((a, b) => v.systems[b].capacity - v.systems[a].capacity)[0];
    if (goal === undefined) continue;
    claims.add(goal);
    send(s.id, goal, 0.4);
  }

  // Attack where the neighbours together clearly outnumber the projection.
  const targets = v.systems
    .filter((s) => hostile(v.known(s.id).owner) && !inbound(s.id))
    .map((s) => {
      const from = s.near.filter((n) => !used.has(n) && ready.some((r) => r.id === n));
      const force = from.reduce((sum, n) => sum + strength(n) * 0.8, 0);
      const latest = Math.max(0, ...from.map((n) => v.schedule(n, s.id).arriveTick));
      const defence = foes(v.expected(p, s.id, latest));
      return { id: s.id, from, force, defence };
    })
    .filter((t) => t.from.length && t.force > t.defence * 1.5 + 10)
    .sort((a, b) => b.force / (b.defence + 10) - a.force / (a.defence + 10));
  for (const t of targets) {
    const from = t.from.filter((n) => !used.has(n));
    if (from.reduce((sum, n) => sum + strength(n) * 0.8, 0) <= t.defence * 1.5 + 10) continue;
    for (const n of from) send(n, t.id, 0.8);
  }

  // Full rear systems pass their surplus towards the front.
  const front = v.systems.filter(
    (s) => v.known(s.id).owner === HUMAN && s.near.some((n) => hostile(v.known(n).owner)),
  );
  if (!front.length) return;
  const toFront = (i: number) => Math.min(...front.map((f) => distance(f, v.systems[i])));
  for (const s of ready) {
    if (used.has(s.id) || front.includes(s) || strength(s.id) < s.capacity * 0.9) continue;
    if (routes) {
      const trips = front.map((f) => v.route(s.id, f.id));
      const arrival = (t: Trip) => v.schedule(s.id, t).arriveTick;
      const trip = trips.reduce((a, b) => (arrival(b) < arrival(a) ? b : a));
      used.add(s.id);
      v.send(s.id, trip, 0.6);
      continue;
    }
    const next = s.near
      .filter((n) => v.known(n).owner === HUMAN)
      .sort((a, b) => toFront(a) - toFront(b))[0];
    if (next !== undefined && toFront(next) < toFront(s.id)) send(s.id, next, 0.6);
  }
};

export const strategist = plan(false, false);
export const router = plan(true, false);
export const razer = plan(true, true);

/** The same plans from someone who only looks in every few years. */
export const casual: Bot = (v) => {
  if (Math.round(v.time) % 5 === 0) strategist(v);
};
