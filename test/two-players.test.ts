import { describe, expect, test } from "bun:test";
import { strategist } from "../src/sim/bots";
import { Client } from "../src/sim/client";
import { distance, generateMap } from "../src/sim/map";
import { depth, generateNebulas } from "../src/sim/nebula";
import { MATCH_SPEED, type Settings } from "../src/sim/protocol";
import {
  advance, DIFFICULTIES, DT, HUMAN, land, NEUTRAL, OTHER, settle, SWARM, TOPOLOGIES, type Garrison, type Mode,
} from "../src/sim/rules";
import { Seat } from "../src/sim/seat";
import { Server } from "../src/sim/server";
import { Sim } from "../src/sim/sim";
import { CommandView } from "../src/sim/view";

const eco = { capacity: 40, rate: 2 };
const place = (g: Partial<Garrison>): Garrison => ({ owner: NEUTRAL, human: 0, swarm: 0, other: 0, razed: 0, ...g });
const tick = (g: Garrison, allied: boolean) => (advance(g, eco, DIFFICULTIES.normal, 1, allied), g);
const duel = (seed: number, swarm = false) =>
  new Sim(seed, DIFFICULTIES.normal, "disc", "standard", "none", "pvp", swarm);
const team = (seed: number) => new Sim(seed, DIFFICULTIES.normal, "disc", "standard", "none", "coop");
const run = (sim: Sim, years: number) => {
  for (let i = 0; i < Math.round(years / DT); i++) sim.step();
};
const settings = (mode: Mode, swarm = true): Settings =>
  ({ seed: 6, powers: DIFFICULTIES.normal, topology: "disc", size: "standard", nebulas: "few", mode, swarm });

describe("battles", () => {
  test("between players go like those against the swarm", () => {
    const a = tick(place({ owner: OTHER, human: 50, other: 30 }), false);
    const b = tick(place({ owner: SWARM, human: 50, swarm: 30 }), false);
    expect([a.human, a.other]).toEqual([b.human, b.swarm]);
  });

  test("allies lose together what one side of their size would", () => {
    const g = place({ owner: SWARM, human: 30, other: 20, swarm: 45 });
    const one = place({ owner: SWARM, human: 50, swarm: 45 });
    for (let i = 0; i < 200; i++) {
      tick(g, true);
      tick(one, true);
      expect(g.human + g.other).toBeCloseTo(one.human, 6);
      expect(g.swarm).toBeCloseTo(one.swarm, 6);
      if (g.other > 1) expect(g.human / g.other).toBeCloseTo(1.5, 6);
    }
  });

  test("with three sides, each splits its fire", () => {
    const g = tick(place({ owner: SWARM, human: 40, other: 40, swarm: 40 }), false);
    expect(g.human).toBeCloseTo(g.swarm, 9);
    expect(g.human).toBeCloseTo(g.other, 9);
    // Two enemies, but only half of the fire of each.
    expect(g.human).toBeCloseTo(tick(place({ owner: SWARM, human: 40, swarm: 40 }), false).human, 9);
  });

  test("allies do not fight each other, and rivals do", () => {
    expect(tick(place({ owner: HUMAN, human: 50, other: 30 }), true).other).toBe(30);
    expect(tick(place({ owner: HUMAN, human: 50, other: 30 }), false).other).toBeLessThan(30);
  });
});

describe("ownership", () => {
  const owner = (g: Partial<Garrison>, allied: boolean, home?: typeof HUMAN | typeof OTHER) => {
    const all = place(g);
    settle(all, allied, home);
    return all.owner;
  };
  test("goes to the ally with more ships, and stays on a tie", () => {
    expect(owner({ owner: HUMAN, human: 10, other: 11 }, true)).toBe(OTHER);
    expect(owner({ owner: OTHER, human: 11, other: 10 }, true)).toBe(HUMAN);
    for (const o of [HUMAN, OTHER] as const) expect(owner({ owner: o, human: 10, other: 10 }, true)).toBe(o);
  });
  test("of a Command never passes to an ally", () => {
    expect(owner({ owner: HUMAN, human: 0, other: 90 }, true, HUMAN)).toBe(HUMAN);
    expect(owner({ owner: HUMAN, human: 0, swarm: 5 }, true, HUMAN)).toBe(SWARM);
  });
  test("does not change during a battle", () => {
    expect(owner({ owner: HUMAN, human: 1, other: 90 }, false)).toBe(HUMAN);
    expect(owner({ owner: SWARM, human: 90, swarm: 1 }, true)).toBe(SWARM);
  });
});

