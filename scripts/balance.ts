/**
 * Plays many sectors with each bot, split over several processes.
 *
 *   bun run balance [games] [variants, comma separated] [bots, comma separated]
 *
 * A variant is a difficulty, optionally with changes to the swarm's powers or to
 * any other rule: normal, hard+growth=1.1, easy+nests=2+swarm.confidence=1.5
 * The map goes the same way: normal+map=ring+size=large+nebulas=few
 */
import { cpus } from "node:os";
import { casual, naive, passive, razer, router, strategist, type Bot } from "../src/sim/bots";
import {
  DIFFICULTIES, DT, MAP_SIZES, NEBULAS, RULES, TOPOLOGIES,
  type Difficulty, type MapSize, type NebulaLevel, type SwarmPowers, type Topology,
} from "../src/sim/rules";
import { Sim } from "../src/sim/sim";
import { CommandView } from "../src/sim/view";

const YEARS = 400;
const bots: Record<string, Bot> = { passive, naive, casual, strategist, router, razer };
type Setup = { powers: SwarmPowers; topology: Topology; size: MapSize; nebulas: NebulaLevel };
type Result = { won: number[]; lost: number[] };

function play(bot: Bot, { powers, topology, size, nebulas }: Setup, first: number, last: number): Result {
  const r: Result = { won: [], lost: [] };
  for (let seed = first; seed <= last; seed++) {
    const sim = new Sim(seed, powers, topology, size, nebulas);
    const view = new CommandView(sim);
    while (sim.time < YEARS) {
      sim.step();
      if (sim.tick % Math.round(1 / DT) === 0) bot(view);
      if (view.commandLost()) {
        r.lost.push(sim.time);
        break;
      }
      if (sim.tick % 20 === 0 && view.swarmExtinct()) {
        r.won.push(sim.time);
        break;
      }
    }
  }
  return r;
}

/** Changes RULES in place and returns the rest. */
function apply(variant: string): Setup {
  const [base, ...changes] = variant.split("+");
  if (!(base in DIFFICULTIES)) throw new Error(`No such difficulty: ${base}`);
  const powers: SwarmPowers = { ...DIFFICULTIES[base as Difficulty] };
  let topology: Topology = "disc";
  let size: MapSize = "standard";
  let nebulas: NebulaLevel = "none";
  for (const change of changes) {
    const [path, value] = change.split("=");
    if (path === "map") {
      if (!TOPOLOGIES.includes(value as Topology)) throw new Error(`No such topology: ${value}`);
      topology = value as Topology;
      continue;
    }
    if (path === "size") {
      if (!Object.hasOwn(MAP_SIZES, value)) throw new Error(`No such map size: ${value}`);
      size = value as MapSize;
      continue;
    }
    if (path === "nebulas") {
      if (!Object.hasOwn(NEBULAS, value)) throw new Error(`No such nebula level: ${value}`);
      nebulas = value as NebulaLevel;
      continue;
    }
    const keys = path.split(".");
    const last = keys.pop()!;
    const target = keys.length || !(last in powers)
      ? keys.reduce((o: any, k) => o?.[k], RULES)
      : powers;
    if (typeof target?.[last] !== "number" || !Number.isFinite(Number(value)))
      throw new Error(`No such rule or not a number: ${change}`);
    target[last] = Number(value);
  }
  return { powers, topology, size, nebulas };
}

const median = (a: number[]) => (a.length ? a.sort((x, y) => x - y)[a.length >> 1].toFixed(0) : "-");

if (process.argv[2] === "--shard") {
  const [, , , name, variant, first, last] = process.argv;
  console.log(JSON.stringify(play(bots[name], apply(variant), Number(first), Number(last))));
} else {
  const games = Number(process.argv[2] ?? 40);
  const variants = (process.argv[3] ?? Object.keys(DIFFICULTIES).join()).split(",");
  variants.forEach(apply); // Fails early on a typing mistake; shards start afresh.
  const names = (process.argv[4] ?? Object.keys(bots).join()).split(",");
  const size = 10;
  const rows = variants.flatMap((variant) =>
    names.map((name) => ({ variant, name, won: [] as number[], lost: [] as number[] })));
  const jobs = rows.flatMap((row) =>
    Array.from({ length: Math.ceil(games / size) }, (_, k) =>
      ({ row, first: k * size + 1, last: Math.min(games, (k + 1) * size) })));
  // Leave some cores free for whatever else the machine is doing.
  const lanes = Math.max(1, Math.min(12, Math.floor(cpus().length * 0.6)));
  await Promise.all(Array.from({ length: lanes }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { row, first, last } = job;
      const proc = Bun.spawn([process.execPath, import.meta.path, "--shard", row.name, row.variant,
        String(first), String(last)], { stderr: "inherit" });
      const r: Result = JSON.parse(await new Response(proc.stdout).text());
      row.won.push(...r.won);
      row.lost.push(...r.lost);
    }
  }));
  const pct = (n: number) => `${((100 * n) / games).toFixed(0).padStart(3)}%`;
  for (const { variant, name, won, lost } of rows)
    console.log(
      `${variant}  ${name.padEnd(11)} won ${pct(won.length)} (median yr ${median(won)})` +
        `  lost ${pct(lost.length)} (median yr ${median(lost)})` +
        `  undecided ${games - won.length - lost.length}`);
}
