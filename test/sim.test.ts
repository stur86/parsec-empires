import { describe, expect, test } from "bun:test";
import { razer, router, strategist } from "../src/sim/bots";
import { distance, generateMap, routes, wellConnected } from "../src/sim/map";
import { depth, generateNebulas, laneBetween, progress } from "../src/sim/nebula";
import { HOME_NAMES, NAMES } from "../src/sim/names";
import { advance, DIFFICULTIES, DT, HUMAN, lightTicks, NEUTRAL, RULES, settle, SWARM, TOPOLOGIES, type Garrison } from "../src/sim/rules";
import { Sim } from "../src/sim/sim";
import { CommandView } from "../src/sim/view";
import { chartScale } from "../src/ui/chart";

const run = (sim: Sim, years: number) => {
  for (let i = 0; i < Math.round(years / DT); i++) sim.step();
};

describe("map", () => {
  test.each([...TOPOLOGIES])("is deterministic and connected, %s", (topology) => {
    const layout = RULES.layout[topology];
    for (let seed = 1; seed < (topology === "disc" ? 40 : 15); seed++) {
      const m = generateMap(seed, 1, topology);
      expect(m).toEqual(generateMap(seed, 1, topology));
      expect(m.systems).toHaveLength(layout.systems);
      expect(m.systems[0].dist).toBe(0);
      routes(m.systems)[0].forEach((r, i) => {
        if (i) expect(r / m.systems[i].dist).toBeLessThanOrEqual(layout.detourFromCommand);
      });
      expect(new Set(m.systems.map((s) => s.name)).size).toBe(layout.systems);
      expect(HOME_NAMES).toContain(m.systems[0].name);
    }
  });

  test("keeps the middle of a ring empty, so ships go around while light goes across", () => {
    for (let seed = 1; seed < 15; seed++) {
      const { systems, nests } = generateMap(seed, 1, "ring");
      for (const s of systems) expect(Math.hypot(s.x, s.y)).toBeGreaterThanOrEqual(RULES.shape.ring.inner);
      expect(routes(systems)[0][nests[0]] / systems[nests[0]].dist).toBeGreaterThan(1.2);
    }
  });

  test.each(["large", "huge"] as const)("has more systems when %s, still connected", (size) => {
    for (const topology of TOPOLOGIES) {
      const small = generateMap(1, 1, topology);
      const m = generateMap(1, 1, topology, size);
      expect(m.systems.length).toBeGreaterThan(small.systems.length * 1.3);
      expect(Math.max(...routes(m.systems)[0])).toBeLessThan(Infinity);
      expect(new Set(m.systems.map((s) => s.name)).size).toBe(m.systems.length);
    }
  });

  test("starts midway with an empty centre, however many nests there are", () => {
    for (let seed = 1; seed < 10; seed++) {
      const { systems, nests } = generateMap(seed, 3, "midway");
      const side = Math.sign(systems[0].x);
      for (const n of nests) expect(systems[n].x * -side).toBeGreaterThan(RULES.shape.midway.central);
    }
  });

  test("gives each corner of a triangle to Command or a nest, when there are two", () => {
    for (let seed = 1; seed < 10; seed++) {
      const { systems, nests } = generateMap(seed, 2, "triangle");
      const [a, b, c] = [0, ...nests].map((i) => systems[i]);
      for (const d of [distance(a, b), distance(b, c), distance(a, c)])
        expect(d).toBeGreaterThan(2 * RULES.shape.triangle.radius);
    }
  });

  test("keeps nests out of Command's cluster", () => {
    for (let seed = 1; seed < 15; seed++) {
      const { systems, nests } = generateMap(seed, 3, "clusters");
      for (const n of nests) {
        expect(Math.sign(systems[n].x)).toBe(-Math.sign(systems[0].x));
        expect(systems[n].near).not.toContain(0);
      }
    }
  });

  test("has no repeated or overlong names to draw from", () => {
    expect(new Set(NAMES).size).toBe(NAMES.length);
    for (const n of NAMES) expect(n).toMatch(/^\S.{2,13}$/);
  });
});