test("fleets fly on past an ally, and stop to fight a rival", () => {
  const fleet = { side: HUMAN, ships: 10, onward: [3] } as const;
  const at = () => place({ owner: OTHER, other: 20 });
  expect(land(at(), [{ ...fleet, onward: [3] }], true)).toHaveLength(1);
  const g = at();
  expect(land(g, [{ ...fleet, onward: [3] }], false)).toHaveLength(0);
  expect(g.human).toBe(10);
});

describe("maps", () => {
  test.each([...TOPOLOGIES])("for a duel are the same for both players, %s", (topology) => {
    for (let seed = 1; seed < 8; seed++)
      for (const nests of [0, 1, 2, 3]) {
        const map = generateMap(seed, nests, topology, "standard", "pvp");
        const { systems, home, rival, mirror } = map;
        expect(nests).toBe(map.nests.length);
        const twin = systems.map((s) => systems.find((o) => distance(o, mirror!(s)) < 1e-6)!);
        expect(twin[home].id).toBe(rival!);
        for (const s of systems) {
          expect(twin[s.id].capacity).toBe(s.capacity);
          expect(new Set(s.near.map((n) => twin[n].id))).toEqual(new Set(twin[s.id].near));
          expect(map.nests.includes(s.id)).toBe(map.nests.includes(twin[s.id].id));
        }
        for (const p of systems)
          expect(depth(generateNebulas(seed, map, "many"), p)).toBeCloseTo(depth(generateNebulas(seed, map, "many"), mirror!(p)), 6);
      }
  });

  test("for coop are those for one player, with a second Command close by", () => {
    for (const topology of TOPOLOGIES)
      for (let seed = 1; seed < 8; seed++) {
        const solo = generateMap(seed, 2, topology);
        const { systems, home, rival, nests } = generateMap(seed, 2, topology, "standard", "coop");
        expect(systems.map((s) => [s.x, s.y])).toEqual(solo.systems.map((s) => [s.x, s.y]));
        expect(systems[home].near).toContain(rival!);
        expect(systems[rival!].capacity).toBe(systems[home].capacity);
        expect(nests).not.toContain(rival!);
      }
  });
});

describe("a duel", () => {
  test("stays even when both players do the same", () => {
    const sim = duel(3);
    // Pairs come first, each system next to its twin.
    const twin = (i: number) => {
      const j = i ^ 1;
      return j < sim.systems.length && sim.systems[i].capacity === sim.systems[j].capacity &&
        Math.abs(distance(sim.systems[i], sim.systems[0]) - distance(sim.systems[j], sim.systems[1])) < 1e-6 ? j : i;
    };
    for (let y = 0; y < 60; y++) {
      const to = sim.systems[0].near[y % sim.systems[0].near.length];
      sim.issue(0, { kind: "send", to, fraction: 0.5 }, HUMAN);
      sim.issue(1, { kind: "send", to: twin(to), fraction: 0.5 }, OTHER);
      run(sim, 1);
      const [a, b] = [sim.totals.human, sim.totals.other].map((t) => t[sim.tick]);
      expect(a).toBeCloseTo(b, 6);
    }
    expect(sim.totals.human[sim.tick]).toBeGreaterThan(150);
  });

  test("has nests in the middle that favour neither player", () => {
    let first = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const { systems, nests } = generateMap(seed, 1, "disc", "standard", "pvp");
      const { near } = systems[nests[0]];
      const k = near.findIndex((n, i) => near[i + 1] === (n ^ 1));
      if (near[k] % 2 === 0) first++;
    }
    expect(first).toBeGreaterThan(18);
    expect(first).toBeLessThan(42);
  });

  test("is won by taking the other Command", () => {
    const server = new Server(settings("pvp", false));
    const { sim } = server;
    expect(sim.state.some((g) => g.owner === SWARM)).toBe(false);
    server.setSpeed(1);
    server.advance(10);
    expect(server.over).toBe(false);
    sim.state[sim.rival!] = place({ owner: OTHER, human: 40 });
    server.advance(1);
    expect(server.sessions.map((s) => s.update().outcome)).toEqual(["won", "lost"]);
  });

  test("tells a player nothing of the other's orders", () => {
    const sim = duel(4);
    const trip = new CommandView(new Seat(sim, OTHER)).route(sim.rival!, 0);
    expect(trip.via!.length).toBeGreaterThan(0);
    sim.issue(sim.rival!, { kind: "send", ...trip, fraction: 0.5 }, OTHER);
    sim.issue(sim.rival!, { kind: "standing", policy: { ...trip, keep: 0.5 } }, OTHER);
    run(sim, 2);
    const [mine, theirs] = [new Seat(sim, HUMAN), new Seat(sim, OTHER)];
    expect(theirs.fleets[0]).toMatchObject({ side: HUMAN, onward: trip.via!.slice(1).concat(trip.to) });
    expect(mine.fleets[0]).toMatchObject({ side: OTHER, to: trip.via![0], onward: [] });
    expect(mine.events).toEqual([{ kind: "launch", tick: 1, at: sim.rival!, side: OTHER, to: trip.via![0], ships: 25 }]);
    expect(theirs.events.map((e) => e.kind)).toEqual(["launch", "standing"]);
    expect(mine.history[sim.rival!].policy.every((p) => p === null)).toBe(true);
    expect(theirs.history[sim.rival!].policy[sim.tick]).not.toBeNull();
    expect(mine.orders).toHaveLength(0);
  });
});

