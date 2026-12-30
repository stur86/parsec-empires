import { strategist } from "./sim/bots";
import {
  contested, DIFFICULTIES, DT, HUMAN, MAP_SIZES, NEBULAS, NEUTRAL, OTHER, passable, RULES, SHIPS, SWARM, TOPOLOGIES,
  type Difficulty, type Garrison, type MapSize, type Mode, type NebulaLevel, type Policy, type Ships, type SwarmPowers, type Topology, type Trip,
} from "./sim/rules";
import { LocalMatch, RemoteMatch, type Match } from "./net/match";
import type { Client } from "./sim/client";
import type { Settings } from "./sim/protocol";
import type { SimEvent, Task } from "./sim/sim";
import { CommandView } from "./sim/view";
import { Chart, FUTURE_YEARS } from "./ui/chart";
import { Lobby } from "./ui/lobby";
import { startSign } from "./ui/logo";
import { MapRenderer, type Aim } from "./ui/map";
import { splash } from "./ui/splash";
import { bleep, blip, isMuted, setMusic, setMuted } from "./ui/sound";
import { COLORS, factionColor, FIRST_YEAR } from "./ui/theme";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("map");
/** Empty for a random sector. */
const seedInput = $<HTMLInputElement>("n-seed");
const map = new MapRenderer(canvas);
const systemChart = new Chart($("r-chart"), showTip);
const sectorChart = new Chart($("sector-chart"), showTip);
/** `?auto` lets the balancing bot play, to watch or to debug. */
const AUTOPLAY = new URLSearchParams(location.search).has("auto");
const SPEEDS = [0, 0.5, 1, 2.5];

let match: Match;
let client: Client;
let view: CommandView;
let seed = 0;
let resumeSpeed = 0.5;
let fraction = 0.5;
/** For the next game; the one being played keeps its own in `client.powers`. */
let powers: SwarmPowers = { ...DIFFICULTIES.normal };
/** Also for the next game. */
let mapType: Topology | "random" = "disc";
let mapSize: MapSize = "standard";
let nebulas: NebulaLevel = "none";
/** For the next match for two. */
let matchMode: Exclude<Mode, "solo"> = "pvp";
/** Whether a duel has the swarm too. */
let duelSwarm = false;
/** Whether the game being played is for two. */
let forTwo = false;
/** What a drag or right-click on the map gives. */
const ORDER_TYPES = ["instant", "standing"] as const;
type OrderType = (typeof ORDER_TYPES)[number];
let orderType: OrderType = "instant";
let selected: number | null = null;
let hovered: number | null = null;
let aim: Aim | null = null;
/** The trip that a right-click would order. */
let preview: { from: number; trip: Trip } | null = null;
/** How far to project, in years: at least until an order sent now has reached every system. */
let horizon = FUTURE_YEARS;
let over = false;
/** False on the title screen. */
let started = false;
/** Speed to go back to when the menu closes. Null leaves it alone: a match for two goes on meanwhile. */
let menuSpeed: number | null = 0.5;

// ---------------------------------------------------------------- game flow

/** What the new game page says. */
const chosenSettings = (nextSeed: number, mode: Mode = "solo"): Settings => ({
  mode, swarm: mode !== "pvp" || duelSwarm,
  seed: nextSeed, powers: { ...powers }, size: mapSize, nebulas,
  topology: mapType === "random" ? TOPOLOGIES[Math.floor(Math.random() * TOPOLOGIES.length)] : mapType,
});

/** Puts a match on the screen in place of the last one. */
function show(next: Match): void {
  match?.stop();
  match = next;
  client = match.client;
  const { settings } = client;
  seed = settings.seed;
  forTwo = settings.mode !== "solo";
  match.onlost = () => {
    if (!over) finish("SIGNAL LOST", COLORS.dim, "The other player left, or the connection failed.");
  };
  view = new CommandView(client);
  horizon = Math.max(FUTURE_YEARS, Math.ceil(Math.max(...view.systems.map((s) => s.dist))) + 3);
  over = false;
  setOrderType("instant");
  selected = view.home;
  hovered = aim = preview = null;
  heardTick = botYear = 0;
  logKey = "";
  const sides: Partial<Record<keyof Ships, string>> = {
    human: forTwo ? "You" : "Human",
    ...(forTwo ? { other: otherName() } : {}),
    ...(settings.swarm ? { swarm: "Swarm" } : {}),
  };
  sectorChart.sides = systemChart.sides = sides;
  for (const side of ["human", "other", "swarm"] as const)
    for (const el of document.querySelectorAll<HTMLElement>(`.legend .${side}`)) {
      el.textContent = sides[side] ?? "";
      el.hidden = !(side in sides);
    }
  $("mode-row").hidden = !forTwo;
  $("mode").textContent = settings.mode === "coop" ? "Coop" : "PvP";
  $("difficulty").textContent = settings.swarm ? difficultyName(client.powers) : "No swarm";
  $("difficulty").title = settings.swarm ? describePowers(client.powers) : describeBattle(client.powers);
  $("map-name").textContent = mapName(settings.topology, settings.size);
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-speed]"))
    if (b.dataset.speed !== "0")
      b.title = match.hosting ? `${b.dataset.speed} year${b.dataset.speed === "1" ? "" : "s"} per second`
        : "Resume. The host sets the speed.";
  map.reset(view.systems, view.home);
  if (!forTwo) setSpeed(0);
  refresh();
}