describe("nebulas", () => {
  const a = { x: 0, y: 0 };
  const b = { x: 4, y: 0 };

  test("double the time spent inside, however the lobes overlap", () => {
    expect(laneBetween(a, b, [{ x: 2, y: 3, r: 1 }])).toEqual({ length: 4, cost: 4, slow: [] });
    expect(laneBetween(a, b, [{ x: 2, y: 0, r: 1 }]).cost).toBeCloseTo(6);
    expect(laneBetween(a, b, [{ x: 2, y: 0, r: 1 }, { x: 2.5, y: 0, r: 1 }]).cost).toBeCloseTo(6.5);
    expect(laneBetween(a, b, [{ x: 0, y: 0, r: 1 }, { x: 4, y: 0, r: 1 }]).cost).toBeCloseTo(6);
    expect(laneBetween(b, a, [{ x: 1, y: 0.5, r: 1 }]).cost).toBeCloseTo(laneBetween(a, b, [{ x: 1, y: 0.5, r: 1 }]).cost);
  });

  test("slow a fleet at their edge and let it go at the other", () => {
    const lane = laneBetween(a, b, [{ x: 2, y: 0, r: 1 }]);
    // Out of 6 parts of the time: 1 to the edge, 4 inside, 1 to the end.
    for (const [time, x] of [[0, 0], [0.5, 0.5], [1, 1], [2, 1.5], [3, 2], [5, 3], [5.5, 3.5], [6, 4]])
      expect(progress(lane, time / 6) * 4).toBeCloseTo(x);
  });

  test("leave the sector as it is, and Command in the open", () => {
    for (let seed = 1; seed < 15; seed++) {
      const { systems } = generateMap(seed);
      const lobes = generateNebulas(seed, { systems, rival: null }, "many");
      expect(lobes.length).toBeGreaterThan(0);
      expect(depth(lobes, systems[0])).toBeLessThan(0);
      expect(generateNebulas(seed, { systems, rival: null }, "none")).toEqual([]);
    }
    expect(new Sim(3, DIFFICULTIES.normal, "disc", "standard", "many").systems).toEqual(new Sim(3).systems);
  });

  test("are avoided when going around is faster, and fleets land when forecast", () => {
    let detours = 0;
    for (let seed = 1; seed < 8; seed++) {
      const sim = new Sim(seed, DIFFICULTIES.normal, "disc", "standard", "many");
      const open = new CommandView(new Sim(seed));
      sim.swarmActive = false;
      const view = new CommandView(sim);
      for (const s of sim.systems.slice(1)) {
        const [trip, short] = [view.route(0, s.id), open.route(0, s.id)];
        expect(view.schedule(0, trip).arrive).toBeLessThanOrEqual(view.schedule(0, short).arrive + 5 * DT);
        if (JSON.stringify(trip) !== JSON.stringify(short)) detours++;
      }
      const to = sim.systems.find((s) => s.id && view.schedule(0, s.near.includes(0) ? s.id : 0).lost > 0);
      if (!to || sim.state[to.id].owner !== NEUTRAL) continue;
      const { arriveTick } = view.schedule(0, to.id);
      view.send(0, to.id, 0.5);
      while (sim.tick < arriveTick - 1) sim.step();
      expect(sim.state[to.id].owner).toBe(NEUTRAL);
      sim.step();
      expect(sim.state[to.id].owner).toBe(HUMAN);
    }
    expect(detours).toBeGreaterThan(5);
  });
});

describe("layout check", () => {
  test("rejects a system that can only be reached the long way round", () => {
    const at = (r: number, deg: number) =>
      ({ x: r * Math.cos((deg * Math.PI) / 180), y: r * Math.sin((deg * Math.PI) / 180) });
    const hub = [{ x: 0, y: 0 }, at(4, 0), at(4, 90), at(4, 180), at(4, 270)];
    expect(wellConnected(hub)).toBe(true);
    expect(wellConnected([...hub, at(8, 180)])).toBe(true);
    const far = [...hub, at(8.5, 20), at(10, 45), at(8.5, 62)];
    expect(routes(far)[0][7]).toBeLessThan(Infinity);
    expect(wellConnected(far)).toBe(false);
  });
});