describe("coop", () => {
  test("ends for both when one Command falls, or when the swarm is seen gone", () => {
    const lost = new Server(settings("coop"));
    lost.setSpeed(1);
    lost.sim.state[lost.sim.rival!] = place({ owner: OTHER, swarm: 40 });
    lost.advance(1);
    expect(lost.sessions.map((s) => s.update().outcome)).toEqual(["lost", "lost"]);
    const won = new Server(settings("coop"));
    won.setSpeed(1);
    won.sim.state.forEach((g, i) => g.owner === SWARM && (won.sim.state[i] = place({})));
    won.advance(80);
    expect(won.sessions.map((s) => s.update().outcome)).toEqual(["won", "won"]);
  });

  test("lets each player command only their own ships, also at a friend's", () => {
    const sim = team(5);
    sim.swarmActive = false;
    const to = sim.systems[0].near.find((n) => n !== sim.rival)!;
    sim.state[to] = place({ owner: HUMAN, human: 30, other: 10 });
    sim.issue(to, { kind: "send", to: 0, fraction: 1 }, OTHER);
    sim.issue(to, { kind: "raze" }, OTHER);
    run(sim, 12);
    expect(sim.events.find((e) => e.kind === "launch")).toMatchObject({ side: OTHER, ships: 10 });
    expect(sim.state[to].human).toBeGreaterThan(29);
    expect(sim.state[to].razed).toBe(0);
    expect(sim.state[0]).toMatchObject({ owner: HUMAN, other: 10 });
  });
});

test.each([["pvp"], ["coop"]] as const)("projections are exact while the others do nothing, %s", (mode) => {
  const sim = new Sim(11, { ...DIFFICULTIES.normal, nests: 2 }, "disc", "standard", "few", mode);
  sim.swarmActive = false;
  const view = new CommandView(new Seat(sim, OTHER));
  for (let y = 0; y < 60; y++) {
    run(sim, 1);
    strategist(view);
    const s = view.systems[(y * 5) % view.systems.length];
    const policy = { ...view.route(s.id, (s.id + 7) % view.systems.length), keep: (y % 3) / 4 };
    if (view.known(s.id).owner === HUMAN) view.issue(s.id, { kind: "standing", policy });
  }
  const p = view.project(25);
  while (sim.tick < p.endTick) sim.step();
  const seat = new Seat(sim, OTHER);
  sim.systems.forEach((_, i) => {
    for (let t = p.start[i]; t <= p.endTick; t++)
      for (const k of ["human", "swarm", "other"] as const)
        expect(p.series[i][k][t - p.start[i]]).toBeCloseTo(seat.history[i][k][t], 6);
  });
  p.totals.other.forEach((o, k) => expect(o).toBeCloseTo(seat.totals.other[p.totals.start + k], 6));
  expect(sim.totals.other[sim.tick]).toBeGreaterThan(200);
});

test("either player pauses and resumes a match, and neither sets its speed", () => {
  const server = new Server(settings("coop"));
  const [host, guest] = server.sessions.map((session) => ({ session, client: new Client(session.welcome()) }));
  const sync = () => [host, guest].forEach(({ session, client }) => {
    session.receive(client.request());
    client.receive(session.update());
  });
  sync();
  host.client.setSpeed(1);
  sync();
  guest.client.setSpeed(2.5);
  sync();
  expect([host.client.speed, server.speed]).toEqual([MATCH_SPEED, MATCH_SPEED]);
  guest.client.setSpeed(0);
  sync();
  sync();
  expect([host.client.speed, server.speed]).toEqual([0, 0]);
  guest.client.setSpeed(2.5);
  sync();
  expect(server.speed).toBe(MATCH_SPEED);
  guest.client.setSpeed(Number.NaN);
  sync();
  expect(server.speed).toBe(MATCH_SPEED);
});
