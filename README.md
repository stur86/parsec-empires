# Parsec Empires

A minimalist space strategy game in which light speed limits what you know and
how fast you can act. You command from a single star. A system 6 light years away is seen
as it was 6 years ago, and an order sent there arrives 6 years from now.

## Run

```
bun install
bun run dev        # http://localhost:3000, or set PORT
bun run build      # static copy in dist/
bun test
bun run typecheck
```

`?seed=7&swarm=hard` in the address picks a sector and a difficulty. Adding `&auto` lets a bot play it.
The seed can also be typed under New Game, Advanced Settings.

## Rules

- Systems spawn ships at a fixed rate up to capacity. Empty ones go to whoever arrives.
- Fleets jump up to 5 LY: human ones at 0.6c, swarm ones slower.
- Where both sides meet, each loses ships in proportion to the other's numbers
  until one is left, who takes the system.
- An ongoing order makes a system send everything above a reserve to a neighbour
  (sending 25% keeps 75% of capacity in reserve), each time a worthwhile group
  has gathered. It travels at light speed too, and lapses if the system falls.
- Each nest acts alone on what it can see from where it is: settle an empty neighbour, else strike a human system that looks
  weaker, else, when full, drift to another nest.
- You win when the light of the last nest's end reaches you. You lose if your home star falls.

## Code

| Path | Role |
| --- | --- |
| `src/sim/rules.ts` | Every tunable number, and what happens within one system |
| `src/sim/sim.ts` | The truth: state, history, fleets, orders in transit |
| `src/sim/swarm.ts` | The enemy |
| `src/sim/view.ts` | `CommandView`: the truth cut at the past light cone, and projections |
| `src/sim/bots.ts` | Stand-in players for balancing |
| `src/ui/`, `src/main.ts` | Map, charts, panels, sound, input |
| `music/light-lag.json`, `music/old-light.json` | The game's and the menu's music, as Simple Studio songs |
| `art/` | The studio's logo as designed; `public/lightcone.svg` is the version that draws itself |
| `public/intro-1.svg` to `intro-6.svg` | The intro's pictures; its text is in `src/ui/splash.ts` |
| `public/menu.mp3` | The menu's music as audio |
| `public/music.mp3` | The game's music as audio, with half a second of the loop's other end on both sides (see `src/ui/sound.ts`) |

The interface and the bots reach the simulation's state only through `CommandView`.
Projections run the same rules forward from known information, so they are
exact unless the swarm does something not yet seen; the tests check both.

## Balance

`bun run balance [games] [variants,...] [bots,...]` plays many sectors in
parallel. A variant is a difficulty with optional changes, such as
`hard+growth=1.1+nests=2`. The difficulties are in `DIFFICULTIES` in
`src/sim/rules.ts`; Advanced Settings on the New Game page also sets each power by itself.

Wins over 60 sectors:

| Bot | Easy | Normal | Hard | Brutal | Plays like |
| --- | --- | --- | --- | --- | --- |
| `strategist` | 100% | 97% | 92% | 70% | Plans on projections, every year |
| `casual` | 98% | 83% | 67% | 22% | The same, but looks in every five years |
| `naive` | 5% | 3% | 0% | 0% | Treats old news as current, never defends |
| `passive` | 0% | 0% | 0% | 0% | Does nothing |