/** A game for one player. */
const newGame = (nextSeed: number) => show(new LocalMatch(chosenSettings(nextSeed)));

/** Matches for two start paused. */
function startMatch(next: Match): void {
  show(next);
  started = true;
  document.body.classList.remove("title-screen");
  closeOverlay(null);
  bleep();
}

/** Back to the title screen. */
function leaveMatch(): void {
  started = false;
  document.body.classList.add("title-screen");
  newGame(randomSeed());
  showPage("menu");
}

function startGame(nextSeed: number): void {
  newGame(nextSeed);
  const { topology, size, nebulas: level } = client.settings;
  started = true;
  history.replaceState(null, "", `?seed=${seed}&swarm=${encodePowers(powers)}` +
    `${topology === "disc" ? "" : `&map=${topology}`}` +
    `${size === "standard" ? "" : `&size=${size}`}` +
    `${level === "none" ? "" : `&nebulas=${level}`}${AUTOPLAY ? "&auto" : ""}`);
  document.body.classList.remove("title-screen");
  closeOverlay(0.5);
}

const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1);

const mapName = (type: Topology, size: MapSize) =>
  capitalize(type) + (size === "standard" ? "" : `, ${size}`);

function setMatchMode(mode: Exclude<Mode, "solo">, swarm: boolean): void {
  matchMode = mode;
  duelSwarm = swarm;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-mode]"))
    b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  const box = $<HTMLInputElement>("n-swarm");
  box.checked = mode === "coop" || swarm;
  box.disabled = mode === "coop";
  showSwarmSettings();
}

/** The swarm's own settings are of no use without it. They stay in place, so that nothing moves. */
function showSwarmSettings(): void {
  const off = !$("n-match").hidden && matchMode === "pvp" && !duelSwarm;
  $("page-new").classList.toggle("no-swarm", off);
  for (const b of document.querySelectorAll<HTMLButtonElement>(".swarm-only button")) b.disabled = off;
}

function setMap(type: Topology | "random", size: MapSize, level: NebulaLevel): void {
  mapType = type;
  mapSize = size;
  nebulas = level;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-map]"))
    b.setAttribute("aria-pressed", String(b.dataset.map === type));
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-size]"))
    b.setAttribute("aria-pressed", String(b.dataset.size === size));
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-nebulas]"))
    b.setAttribute("aria-pressed", String(b.dataset.nebulas === level));
}

// Powers are kept in the address, so that a sector can be shared or reloaded.
const POWER_KEYS = ["growth", "speed", "thinkEvery", "nests", "battle"] as const;

const presetOf = (p: SwarmPowers) =>
  (Object.keys(DIFFICULTIES) as Difficulty[])
    .find((d) => POWER_KEYS.every((k) => DIFFICULTIES[d][k] === p[k]));

function difficultyName(p: SwarmPowers): string {
  const d = presetOf(p);
  return d ? capitalize(d) : "Custom";
}

const describePowers = (p: SwarmPowers) =>
  `Swarm: ${p.growth * 100}% spawn rate, ${p.speed}c fleets, acts every ${p.thinkEvery} years, ` +
  `${p.nests} nest${p.nests > 1 ? "s" : ""}. ${describeBattle(p)}`;

const describeBattle = (p: SwarmPowers) => `Battles at ${p.battle * 100}% speed.`;

const encodePowers = (p: SwarmPowers) =>
  presetOf(p) ?? POWER_KEYS.map((k) => p[k]).join("_");

const powerButtons = (k: keyof SwarmPowers) =>
  [...document.querySelectorAll<HTMLButtonElement>(`[data-power="${k}"]`)];

function decodePowers(text: string | null): SwarmPowers {
  if (text && Object.hasOwn(DIFFICULTIES, text)) return { ...DIFFICULTIES[text as Difficulty] };
  const values = (text ?? "").split("_").map(Number);
  if (values.length === 4) values.push(1); // Links from before battle speed was a setting.
  // Only values the new game page offers: anything else may not be playable.
  const valid = values.length === POWER_KEYS.length &&
    POWER_KEYS.every((k, i) => powerButtons(k).some((b) => Number(b.dataset.value) === values[i]));
  if (!valid) return { ...DIFFICULTIES.normal };
  const [growth, speed, thinkEvery, nests, battle] = values;
  return { growth, speed, thinkEvery, nests, battle };
}