describe("local rules", () => {
  const eco = { capacity: 40, rate: 2 };
  test("fleets spawn at a fixed rate up to capacity", () => {
    const g: Garrison = { owner: HUMAN, human: 10, swarm: 0, other: 0, razed: 0 };
    for (let i = 0; i < 1 / DT; i++) advance(g, eco, DIFFICULTIES.normal, 1);
    expect(g.human).toBeCloseTo(10 + 2);
    for (let i = 0; i < 100 / DT; i++) advance(g, eco, DIFFICULTIES.normal, 1);
    expect(g.human).toBe(40);
  });
  test("the larger force wins, one side remains, and it takes the system", () => {
    const g: Garrison = { owner: SWARM, human: 50, swarm: 30, other: 0, razed: 0 };
    let n = 0;
    while (g.human > 0 && g.swarm > 0 && n++ < 1e5) advance(g, eco, DIFFICULTIES.normal, 1);
    settle(g);
    expect(g.swarm).toBe(0);
    expect(g.owner).toBe(HUMAN);
    // Losses proportional to enemy size: survivors near sqrt(50² - 30²) = 40.
    expect(g.human).toBeGreaterThan(36);
    expect(g.human).toBeLessThan(41);
  });
});

describe("battle speed", () => {
  test("changes how long a battle lasts, not its outcome", () => {
    const fight = (battle: number) => {
      const g: Garrison = { owner: SWARM, human: 50, swarm: 30, other: 0, razed: 0 };
      let ticks = 0;
      while (g.human > 0 && g.swarm > 0) advance(g, { capacity: 40, rate: 2 }, { ...DIFFICULTIES.normal, battle }, ++ticks);
      return { left: g.human, ticks };
    };
    const fast = fight(1);
    const slow = fight(0.25);
    expect(slow.left).toBeCloseTo(fast.left, 0);
    expect(slow.ticks / fast.ticks).toBeCloseTo(4, 0);
  });
});

