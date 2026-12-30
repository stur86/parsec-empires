import { describe, expect, test } from "bun:test";
import { razer, strategist } from "../src/sim/bots";
import { Client } from "../src/sim/client";
import { mulberry32 } from "../src/sim/map";
import { pack, unpack, type Request, type Settings, type Update } from "../src/sim/protocol";
import { DIFFICULTIES, DT, HUMAN } from "../src/sim/rules";
import { Server } from "../src/sim/server";
import { Sim } from "../src/sim/sim";
import { CommandView } from "../src/sim/view";

const SETTINGS: Settings = {
  seed: 11, powers: { ...DIFFICULTIES.hard, nests: 2 }, topology: "disc", size: "standard", nebulas: "few",
  mode: "solo", swarm: true,
};
/** What a real connection does to a message. */
const wire = <T>(message: T): T => JSON.parse(JSON.stringify(message));

/** All that a view shows. */
const picture = (v: CommandView) => ({
  systems: v.systems.map((_, i) => ({ known: v.known(i), policy: v.intendedPolicy(i), past: v.past(i, v.knownTick(i) - 30) })),
  fleets: v.fleets(), events: v.events(), orders: v.pendingOrders(), totals: v.pastTotals(Math.max(0, v.tick - 400)),
  projection: v.project(20), outcome: [v.commandLost(), v.swarmExtinct()],
});

const start = (settings = SETTINGS, player = 0) => {
  const server = new Server(settings);
  const session = server.sessions[player];
  const client = new Client(wire(session.welcome()));
  return { server, session, client, view: new CommandView(client), truth: new CommandView(session.seat) };
};

test("runs of equal values survive packing, from any point", () => {
  const values = [1, 1, 1, 2, 3, 3, 1];
  for (let skip = 0; skip <= values.length; skip++) {
    const out: number[] = [];
    unpack(pack(values, 0, values.length - 1), skip, out);
    expect(out).toEqual(values.slice(skip));
  }
});

describe("a client", () => {
  test("plays the same game as someone at the simulation itself", () => {
    const { server, session, client, view } = start();
    const { seed, powers, topology, size, nebulas } = SETTINGS;
    const sim = new Sim(seed, powers, topology, size, nebulas);
    const direct = new CommandView(sim);
    client.setSpeed(1);
    for (let t = 0; t <= 80 / DT; t++) {
      session.receive(wire(client.request()));
      if (t) {
        server.advance(DT);
        sim.step();
      }
      client.receive(wire(session.update()));
      expect(client.tick).toBe(sim.tick);
      if (t % 20) continue;
      razer(view);
      razer(direct);
    }
    expect(server.sim.history).toEqual(sim.history);
    expect(sim.events.filter((e) => e.kind === "launch").length).toBeGreaterThan(20);
  });

  test.each([
    [1, "solo", 0], [2, "solo", 0], [3, "coop", 1], [4, "pvp", 1],
  ] as const)("sees the same as the truth cut off by light, over a bad connection, %i %s", (seed, mode, player) => {
    const { server, session, client, view, truth } = start({ ...SETTINGS, seed: seed + 20, mode }, player);
    server.setSpeed(1, HUMAN);
    const rng = mulberry32(seed);
    let issued = 0;
    const issue = server.sim.issue.bind(server.sim);
    server.sim.issue = (from, task, side) => (issued++, issue(from, task, side));
    let sent = 0;
    const send = client.issue.bind(client);
    client.issue = (from, task) => {
      const order = send(from, task);
      if (order) sent++;
      return order;
    };
    /** Loses some messages, repeats some, and delivers them in any order. */
    const mailbox = <T>() => {
      const waiting: T[] = [];
      return {
        put: (m: T) => { for (let n = rng() < 0.4 ? 0 : rng() < 0.3 ? 2 : 1; n > 0; n--) waiting.push(wire(m)); },
        take: () => (waiting.length && rng() < 0.7 ? waiting.splice(Math.floor(rng() * waiting.length), 1) : []),
      };
    };
    const up = mailbox<Request>();
    const down = mailbox<Update>();
    client.receive(session.update());
    client.setSpeed(1);
    let compared = 0;
    let year = 0;
    for (let k = 0; k < 1000; k++) {
      up.put(client.request());
      up.take().forEach((m) => session.receive(m));
      server.advance(0.08);
      down.put(session.update());
      down.take().forEach((m) => client.receive(m));
      expect(client.history[client.home].human).toHaveLength(client.tick + 1);
      if (Math.floor(view.time) > year) {
        year = Math.floor(view.time);
        strategist(view);
        const s = view.systems[year % view.systems.length];
        if (view.known(s.id).owner === HUMAN) view.issue(s.id, { kind: "standing", policy: { to: s.near[0], keep: 0.5 } });
      }
      if (k % 100 === 99) {
        // One message each way is enough to put everything right.
        session.receive(wire(client.request()));
        client.receive(wire(session.update()));
        expect(picture(view)).toEqual(picture(truth));
        compared++;
      }
    }
    expect(compared).toBe(10);
    expect(sent).toBeGreaterThan(10);
    expect(issued).toBe(sent);
  });

  test("that starts late gets everything visible in one update, and nothing else", () => {
    const { server, session, client, truth } = start();
    client.setSpeed(1);
    session.receive(client.request());
    server.advance(60);
    const late = new Client(wire(session.welcome()));
    session.receive(late.request());
    const update = wire(session.update());
    late.receive(update);
    expect(picture(new CommandView(late))).toEqual(picture(truth));
    late.systems.forEach((_, i) => expect(late.history[i].human).toHaveLength(Math.max(0, truth.knownTick(i)) + 1));
    for (const f of update.fleets) expect(f.departTick).toBeLessThanOrEqual(truth.knownTick(f.from));
    expect(server.sim.fleets.length + server.sim.landed.length).toBeGreaterThan(update.fleets.length);
  });

  test("is paused and told the result by the server", () => {
    const { server, session, client } = start({ ...SETTINGS, powers: DIFFICULTIES.brutal });
    const sync = (seconds: number) => {
      session.receive(client.request());
      server.advance(seconds);
      client.receive(session.update());
    };
    sync(5);
    expect(client.tick).toBe(0);
    client.setSpeed(2);
    expect(client.speed).toBe(2);
    sync(5);
    expect(client.tick * DT).toBeCloseTo(10, 0);
    for (let k = 0; k < 400 && !client.outcome; k++) sync(1);
    expect(client.outcome).toBe("lost");
  });
});