/** A shared or reloaded address names a sector, its map, and the swarm's powers in it. */
const linkedSeed = Number(new URLSearchParams(location.search).get("seed")) || 0;
const linkedPowers = decodePowers(new URLSearchParams(location.search).get("swarm"));
const linkedMap = TOPOLOGIES.find((t) => t === new URLSearchParams(location.search).get("map")) ?? "disc";
const linkedSize = (Object.keys(MAP_SIZES) as MapSize[])
  .find((s) => s === new URLSearchParams(location.search).get("size")) ?? "standard";
const linkedNebulas = (Object.keys(NEBULAS) as NebulaLevel[])
  .find((n) => n === new URLSearchParams(location.search).get("nebulas")) ?? "none";

function setPowers(p: SwarmPowers): void {
  powers = { ...p };
  const preset = presetOf(p);
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-difficulty]"))
    b.setAttribute("aria-pressed", String(b.dataset.difficulty === preset));
  for (const k of POWER_KEYS)
    for (const b of powerButtons(k))
      b.setAttribute("aria-pressed", String(Number(b.dataset.value) === p[k]));
}

const randomSeed = () => 1 + Math.floor(Math.random() * 99999);

// ------------------------------------------------------------------- menus

/** The new game page is also where a host chooses the settings of a match. */
const PAGES = ["menu", "new", "help", "end", "multi", "host", "join"] as const;
type Page = (typeof PAGES)[number];
const HUD = ["sector", "clock", "order-types", "log", "report"];

function showPage(page: Page): void {
  holdRaze(false);
  if (!["host", "join"].includes(page)) lobby.leave();
  // The other player has the result by now.
  if (over && page !== "end") match.stop();
  for (const p of PAGES) $(`page-${p}`).hidden = p !== page;
  const playing = started && !over;
  $("m-continue").hidden = $("m-keys").hidden = !playing;
  $("m-leave").hidden = !playing || !forTwo;
  $("m-new").hidden = $("m-multi").hidden = playing && forTwo;
  $("m-linked").hidden = started || !linkedSeed;
  if (page === "new") {
    seedInput.value = "";
    $("n-same").hidden = !started && !linkedSeed;
    $("n-same").textContent = `Reuse ${seed}`;
    // Shows custom settings, which match no difficulty button.
    $<HTMLDetailsElement>("n-advanced").open = !presetOf(powers);
  }
  for (const id of HUD) $(id).inert = true;
  $("overlay").classList.toggle("solid", !started);
  $("overlay").hidden = false;
  updateMusic();
  const el = $(`page-${page}`);
  (el.querySelector<HTMLElement>(".primary:not([hidden])") ?? el.querySelector<HTMLElement>("button:not([hidden])"))?.focus();
}

/** The new game page, for one player or to host a match. */
function showSettings(hosting: boolean): void {
  $("new-title").textContent = hosting ? "Match Settings" : "New Game";
  $("n-start").hidden = hosting;
  $("n-host").hidden = !hosting;
  $("n-match").hidden = !hosting;
  showSwarmSettings();
  $("n-back").dataset.back = hosting ? "multi" : "";
  showPage("new");
}

function goBack(target: string | undefined): void {
  if (target === "settings") showSettings(true);
  else showPage(target === "multi" ? "multi" : "menu");
}

const lobby = new Lobby({
  hosted: (guest, settings) => startMatch(new LocalMatch(settings, guest)),
  joined: (host, { welcome, update }) => startMatch(new RemoteMatch(host, welcome, update)),
});
// So that the other player hears of it at once.
addEventListener("pagehide", () => match.stop());

function closeOverlay(nextSpeed: number | null): void {
  $("overlay").hidden = true;
  updateMusic();
  for (const id of HUD) $(id).inert = false;
  (document.activeElement as HTMLElement | null)?.blur();
  if (nextSpeed !== null) setSpeed(nextSpeed);
}

/** Pausing or opening the menu keeps the game's music. Hidden tabs are silent. */
const updateMusic = () => setMusic(document.hidden ? null : started && !over ? "game" : "menu");
document.addEventListener("visibilitychange", updateMusic);

function openMenu(): void {
  menuSpeed = forTwo ? null : client.speed;
  drag = aim = preview = null;
  showTip(null, 0, 0);
  if (!forTwo) setSpeed(0);
  showPage("menu");
}

function toggleSound(): void {
  setMuted(!isMuted());
  showSound();
}

const showSound = () => ($("m-sound").textContent = `Sound: ${isMuted() ? "Off" : "On"}`);

function setSpeed(s: number): void {
  // A guest can only resume, at the host's speed.
  if (s > 0 && !match.hosting) {
    if (client.speed > 0) return;
    s = resumeSpeed;
  }
  client.setSpeed(s);
  refreshSpeed();
}

/** The other player may have changed it. */
function refreshSpeed(): void {
  const { speed } = client;
  if (speed > 0) resumeSpeed = speed;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-speed]"))
    b.setAttribute("aria-pressed", String(Number(b.dataset.speed) === speed));
  $("clock-note").textContent = !forTwo || over ? ""
    : match.quiet() ? "Waiting for the other player…"
    : speed ? "" : "Paused. Either player can resume.";
}