describe("light speed", () => {
  test("a change far away stays invisible until its light arrives", () => {
    const sim = new Sim(3);
    sim.swarmActive = false;
    const view = new CommandView(sim);
    run(sim, 20);
    const far = sim.systems.findIndex((s) => s.dist > 7 && sim.state[s.id].owner === NEUTRAL);
    sim.state[far] = { owner: SWARM, human: 0, swarm: 33, other: 0, razed: 0 };
    const changed = sim.tick + 1;
    const delay = lightTicks(sim.systems[far].dist);
    while (sim.tick < changed + delay - 1) {
      sim.step();
      expect(view.known(far).owner).toBe(NEUTRAL);
      expect(view.past(far, changed)).toBeNull();
    }
    sim.step();
    expect(view.known(far).owner).toBe(SWARM);
  });

  test("orders reach a system only after its distance in years", () => {
    const sim = new Sim(5);
    sim.swarmActive = false;
    const post = sim.systems.find((s) => s.dist > 5)!;
    sim.state[post.id] = { owner: HUMAN, human: 30, swarm: 0, other: 0, razed: 0 };
    const order = sim.issue(post.id, { kind: "send", to: post.near[0], fraction: 0.5 })!;
    expect(order.execTick * DT).toBeGreaterThanOrEqual(post.dist);
    while (sim.tick < order.execTick - 1) sim.step();
    expect(sim.fleets).toHaveLength(0);
    sim.step();
    expect(sim.fleets).toHaveLength(1);
  });

  test("a direct order beyond jump range is refused", () => {
    const sim = new Sim(5);
    const far = sim.systems.find((s) => distance(s, sim.systems[0]) > RULES.jumpRange)!;
    expect(sim.issue(0, { kind: "send", to: far.id, fraction: 0.5 })).toBeNull();
  });

  test.each([...TOPOLOGIES])("an observed fleet lies on the past light cone and never moves back, %s", (topology) => {
    const sim = new Sim(8, DIFFICULTIES.normal, topology, "standard", "many");
    const view = new CommandView(sim);
    const last = new Map<number, number>();
    let checked = 0;
    for (let i = 0; i < 80 / DT; i++) {
      sim.step();
      for (const f of view.fleets()) {
        expect(f.age).toBeCloseTo(distance(f, sim.systems[sim.home]), 3);
        const done = distance(f, sim.systems[f.from]);
        expect(done).toBeGreaterThanOrEqual((last.get(f.id) ?? 0) - 1e-3);
        last.set(f.id, done);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
});

describe("standing orders", () => {
  const setup = () => {
    const sim = new Sim(5);
    sim.swarmActive = false;
    const post = sim.systems.find((s) => s.dist > 5)!;
    sim.state[post.id] = { owner: HUMAN, human: post.capacity, swarm: 0, other: 0, razed: 0 };
    const policy = { to: post.near[0], keep: 0.5 };
    const order = sim.issue(post.id, { kind: "standing", policy })!;
    return { sim, post, policy, order };
  };

  test("start when the order arrives, then keep the reserve and send regularly", () => {
    const { sim, post, policy, order } = setup();
    while (sim.tick < order.execTick - 1) sim.step();
    expect(sim.fleets).toHaveLength(0);
    sim.step();
    expect(sim.fleets).toHaveLength(1);
    run(sim, 60);
    const sent = sim.events.filter((e) => e.kind === "relay" && e.at === post.id);
    expect(sent.length).toBeGreaterThan(4);
    for (const e of sent) expect(e.ships!).toBeGreaterThanOrEqual(Math.floor(post.capacity * RULES.relayBatch));
    const after = sim.history[post.id].human.slice(order.execTick);
    expect(Math.min(...after)).toBeGreaterThanOrEqual(post.capacity * policy.keep - 1e-6);
  });

  test("can be revoked, and end when the system falls", () => {
    const a = setup();
    run(a.sim, 20);
    a.sim.issue(a.post.id, { kind: "standing", policy: null });
    run(a.sim, 20);
    expect(a.sim.policies[a.post.id]).toBeNull();
    const b = setup();
    run(b.sim, 20);
    expect(b.sim.policies[b.post.id]).toEqual(b.policy);
    b.sim.state[b.post.id].swarm = 500;
    run(b.sim, 20);
    expect(b.sim.state[b.post.id].owner).toBe(SWARM);
    expect(b.sim.policies[b.post.id]).toBeNull();
  });

  test("are not seen in force before their light returns", () => {
    const { sim, post, policy, order } = setup();
    const view = new CommandView(sim);
    while (sim.tick < order.execTick + lightTicks(post.dist) - 1) sim.step();
    expect(view.knownPolicy(post.id)).toBeNull();
    expect(view.intendedPolicy(post.id)).toEqual({ policy, confirmed: false });
    sim.step();
    expect(view.intendedPolicy(post.id)).toEqual({ policy, confirmed: true });
  });
});

describe("routes", () => {
  /** A system several jumps from home, and the trip there. */
  const setup = () => {
    const sim = new Sim(5);
    sim.swarmActive = false;
    const view = new CommandView(sim);
    const trips = sim.systems.slice(1).map((s) => view.route(0, s.id));
    const trip = trips.reduce((a, b) => (b.via!.length > a.via!.length ? b : a));
    return { sim, view, trip };
  };

  test("take the shortest way", () => {
    const { sim, view } = setup();
    const shortest = routes(sim.systems);
    for (const from of sim.systems)
      for (const goal of sim.systems) {
        if (from === goal) continue;
        const { via, to } = view.route(from.id, goal.id);
        let at = from;
        let length = 0;
        for (const id of [...via!, to]) {
          expect(at.near).toContain(id);
          length += distance(at, sim.systems[id]);
          at = sim.systems[id];
        }
        expect(length).toBeCloseTo(shortest[from.id][goal.id], 6);
      }
  });

  test("bring all ships to the end without settling the stops", () => {
    const { sim, view, trip } = setup();
    expect(trip.via!.length).toBeGreaterThan(1);
    sim.issue(0, { kind: "send", ...trip, fraction: 0.5 });
    const { arriveTick } = view.schedule(0, trip);
    while (sim.tick < arriveTick - 1) sim.step();
    expect(sim.state[trip.to].owner).toBe(NEUTRAL);
    sim.step();
    expect(sim.state[trip.to]).toEqual({ owner: HUMAN, human: 25, swarm: 0, other: 0, razed: 0 });
    for (const stop of trip.via!) expect(sim.state[stop].owner).toBe(NEUTRAL);
  });

  test("leave a garrison on the way as it was", () => {
    const { sim, trip } = setup();
    const stop = trip.via![0];
    sim.state[stop] = { owner: HUMAN, human: sim.systems[stop].capacity, swarm: 0, other: 0, razed: 0 };
    sim.issue(0, { kind: "send", ...trip, fraction: 0.5 });
    run(sim, 60);
    expect(Math.min(...sim.history[stop].human.slice(1))).toBe(sim.systems[stop].capacity);
    expect(Math.max(...sim.history[stop].human.slice(1))).toBe(sim.systems[stop].capacity);
  });

  test("end at a battle, for good", () => {
    const { sim, trip } = setup();
    const stop = trip.via![0];
    sim.issue(0, { kind: "send", ...trip, fraction: 0.5 });
    sim.step();
    while (sim.fleets[0].arriveTick > sim.tick + 1) sim.step();
    sim.state[stop] = { owner: HUMAN, human: 10, swarm: 12, other: 0, razed: 0 };
    run(sim, 60);
    expect(sim.events.some((e) => e.kind === "halted" && e.at === stop && e.ships === 25)).toBe(true);
    expect(sim.state[stop].owner).toBe(HUMAN);
    expect(sim.fleets).toHaveLength(0);
    expect(sim.state[trip.to].owner).toBe(NEUTRAL);
  });

  test("work for standing orders", () => {
    const { sim, trip } = setup();
    expect(sim.issue(0, { kind: "standing", policy: { ...trip, keep: 0.5 } })).not.toBeNull();
    run(sim, 60);
    expect(sim.state[trip.to].human).toBeGreaterThan(20);
    for (const stop of trip.via!) expect(sim.state[stop].owner).toBe(NEUTRAL);
  });
});

describe("razing", () => {
  const setup = (owner: typeof HUMAN | typeof SWARM) => {
    const sim = new Sim(5);
    sim.swarmActive = false;
    const post = sim.systems.find((s) => s.dist > 3)!;
    sim.state[post.id] = { owner: HUMAN, human: 10, swarm: 0, other: 0, razed: 0 };
    const order = sim.issue(post.id, { kind: "raze" })!;
    while (sim.tick < order.execTick) sim.step();
    const ships = { human: owner === HUMAN ? 5 : 0, swarm: owner === SWARM ? 5 : 0 };
    Object.assign(sim.state[post.id], { owner, ...ships });
    const count = () => sim.state[post.id].human + sim.state[post.id].swarm;
    return { sim, count };
  };

  test.each([["ours", HUMAN], ["the swarm's", SWARM]] as const)("stops production for a while when the system is %s", (_, owner) => {
    const { sim, count } = setup(owner);
    run(sim, RULES.razeYears);
    expect(count()).toBe(5);
    run(sim, 1);
    expect(count()).toBeGreaterThan(5);
  });

  test("is not possible at home, or after the system has fallen", () => {
    const sim = new Sim(5);
    sim.swarmActive = false;
    expect(sim.issue(0, { kind: "raze" })).toBeNull();
    const post = sim.systems[0].near[0];
    sim.state[post] = { owner: SWARM, human: 0, swarm: 10, other: 0, razed: 0 };
    sim.issue(post, { kind: "raze" });
    run(sim, 10);
    expect(sim.state[post].razed).toBe(0);
    expect(sim.events.some((e) => e.kind === "order-failed" && e.at === post)).toBe(true);
  });
});

describe("difficulty", () => {
  test("changes the swarm but not the sector", () => {
    const easy = new Sim(9, DIFFICULTIES.easy);
    const many = new Sim(9, { ...DIFFICULTIES.easy, growth: 1.5, speed: 0.5, nests: 3 });
    const places = (s: Sim) => s.systems.map((p) => [p.name, p.x, p.y]);
    expect(places(many)).toEqual(places(easy));
    const nests = (s: Sim) => s.state.flatMap((g, i) => (g.owner === SWARM ? [i] : []));
    expect(nests(easy)).toHaveLength(1);
    expect(nests(many)).toHaveLength(3);
    const nest = nests(easy)[0];
    for (const sim of [easy, many]) {
      sim.swarmActive = false;
      run(sim, 2);
      const eco = sim.systems[nest];
      expect(sim.state[nest].swarm).toBeCloseTo(RULES.start[SWARM] + 2 * eco.rate * sim.powers.growth);
      const f = sim.launch(SWARM, nest, eco.near[0], 0.5)!;
      expect((f.arriveTick - f.departTick) * DT)
        .toBeCloseTo(distance(eco, sim.systems[eco.near[0]]) / sim.powers.speed, 0);
    }
  });
});

describe("chart scale", () => {
  const flat = (n: number, human: number) => Array.from({ length: n }, () => ({ human, swarm: 0, other: 0 }));
  test("counts a peak one tick wide, wherever it falls", () => {
    for (let k = 0; k < 20; k++) {
      const values = flat(20, 100);
      values[k] = { human: 160, swarm: 0, other: 0 };
      expect(chartScale(values, 100).top).toBeGreaterThan(160);
    }
  });
  test("holds still while a full system varies slightly", () => {
    const tops = [100, 101, 103, 107, 110].map((h) => chartScale(flat(5, h), 100).top);
    expect(new Set(tops).size).toBe(1);
  });
});

describe("projection", () => {
  test.each([["direct", strategist], ["routed", router], ["razing", razer]])("is exact when the enemy does nothing unexpected, %s", (_, bot) => {
    const sim = new Sim(11, { growth: 1.25, speed: 0.5, thinkEvery: 3, nests: 2, battle: 0.25 }, "disc", "standard", "few");
    sim.swarmActive = false;
    const view = new CommandView(sim);
    for (let y = 0; y < 60; y++) {
      run(sim, 1);
      bot(view);
      // A changing mix of standing orders, some still on their way at the end.
      const s = sim.systems[(y * 5) % sim.systems.length];
      const far = (s.id + 7) % sim.systems.length;
      const trip = bot !== strategist ? view.route(s.id, far) : { to: s.near[y % s.near.length] };
      const policy = y % 4 ? { ...trip, keep: (y % 3) / 4 } : null;
      if (view.known(s.id).owner === HUMAN) view.issue(s.id, { kind: "standing", policy });
      if (bot === razer && y % 6 === 0) view.issue(s.id, { kind: "raze" });
    }
    expect(sim.events.some((e) => e.kind === "relay")).toBe(true);
    expect(view.pendingOrders().length + view.fleets().length).toBeGreaterThan(0);
    const p = view.project(25);
    while (sim.tick < p.endTick) sim.step();
    sim.systems.forEach((_, i) => {
      for (let t = p.start[i]; t <= p.endTick; t++) {
        const k = t - p.start[i];
        expect(p.series[i].human[k]).toBeCloseTo(sim.history[i].human[t], 6);
        expect(p.series[i].swarm[k]).toBeCloseTo(sim.history[i].swarm[t], 6);
      }
    });
    p.totals.human.forEach((h, k) =>
      expect(h).toBeCloseTo(sim.totals.human[p.totals.start + k], 6));
  });

  test("does not leak a swarm launch that has not been seen", () => {
    const sim = new Sim(4);
    sim.swarmActive = false;
    const view = new CommandView(sim);
    run(sim, 30);
    const nest = sim.state.findIndex((g) => g.owner === SWARM);
    sim.launch(SWARM, nest, sim.systems[nest].near[0], 0.5);
    run(sim, 1);
    const p = view.project(30);
    expect(view.fleets()).toHaveLength(0);
    expect(p.fleets).toHaveLength(0);
    expect(p.series[sim.systems[nest].near[0]].swarm.every((s) => s === 0)).toBe(true);
  });
});
