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

`?seed=7&swarm=hard&map=ring` in the address picks a sector, a difficulty and a map type (`disc`, `ring`,
`holes`, `clusters`, `triangle` or `midway`). `&size=large` or `&size=huge` makes it bigger,
`&nebulas=few` or `&nebulas=many` adds nebulas, and `&auto` lets a bot play.

## Rules

- There are six map types: a disc, a ring, a disc with starless holes, two clusters joined by one or two corridors,
  a triangle of clusters, and midway: three clusters in a row, where the big central one starts empty.
  Light crosses the gaps in a straight line; ships have to go around.
- Systems spawn ships at a fixed rate up to capacity. Empty ones go to whoever arrives.
- Fleets jump up to 5 LY: human ones at 0.6c, swarm ones slower.
- In battle, each side loses ships in proportion to the other's numbers. The survivor takes the system.
  Battles are slower on lower difficulties, which leaves more time to react but does not change who wins.
- Ships of both sides cross nebulas at half speed. Light and orders are not slowed.
- Orders can name any system. Ships take the fastest route, passing through friendly and empty systems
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
| `src/sim/nebula.ts` | Nebulas, and how they slow the jumps through them |
| `src/sim/swarm.ts` | The enemy |
| `src/sim/server.ts` | Runs a match and its clock, takes orders, tells the player what their Command can see |
| `src/sim/client.ts` | One player's record of the match, built from the server's updates |
| `src/sim/protocol.ts` | The messages between the two |
| `src/sim/view.ts` | `CommandView`: what Command can see, and projections |
| `src/sim/bots.ts` | Bots for balancing |
| `src/net/` | The direct connection between two players, and the codes that set it up |
| `src/ui/lobby.ts` | The pages where players exchange codes. There is no match for two yet |
| `src/ui/`, `src/main.ts` | Map, charts, panels, sound, input |
| `music/light-lag.json`, `music/old-light.json` | The game's and the menu's music, as Simple Studio songs |
| `art/` | Original studio logo; `public/lightcone.svg` is the animated version |
| `public/intro-1.svg` to `intro-6.svg` | Intro pictures; the text is in `src/ui/splash.ts` |
| `public/menu.mp3` | Menu music |
| `public/music.mp3` | Game music, padded for looping (see `src/ui/sound.ts`) |

The interface and the bots read the match only through `CommandView`. In the game it reads from a `Client`,
which never receives what its player cannot know yet. Every update holds the whole visible picture, plus the
history since the last tick the client confirmed, and the client repeats its orders until they are confirmed.
So lost, repeated or late messages do no lasting harm.
Projections apply the same rules to known information, so they are exact unless
the swarm does something not yet seen. The tests check both.

## Balance

`bun run balance [games] [variants,...] [bots,...]` plays many sectors in
parallel. A variant is a difficulty with optional changes, such as
`hard+growth=1.1+nests=2` or `hard+map=ring+size=large+nebulas=few`. The difficulties are in `DIFFICULTIES` in
`src/sim/rules.ts`.

Wins over 60 sectors:

| Bot | Easy | Normal | Hard | Brutal | Plays like |
| --- | --- | --- | --- | --- | --- |
| `strategist` | 100% | 98% | 88% | 70% | Plans on projections, every year |
| `casual` | 100% | 90% | 60% | 22% | The same, but looks in every five years |
| `naive` | 0% | 0% | 0% | 0% | Treats old news as current, never defends |
| `passive` | 0% | 0% | 0% | 0% | Does nothing |

Those are for the standard disc. The `router` bot, which sends reserves along whole routes, on other maps
(over 60 sectors for the first three, 30 for the rest; a game counts as undecided after 400 years):

| Map | Normal | Hard | Median length of a win on Normal |
| --- | --- | --- | --- |
| `ring` | 85% | 70% | 204 years |
| `holes` | 100% | 100% | 144 years |
| `clusters` | 90% | 83% | 223 years |
| `triangle` | 97% | 77% | 201 years |
| `midway` | 93% | 83% | 291 years |
| `disc`, large | 100% | | 154 years |
| `disc`, huge | 100% | | 199 years |
| `disc`, few nebulas | 100% | 100% | 122 years |
| `disc`, many nebulas | 100% | 97% | 124 years |