function setFraction(f: number): void {
  fraction = f;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-fraction]"))
    b.setAttribute("aria-pressed", String(Number(b.dataset.fraction) === f));
}

const showEnding = startSign($("e-title"), { lines: [{ text: "VICTORY", color: COLORS.victory }], glow: COLORS.victory });

function finish(title: string, color: string, text: string): void {
  over = true;
  bleep();
  drag = aim = preview = null;
  showTip(null, 0, 0);
  refreshSpeed();
  $("e-title").ariaLabel = title;
  showEnding({ lines: [{ text: title, color }], glow: color, effect: title === "VICTORY" ? "shine" : "tear" });
  $("e-text").textContent = text;
  $("e-new").textContent = forTwo ? "New Match" : "New Game";
  $("e-again").hidden = forTwo;
  showPage("end");
}

/** How the match ended, for this player. */
function ending(): string {
  const years = Math.round(view.time);
  const name = (id: number) => view.systems[id].name;
  if (client.outcome === "won")
    return client.settings.mode === "pvp" ? `Your opponent lost ${name(view.rival!)} after ${years} years.`
      : `The last swarm nest was destroyed. The war took ${years} years.`;
  const { owner } = view.known(view.home);
  // The news of a teammate's fall has not reached us by light.
  if (owner === HUMAN) return `Your teammate lost ${name(view.rival!)} after ${years} years.`;
  return `${owner === SWARM ? "The swarm" : "Your opponent"} took ${name(view.home)} after ${years} years.`;
}

function order(from: number, trip: Trip): void {
  if (over || !canSend(from, trip.to)) return;
  if (orderType === "standing") {
    const policy = { ...trip, keep: 1 - fraction };
    const { policy: old } = view.intendedPolicy(from);
    if (JSON.stringify(old) !== JSON.stringify(policy)) view.issue(from, { kind: "standing", policy });
  } else view.send(from, trip, fraction);
  blip();
  preview = null;
  showTip(null, 0, 0);
  refresh();
}

function setOrderType(type: OrderType): void {
  orderType = type;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-order]"))
    b.setAttribute("aria-pressed", String(b.dataset.order === type));
  showTip(null, 0, 0);
}

const canSend = (from: number, to: number) =>
  from !== to && view.commandable(view.project(horizon), from);

// ------------------------------------------------------------------ panels

const year = (t: number) => (FIRST_YEAR + t).toFixed(1);
const otherName = () => (view.allied ? "Teammate" : "Opponent");
const factionName = (o: number) =>
  o === NEUTRAL ? "Uninhabited" : o === SWARM ? "Swarm" : o === OTHER ? otherName() : forTwo ? "Yours" : "Human";
/** Goes before "ships". */
const shipsOf = (o: number) =>
  o === SWARM ? "swarm" : o === OTHER ? otherName().toLowerCase() : forTwo ? "own" : "human";

function describe(g: Garrison): string {
  const battle = contested(g, view.allied);
  const count = (side: typeof HUMAN | typeof SWARM | typeof OTHER) => {
    const n = g[SHIPS[side]];
    const whose = side === HUMAN && forTwo ? "yours" : shipsOf(side);
    return n > 0 ? [`${battle ? Math.ceil(n) : Math.round(n)} ${whose}`] : [];
  };
  if (battle) {
    const players = [...count(HUMAN), ...count(OTHER)];
    return [...(view.allied ? [players.join(" + ")] : players), ...count(SWARM)].join(" v ");
  }
  if (g.owner === NEUTRAL) return "empty";
  return [...count(HUMAN), ...count(OTHER), ...count(SWARM)].join(" + ") || `0 ${shipsOf(g.owner)}`;
}

function refresh(): void {
  const p = view.project(horizon);
  $("year").textContent = year(view.time);
  const owners = view.systems.map((s) => view.known(s.id).owner);
  const count = (o: number) => owners.filter((x) => x === o).length;
  const held = ([HUMAN, OTHER, SWARM] as const)
    .filter((o) => (o === OTHER ? forTwo : o === HUMAN || client.settings.swarm));
  const inWords = held.map((o) => `${count(o)} ${o === HUMAN && forTwo ? "yours" : shipsOf(o)}`).join(", ");
  if (held.length < 3) $("held").textContent = inWords;
  else {
    // No room for words. The legend below explains the colours.
    $("held").replaceChildren(...held.flatMap((o, k) => {
      const n = document.createElement("span");
      n.textContent = String(count(o));
      n.style.color = factionColor(o);
      return k ? [" / ", n] : [n];
    }));
    $("held").title = inWords;
  }
  refreshSpeed();
  sectorChart.update({
    now: view.tick,
    knownTick: p.totals.start,
    at: (t) => view.pastTotals(t) ?? {
      human: p.totals.human[t - p.totals.start], swarm: p.totals.swarm[t - p.totals.start],
      other: p.totals.other[t - p.totals.start],
    },
  });
  refreshLog();
  $("report").hidden = selected === null;
  if (selected !== null) refreshReport(selected);
}

