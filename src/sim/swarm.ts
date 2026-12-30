import { distance } from "./map";
import { DT, lightTicks, NEUTRAL, RULES, SWARM } from "./rules";
import type { Sim } from "./sim";

/**
 * Each nest acts alone on what it can see, with the same light delay as Command.
 *
 *   1. An empty system in reach: send a part of the nest to settle it.
 *   2. A system of a player that looks weaker than the nest: throw almost all at it.
 *   3. Full, with neither in reach: send half to a random neighbour nest.
 *
 * It ignores reinforcements, growth and what it leaves undefended.
 */
export function swarmThink(sim: Sim): void {
  const cfg = RULES.swarm;
  const period = Math.round(sim.powers.thinkEvery / DT);
  sim.state.forEach((g, id) => {
    if ((sim.tick + id * 7) % period !== 0) return;
    if (g.owner !== SWARM || g.human > 0 || g.other > 0 || g.swarm < cfg.minShips) return;
    const here = sim.systems[id];
    const seen = (other: number) => {
      const t = Math.max(0, sim.tick - lightTicks(distance(here, sim.systems[other])));
      const h = sim.history[other];
      return { owner: h.owner[t], ships: h.human[t] + h.other[t] };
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
      if (s.owner !== NEUTRAL && s.owner !== SWARM && s.ships < weakest) {
        weakest = s.ships;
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
