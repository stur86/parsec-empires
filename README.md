# Parsec Empires

A minimalist space strategy game with light-speed delay. You command from a single star:
you see a system 6 light years away as it was 6 years ago, and orders take 6 years to reach it.

## Run

```
bun install
bun run dev        # http://localhost:3000, or set PORT
bun run build      # static copy in dist/
bun test
bun run typecheck
```

`?seed=7&swarm=hard` in the address picks a sector and a difficulty. `&auto` lets a bot play.
The seed can also be set under New Game, Advanced Settings.

## Rules

- Systems spawn ships at a fixed rate up to capacity. Empty ones go to whoever arrives.
- Fleets jump up to 5 LY: human ones at 0.6c, swarm ones slower.
- In battle, each side loses ships in proportion to the other's numbers. The survivor takes the system.
  Battles are slower on lower difficulties, which leaves more time to react but does not change who wins.
- Orders can name any system. Ships take the shortest route, passing through friendly and empty systems
  without changing them. If the swarm is at a stop, they stay and fight, and the rest of the trip is cancelled.
- An instant order sends a share of the ships once.
- A standing order sends everything above a reserve to another system, in groups (sending 25% keeps
  75% of capacity in reserve). It ends if the system falls.
- A raze order stops a system's production for 25 years, whoever holds it. It fails if the system has already fallen.
- Each nest acts alone on what it can see. In order of preference it settles an empty neighbour, attacks
  a human system that looks weaker or, when full, sends ships to another nest.
- You win when you see the last nest destroyed. You lose if your home star falls.

## Code

| Path | Role |
| --- | --- |
| `src/sim/rules.ts` | Every tunable number, and what happens within one system |
| `src/sim/sim.ts` | Actual state, history, fleets, orders in transit |
| `src/sim/swarm.ts` | The enemy |
| `src/sim/view.ts` | `CommandView`: what Command can see, and projections |
| `src/sim/bots.ts` | Bots for balancing |
| `src/ui/`, `src/main.ts` | Map, charts, panels, sound, input |
| `music/light-lag.json`, `music/old-light.json` | The game's and the menu's music, as Simple Studio songs |
| `art/` | Original studio logo; `public/lightcone.svg` is the animated version |
| `public/intro-1.svg` to `intro-6.svg` | Intro pictures; the text is in `src/ui/splash.ts` |
| `public/menu.mp3` | Menu music |
| `public/music.mp3` | Game music, padded for looping (see `src/ui/sound.ts`) |

The interface and the bots read the simulation only through `CommandView`.
Projections apply the same rules to known information, so they are exact unless
the swarm does something not yet seen. The tests check both.

## Balance

`bun run balance [games] [variants,...] [bots,...]` plays many sectors in
parallel. A variant is a difficulty with optional changes, such as
`hard+growth=1.1+nests=2`. The difficulties are in `DIFFICULTIES` in
`src/sim/rules.ts`.

Wins over 60 sectors:

| Bot | Easy | Normal | Hard | Brutal | Plays like |
| --- | --- | --- | --- | --- | --- |
| `strategist` | 100% | 98% | 88% | 70% | Plans on projections, every year |
| `casual` | 100% | 90% | 60% | 22% | The same, but looks in every five years |
| `naive` | 0% | 0% | 0% | 0% | Treats old news as current, never defends |
| `passive` | 0% | 0% | 0% | 0% | Does nothing |