function refreshReport(id: number): void {
  const p = view.project(horizon);
  const s = view.systems[id];
  const seen = view.known(id);
  $("r-name").textContent = s.name;
  const owner = $("r-owner");
  owner.textContent = factionName(seen.owner);
  owner.style.setProperty("--c", factionColor(seen.owner));
  $("r-dist").textContent = id === view.home ? "Command" : `${s.dist.toFixed(1)} LY`;
  $("r-light").textContent =
    id === view.home ? "live"
    : view.knownTick(id) < 0 ? "initial survey"
    : year(view.knownTick(id) * DT);
  $("r-seen").textContent = describe(seen);
  $("r-now").textContent = describe(view.expected(p, id, view.tick));
  const rate = s.rate * (seen.owner === SWARM ? client.powers.growth : 1);
  const { razed } = view.expected(p, id, view.tick);
  $("r-eco").textContent = `${s.capacity} / ${(razed > view.tick ? 0 : rate).toFixed(1)}/yr`;
  $("r-razed").textContent = razed > view.tick ? `none until ${year(razed * DT)}` : "";
  systemChart.update({
    now: view.tick,
    knownTick: p.start[id],
    at: (t) => view.past(id, t) ?? view.expected(p, id, t),
    capacity: s.capacity,
    orderTick: id === view.home ? undefined : view.tick + Math.round(view.schedule(id, id).exec / DT),
  });

  const until = (tick: number) => `${((tick - view.tick) * DT).toFixed(1)} yr`;
  const incoming = [
    ...view.pendingOrders()
      .filter((o) => o.from === id && o.execTick > view.tick)
      .map((o) => ({ tick: o.execTick, text: describeOrder(o.task) })),
    ...p.fleets
      .filter((f) => f.to === id && f.arriveTick > view.tick)
      .map((f) => ({
        tick: f.arriveTick,
        text: `${f.observed ? "" : "~"}${f.ships} ${shipsOf(f.side)} ships` +
          (f.onward.length ? `, on to ${view.systems[f.onward[f.onward.length - 1]].name}` : ""),
      })),
  ].sort((a, b) => a.tick - b.tick);
  $("r-incoming").replaceChildren(...(incoming.length ? incoming : [null]).map((item) => {
    const li = document.createElement("li");
    if (item) {
      const when = document.createElement("span");
      when.textContent = until(item.tick);
      li.append(when, item.text);
    } else li.textContent = "None";
    return li;
  }));

  const commandable = view.commandable(p, id);
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-fraction]")) b.disabled = !commandable;
  const razeButton = $<HTMLButtonElement>("r-raze");
  // Only for the owner, though ships at a teammate's system can be commanded.
  const ours = [view.tick, view.tick + Math.round(view.schedule(id, id).exec / DT)]
    .some((t) => view.expected(p, id, t).owner === HUMAN);
  razeButton.disabled = !commandable || id === view.home || (view.allied && !ours) ||
    view.pendingOrders().some((o) => o.from === id && o.task.kind === "raze");
  if (razeButton.disabled) holdRaze(false);
  razeButton.title = `Hold to stop production here for ${RULES.razeYears} years, whoever holds the system. ` +
    `Order received in ${view.schedule(id, id).exec.toFixed(1)} yr.`;
  const { policy, confirmed } = view.intendedPolicy(id);
  const active = commandable ? policy : null;
  $<HTMLButtonElement>("r-clear").disabled = !active;
  $("r-standing").textContent = active ? describePolicy(active) : "None";
  $("r-standing").classList.toggle("unconfirmed", !!active && !confirmed);
  $("r-standing").title = active && !confirmed ? "Sent, not yet seen in effect" : "";
}

const describePolicy = (p: Policy) => `to ${view.systems[p.to].name}, keep ${p.keep * 100}%`;

function describeOrder(task: Task): string {
  if (task.kind === "send") return `Order: send ${task.fraction * 100}% to ${view.systems[task.to].name}`;
  if (task.kind === "raze") return "Order: raze";
  return task.policy ? `Order: standing ${describePolicy(task.policy)}` : "Order: clear standing order";
}

function eventText(e: SimEvent): string {
  const at = view.systems[e.at].name;
  const to = e.to === undefined ? "" : view.systems[e.to].name;
  switch (e.kind) {
    case "taken": {
      if (e.side === HUMAN) return e.before === NEUTRAL ? `${at} settled` : `${at} captured`;
      const who = factionName(e.side!);
      if (e.before === NEUTRAL) return `${who} settles ${at}`;
      if (e.before === HUMAN) return `${at} lost to the ${who.toLowerCase()}`;
      return `${who} captures ${at}`;
    }
    case "battle": return `Battle at ${at}`;
    case "held": return e.side === HUMAN ? `${at} held` : `${factionName(e.side!)} holds ${at}`;
    case "launch":
    case "relay": return `${e.ships} ${e.side === HUMAN ? "ships" : shipsOf(e.side!)}: ${at} to ${to}`;
    case "halted": return `${e.ships} ships for ${to} join battle at ${at}`;
    case "standing":
      return e.to === undefined ? `${at} ends standing order` : `${at} begins sending to ${to}`;
    case "razed": return `${at} razed`;
    case "order-failed": return `Order failed at ${at}`;
  }
}

