import { describe, expect, test } from "bun:test";
import { strategist } from "../src/sim/bots";
import { distance, generateMap } from "../src/sim/map";
import { advance, DT, HUMAN, lightTicks, NEUTRAL, RULES, settle, SWARM, type Garrison } from "../src/sim/rules";
import { Sim } from "../src/sim/sim";
import { CommandView } from "../src/sim/view";

const run = (sim: Sim, years: number) => {
  for (let i = 0; i < Math.round(years / DT); i++) sim.step();
};

describe("map", () => {
  test("is deterministic, connected and centred on Command", () => {
    for (let seed = 1; seed < 40; seed++) {
      const m = generateMap(seed);
      expect(m).toEqual(generateMap(seed));
      expect(m.systems).toHaveLength(RULES.systems);
      expect(m.systems[0].dist).toBe(0);
      const seen = new Set([0]);
      for (const id of seen) for (const n of m.systems[id].near) seen.add(n);
      expect(seen.size).toBe(RULES.systems);
      expect(new Set(m.systems.map((s) => s.name)).size).toBe(RULES.systems);
    }
  });
});

describe("local rules", () => {
  const eco = { capacity: 40, rate: 2 };
  test("fleets spawn at a fixed rate up to capacity", () => {
    const g: Garrison = { owner: HUMAN, human: 10, swarm: 0 };
    for (let i = 0; i < 1 / DT; i++) advance(g, eco);
    expect(g.human).toBeCloseTo(10 + 2 * RULES.growth[HUMAN]);
    for (let i = 0; i < 100 / DT; i++) advance(g, eco);
    expect(g.human).toBe(40);
  });
  test("the larger force wins, one side remains, and it takes the system", () => {
    const g: Garrison = { owner: SWARM, human: 50, swarm: 30 };
    let n = 0;
    while (g.human > 0 && g.swarm > 0 && n++ < 1e5) advance(g, eco);
    settle(g);
    expect(g.swarm).toBe(0);
    expect(g.owner).toBe(HUMAN);
    // Losses proportional to enemy size: survivors near sqrt(50² - 30²) = 40.
    expect(g.human).toBeGreaterThan(36);
    expect(g.human).toBeLessThan(41);
  });
});

describe("light speed", () => {
  test("a change far away stays invisible until its light arrives", () => {
    const sim = new Sim(3);
    sim.swarmActive = false;
    const view = new CommandView(sim);
    run(sim, 20);
    const far = sim.systems.findIndex((s) => s.dist > 7 && sim.state[s.id].owner === NEUTRAL);
    sim.state[far] = { owner: SWARM, human: 0, swarm: 33 };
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
    sim.state[post.id] = { owner: HUMAN, human: 30, swarm: 0 };
    const order = sim.issue(post.id, post.near[0], 0.5)!;
    expect(order.execTick * DT).toBeGreaterThanOrEqual(post.dist);
    while (sim.tick < order.execTick - 1) sim.step();
    expect(sim.fleets).toHaveLength(0);
    sim.step();
    expect(sim.fleets).toHaveLength(1);
  });

  test("orders beyond jump range are refused", () => {
    const sim = new Sim(5);
    const far = sim.systems.find((s) => distance(s, sim.systems[0]) > RULES.jumpRange)!;
    expect(sim.issue(0, far.id, 0.5)).toBeNull();
  });

  test("an observed fleet lies on the past light cone and never moves back", () => {
    const sim = new Sim(8);
    const view = new CommandView(sim);
    const last = new Map<number, number>();
    let checked = 0;
    for (let i = 0; i < 80 / DT; i++) {
      sim.step();
      for (const f of view.fleets()) {
        expect(f.age).toBeCloseTo(Math.hypot(f.x, f.y), 3);
        const done = distance(f, sim.systems[f.from]);
        expect(done).toBeGreaterThanOrEqual((last.get(f.id) ?? 0) - 1e-3);
        last.set(f.id, done);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
});

describe("projection", () => {
  test("is exact when the enemy does nothing unexpected", () => {
    const sim = new Sim(11);
    sim.swarmActive = false;
    const view = new CommandView(sim);
    for (let y = 0; y < 60; y++) {
      run(sim, 1);
      strategist(view);
    }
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
