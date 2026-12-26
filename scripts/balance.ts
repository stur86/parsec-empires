/**
 * Plays many sectors with each bot, split over several processes.
 *
 *   bun run balance [games] [swarm growth, comma separated] [bots, comma separated]
 */
import { cpus } from "node:os";
import { casual, naive, passive, strategist, type Bot } from "../src/sim/bots";
import { DT, RULES, SWARM } from "../src/sim/rules";
import { Sim } from "../src/sim/sim";
import { CommandView } from "../src/sim/view";

const YEARS = 400;
const bots: Record<string, Bot> = { passive, naive, casual, strategist };
type Result = { won: number[]; lost: number[] };

function play(bot: Bot, first: number, last: number): Result {
  const r: Result = { won: [], lost: [] };
  for (let seed = first; seed <= last; seed++) {
    const sim = new Sim(seed);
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

const median = (a: number[]) => (a.length ? a.sort((x, y) => x - y)[a.length >> 1].toFixed(0) : "-");

if (process.argv[2] === "--shard") {
  const [, , , name, growth, first, last] = process.argv;
  RULES.growth[SWARM] = Number(growth);
  console.log(JSON.stringify(play(bots[name], Number(first), Number(last))));
} else {
  const games = Number(process.argv[2] ?? 40);
  const growths = (process.argv[3] ?? String(RULES.growth[SWARM])).split(",");
  const names = (process.argv[4] ?? Object.keys(bots).join()).split(",");
  const size = 10;
  const rows = growths.flatMap((growth) =>
    names.map((name) => ({ growth, name, won: [] as number[], lost: [] as number[] })));
  const jobs = rows.flatMap((row) =>
    Array.from({ length: Math.ceil(games / size) }, (_, k) =>
      ({ row, first: k * size + 1, last: Math.min(games, (k + 1) * size) })));
  // Leave some cores free for whatever else the machine is doing.
  const lanes = Math.max(1, Math.min(12, Math.floor(cpus().length * 0.6)));
  await Promise.all(Array.from({ length: lanes }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { row, first, last } = job;
      const proc = Bun.spawn([process.execPath, import.meta.path, "--shard", row.name, row.growth,
        String(first), String(last)], { stderr: "inherit" });
      const r: Result = JSON.parse(await new Response(proc.stdout).text());
      row.won.push(...r.won);
      row.lost.push(...r.lost);
    }
  }));
  const pct = (n: number) => `${((100 * n) / games).toFixed(0).padStart(3)}%`;
  for (const { growth, name, won, lost } of rows)
    console.log(
      `swarm x${growth}  ${name.padEnd(11)} won ${pct(won.length)} (median yr ${median(won)})` +
        `  lost ${pct(lost.length)} (median yr ${median(lost)})` +
        `  undecided ${games - won.length - lost.length}`);
}