/** Ships of anyone else setting off. */
const incomingLaunch = (e: SimEvent) => e.kind === "launch" && e.side !== HUMAN;
/** Leaves out routine relays, and launches of others not aimed at us. */
const relevant = (e: SimEvent) =>
  e.kind !== "relay" && (!incomingLaunch(e) || view.known(e.to!).owner === HUMAN);
/** Whether it is bad news for us. */
function alarming(e: SimEvent): boolean {
  switch (e.kind) {
    case "halted":
    case "order-failed": return true;
    case "taken": return e.before === HUMAN || (view.allied && e.before === OTHER);
    case "launch": return e.side === SWARM || (e.side === OTHER && !view.allied);
    // Others also fight without us.
    case "battle": return view.allied || (view.past(e.at, e.tick)?.human ?? 1) > 0;
    default: return false;
  }
}
let logKey = "";
/** Reports that arrived up to this tick have had their sound. */
let heardTick = 0;

function refreshLog(): void {
  const reports = view.events().filter(relevant);
  if (reports.some((e) => e.seenTick > heardTick && alarming(e))) bleep();
  heardTick = view.tick;
  const events = reports.slice(-7).reverse();
  const key = seed + events.map((e) => `${e.kind}${e.tick}${e.at}`).join();
  if (key === logKey) return;
  logKey = key;
  const items = events.map((e) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    const when = document.createElement("span");
    when.textContent = year(e.tick * DT);
    const what = document.createElement("span");
    what.textContent = eventText(e);
    b.append(when, what);
    b.title = `${eventText(e)}\nHappened ${year(e.tick * DT)}, seen ${year(e.seenTick * DT)}`;
    b.classList.toggle("alert", alarming(e));
    b.onclick = () => select(incomingLaunch(e) ? e.to! : e.at);
    li.append(b);
    return li;
  });
  if (!items.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "None";
    items.push(li);
  }
  $("log-list").replaceChildren(...items);
}

function select(id: number | null): void {
  selected = id;
  preview = null;
  holdRaze(false);
  refresh();
}

function showTip(text: string | null, x: number, y: number): void {
  const tip = $("tip");
  tip.hidden = text === null;
  if (text === null) return;
  tip.textContent = text;
  const { offsetWidth: w, offsetHeight: h } = tip;
  tip.style.left = `${Math.max(4, Math.min(innerWidth - w - 4, x + 16))}px`;
  tip.style.top = `${y + 18 + h > innerHeight ? y - h - 12 : y + 18}px`;
}

/** What an order sent this instant would set in motion, and when. */
function forecast(from: number, trip: Trip): string {
  const p = view.project(horizon);
  const plan = view.schedule(from, trip);
  const { to } = trip;
  const names = plan.stops.slice(0, -1).map((s) => view.systems[s.id].name);
  const blocked = plan.stops.slice(0, -1).find((s) => !passable(view.expected(p, s.id, s.tick), HUMAN, view.allied));
  const via = [
    ...(names.length ? [`Via ${names.join(", ")}`] : []),
    ...(plan.lost >= 0.05 ? [`Nebula          +${plan.lost.toFixed(1)} yr, included below`] : []),
    ...(blocked ? [`Stops at ${view.systems[blocked.id].name}: ${view.rival !== null && !view.allied ? "enemy" : "swarm"} expected`] : []),
  ];
  if (orderType === "standing") {
    const reserve = Math.round(view.systems[from].capacity * (1 - fraction));
    return [
      `${view.systems[from].name} to ${view.systems[to].name}, standing: all ships above ${reserve}`,
      ...via,
      `Order received  +${plan.exec.toFixed(1)} yr`,
      `First landing   +${plan.arrive.toFixed(1)} yr or later`,
      `Seen here       +${plan.confirm.toFixed(1)} yr or later`,
    ].join("\n");
  }
  const ships = Math.floor(
    view.expected(p, from, view.tick + Math.round(plan.exec / DT)).human * fraction);
  const there = view.expected(p, to, plan.arriveTick);
  return [
    `${view.systems[from].name} to ${view.systems[to].name}: ${fraction * 100}%, ~${ships} ships`,
    ...via,
    `Order received  +${plan.exec.toFixed(1)} yr`,
    `Fleet lands     +${plan.arrive.toFixed(1)} yr, target ~${describe(there)}`,
    `Seen here       +${plan.confirm.toFixed(1)} yr`,
  ].join("\n");
}

// ------------------------------------------------------------------- input

