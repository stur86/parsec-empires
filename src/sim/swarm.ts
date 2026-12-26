import { distance } from "./map";
import { DT, HUMAN, lightTicks, NEUTRAL, RULES, SWARM } from "./rules";
import type { Sim } from "./sim";

/**
 * The swarm has no plan and no headquarters. Each nest acts alone on what it
 * can see from where it is, which is as light-delayed as anything Command sees.
 *
 *   1. An empty system in reach: send a part of the nest to settle it.
 *   2. A human system that looks weaker than the nest: throw almost all at it.
 *   3. Full, and nothing to eat: half the nest drifts to a random neighbour nest.
 *
 * It ignores reinforcements, growth and what it leaves undefended. That is
 * what a thinking opponent gets to exploit.
 */
export function swarmThink(sim: Sim): void {
  const cfg = RULES.swarm;
  const period = Math.round(sim.powers.thinkEvery / DT);
  sim.state.forEach((g, id) => {
    if ((sim.tick + id * 7) % period !== 0) return;
    if (g.owner !== SWARM || g.human > 0 || g.swarm < cfg.minShips) return;
    const here = sim.systems[id];
    const seen = (other: number) => {
      const t = Math.max(0, sim.tick - lightTicks(distance(here, sim.systems[other])));
      const h = sim.history[other];
      return { owner: h.owner[t], human: h.human[t] };
    };
    const targeted = (to: number) =>
      sim.fleets.some((f) => f.side === SWARM && f.from === id && f.to === to);

    for (const to of here.near)
      if (seen(to).owner === NEUTRAL && !targeted(to)) {
        sim.launch(SWARM, id, to, cfg.colonise);
        return;
      }

    let prey = -1;
    let weakest = Infinity;
    for (const to of here.near) {
      const s = seen(to);
      if (s.owner === HUMAN && s.human < weakest) {
        weakest = s.human;
        prey = to;
      }
    }
    if (prey >= 0 && g.swarm * cfg.attack > weakest * cfg.confidence) {
      sim.launch(SWARM, id, prey, cfg.attack);
      return;
    }

    if (g.swarm >= here.capacity) {
      const kin = here.near.filter((to) => seen(to).owner === SWARM);
      if (kin.length) sim.launch(SWARM, id, kin[Math.floor(sim.rng() * kin.length)], cfg.drift);
    }
  });
}
