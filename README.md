# Parsec Empires

A minimalist space strategy game in which light speed limits what you know and
how fast you can act. You sit at Command. A system 6 light years away is seen
as it was 6 years ago, and an order sent there arrives 6 years from now.

## Run

```
bun install
bun run dev        # http://localhost:3000, or set PORT
bun run build      # static copy in dist/
bun test
bun run typecheck
```

`?seed=7` in the address picks a sector. Adding `&auto` lets a bot play it.

## Rules

- Systems spawn ships at a fixed rate up to capacity. Empty ones go to whoever arrives.
- Fleets jump up to 4.2 LY: human ones at 0.6c, swarm ones at 0.45c.
- Where both sides meet, each loses ships in proportion to the other's numbers
  until one is left, who takes the system.
- The swarm spawns 25% faster. Each nest acts alone on what it can see from
  where it is: settle an empty neighbour, else strike a human system that looks
  weaker, else, when full, drift to another nest.
- You win when the light of the last nest's end reaches you. You lose with Command.

## Code

| Path | Role |
| --- | --- |
| `src/sim/rules.ts` | Every tunable number, and what happens within one system |
| `src/sim/sim.ts` | The truth: state, history, fleets, orders in transit |
| `src/sim/swarm.ts` | The enemy |
| `src/sim/view.ts` | `CommandView`: the truth cut at the past light cone, and projections |
| `src/sim/bots.ts` | Stand-in players for balancing |
| `src/ui/`, `src/main.ts` | Map, charts, panels, input |

The interface and the bots reach the simulation's state only through `CommandView`.
Projections run the same rules forward from known information, so they are
exact unless the swarm does something not yet seen; the tests check both.

## Balance

`bun run balance [games] [swarm growth,...] [bots,...]` plays many sectors in
parallel. At the current settings, over 60 sectors:

| Bot | Wins | Plays like |
| --- | --- | --- |
| `strategist` | 90% | Plans on projections, every year |
| `casual` | 75% | The same, but looks in every five years |
| `naive` | 0% | Treats old news as current, never defends |
| `passive` | 0% | Does nothing |