let drag: { x: number; y: number; from: number | null; moved: boolean } | null = null;

canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  drag = { x: e.clientX, y: e.clientY, from: map.pick(view, e.clientX, e.clientY), moved: false };
});

canvas.addEventListener("pointermove", (e) => {
  hovered = map.pick(view, e.clientX, e.clientY);
  canvas.classList.toggle("over", hovered !== null);
  if (drag) {
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    if (!drag.moved && drag.from !== null && view.commandable(view.project(horizon), drag.from))
      select(drag.from);
    drag.moved = true;
    if (drag.from === null) {
      map.pan(dx, dy);
      drag.x = e.clientX;
      drag.y = e.clientY;
      return;
    }
    if (!view.commandable(view.project(horizon), drag.from)) return;
    const trip = hovered !== null && canSend(drag.from, hovered) ? view.route(drag.from, hovered) : null;
    aim = { from: drag.from, x: e.clientX, y: e.clientY, trip };
    showTip(trip && forecast(drag.from, trip), e.clientX, e.clientY);
    return;
  }
  preview = selected !== null && hovered !== null && canSend(selected, hovered)
    ? { from: selected, trip: view.route(selected, hovered) } : null;
  showTip(preview && forecast(preview.from, preview.trip), e.clientX, e.clientY);
});

const release = (e: PointerEvent) => {
  if (!drag) return;
  if (!drag.moved) select(drag.from);
  else if (e.type === "pointerup" && aim?.trip) order(aim.from, aim.trip);
  drag = aim = null;
  showTip(null, 0, 0);
};
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("pointerleave", () => {
  if (drag) return;
  hovered = preview = null;
  showTip(null, 0, 0);
});

canvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const to = map.pick(view, e.clientX, e.clientY);
  if (selected !== null && to !== null && to !== selected) order(selected, view.route(selected, to));
});

canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  map.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0012));
}, { passive: false });

/** After a mouse click, give Space back to the pause shortcut. */
const releaseFocus = (b: HTMLElement, e: MouseEvent) => e.detail > 0 && b.blur();

for (const b of document.querySelectorAll<HTMLButtonElement>("[data-speed]"))
  b.onclick = (e) => {
    if (!over) setSpeed(Number(b.dataset.speed));
    releaseFocus(b, e);
  };
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-fraction]"))
  b.onclick = (e) => {
    setFraction(Number(b.dataset.fraction));
    releaseFocus(b, e);
  };

for (const b of document.querySelectorAll<HTMLButtonElement>("[data-order]"))
  b.onclick = (e) => {
    setOrderType(b.dataset.order as OrderType);
    releaseFocus(b, e);
  };
$("r-clear").onclick = (e) => {
  if (!over && selected !== null) view.issue(selected, { kind: "standing", policy: null });
  releaseFocus($("r-clear"), e);
  refresh();
};

/** The button fills while held, and razes once full. The style sheet sets the time. */
function holdRaze(on: boolean): void {
  $("r-raze").classList.toggle("holding", on);
}

{
  const button = $<HTMLButtonElement>("r-raze");
  const cancel = () => holdRaze(false);
  button.addEventListener("pointerdown", (e) => e.button === 0 && !over && holdRaze(true));
  for (const type of ["pointerup", "pointerleave", "pointercancel", "blur", "keyup"])
    button.addEventListener(type, cancel);
  window.addEventListener("blur", cancel);
  // Keeps the mouse from taking the focus, and a long touch from opening a menu.
  for (const type of ["mousedown", "contextmenu"]) button.addEventListener(type, (e) => e.preventDefault());
  // Space pauses the game, so only Enter works from the keyboard.
  button.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (!e.repeat && !over) holdRaze(true);
  });
  button.addEventListener("transitionend", (e) => {
    if (e.pseudoElement !== "::before" || !button.classList.contains("holding")) return;
    cancel();
    button.blur();
    if (over || selected === null) return;
    view.issue(selected, { kind: "raze" });
    blip();
    refresh();
  });
}

window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (!$("overlay").hidden) {
    if (e.key !== "Escape") return;
    if ($("page-menu").hidden)
      goBack(document.querySelector<HTMLElement>(".page:not([hidden]) [data-back]")?.dataset.back);
    else if (started && !over) closeOverlay(menuSpeed);
    blip();
    return;
  }
  const key = e.key.toLowerCase();
  if (key === "m") toggleSound();
  if ([" ", "1", "2", "3", "4", ",", ".", "o", "m", "escape"].includes(key) && !e.repeat) blip();
  if (e.key === " ") {
    e.preventDefault();
    setSpeed(client.speed ? 0 : resumeSpeed);
  } else if (e.key >= "1" && e.key <= "4") setFraction(Number(e.key) / 4);
  else if (e.key === "," || e.key === ".") {
    const k = SPEEDS.indexOf(client.speed) + (e.key === "." ? 1 : -1);
    if (k in SPEEDS) setSpeed(SPEEDS[k]);
  } else if (key === "o") setOrderType(ORDER_TYPES[(ORDER_TYPES.indexOf(orderType) + 1) % ORDER_TYPES.length]);
  else if (e.key === "Escape") {
    if (selected !== null) select(null);
    else openMenu();
  }
});

for (const b of document.querySelectorAll<HTMLButtonElement>("[data-difficulty]")) {
  const preset = DIFFICULTIES[b.dataset.difficulty as Difficulty];
  b.title = describePowers(preset);
  b.onclick = () => setPowers(preset);
}
for (const k of POWER_KEYS)
  for (const b of powerButtons(k))
    b.onclick = () => setPowers({ ...powers, [k]: Number(b.dataset.value) });

for (const b of document.querySelectorAll<HTMLButtonElement>("[data-map]"))
  b.onclick = () => setMap(b.dataset.map as Topology | "random", mapSize, nebulas);
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-size]"))
  b.onclick = () => setMap(mapType, b.dataset.size as MapSize, nebulas);
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-nebulas]"))
  b.onclick = () => setMap(mapType, mapSize, b.dataset.nebulas as NebulaLevel);

for (const b of document.querySelectorAll<HTMLButtonElement>("[data-mode]"))
  b.onclick = () => setMatchMode(b.dataset.mode as "pvp" | "coop", duelSwarm);
$("n-swarm").onchange = () => setMatchMode(matchMode, $<HTMLInputElement>("n-swarm").checked);

$("menu").onclick = openMenu;
$("m-leave").onclick = leaveMatch;
$("m-continue").onclick = () => closeOverlay(menuSpeed);
$("m-linked").onclick = () => {
  setPowers(linkedPowers);
  setMap(linkedMap, linkedSize, linkedNebulas);
  startGame(linkedSeed);
};
$("m-new").onclick = () => showSettings(false);
$("e-new").onclick = () => (forTwo ? showPage("multi") : showSettings(false));
$("m-multi").onclick = () => showPage("multi");
$("x-host").onclick = () => showSettings(true);
$("x-join").onclick = () => {
  showPage("join");
  lobby.prepareJoin();
};
$("n-host").onclick = () => {
  const settings = chosenSettings(Number(seedInput.value) || randomSeed(), matchMode);
  showPage("host");
  void lobby.host(settings);
};
$("m-help").onclick = () => showPage("help");
$("m-sound").onclick = toggleSound;
$("n-same").onclick = () => (seedInput.value = String(seed));
seedInput.oninput = () => (seedInput.value = seedInput.value.replace(/\D/g, ""));
seedInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") $($("n-start").hidden ? "n-host" : "n-start").click();
});
$("n-start").onclick = () => startGame(Number(seedInput.value) || randomSeed());
$("e-again").onclick = () => {
  setPowers(client.powers);
  setMap(client.settings.topology, client.settings.size, client.settings.nebulas);
  startGame(seed);
};
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-back]"))
  b.onclick = () => goBack(b.dataset.back);

// Runs last, so a sound toggle has taken effect.
document.addEventListener("click", (e) => {
  if ((e.target as Element).closest("button, summary")) blip();
});

// -------------------------------------------------------------------- loop

let lastRefresh = 0;
/** The last one in which the bot had its turn. */
let botYear = 0;

function frame(now: number): void {
  if (!over) {
    match.sync();
    if (AUTOPLAY && Math.floor(view.time) > botYear) {
      botYear = Math.floor(view.time);
      strategist(view);
    }
    if (client.outcome === "won") finish("VICTORY", COLORS.victory, ending());
    // In the colour of whoever did it.
    else if (client.outcome)
      finish("DEFEAT", view.known(view.home).owner === OTHER ? COLORS.other : COLORS.swarm, ending());
  }
  if (now - lastRefresh > 120) {
    lastRefresh = now;
    refresh();
  }
  map.draw({
    view, projection: view.project(horizon), time: over ? view.time : match.time(),
    selected, hovered, aim, preview,
  });
  requestAnimationFrame(frame);
}

if (AUTOPLAY) document.querySelector("#sector h1")!.append(" (bot playing)");
setFraction(0.5);
setPowers(linkedPowers);
setMap(linkedMap, linkedSize, linkedNebulas);
setMatchMode("pvp", false);
$("m-linked").textContent = `Play Sector ${linkedSeed} (${difficultyName(linkedPowers)}` +
  `${linkedMap === "disc" && linkedSize === "standard" ? "" : `, ${mapName(linkedMap, linkedSize)}`})`;
newGame(linkedSeed || randomSeed());
showSound();
startSign($("logo"), {
  lines: [{ text: "PARSEC", color: COLORS.ink }, { text: "EMPIRES", color: COLORS.human }], glow: COLORS.human,
});
$("overlay").inert = true;
showPage("menu");
void splash($("splash")).then(() => {
  $("overlay").inert = false;
  showPage("menu"); // Again, to focus the button.
});
requestAnimationFrame(frame);
