import { strategist } from "./sim/bots";
import {
  DIFFICULTIES, DT, HUMAN, NEUTRAL, RULES, SWARM,
  type Difficulty, type Garrison, type Policy, type SwarmPowers,
} from "./sim/rules";
import { Sim, type SimEvent } from "./sim/sim";
import { CommandView } from "./sim/view";
import { Chart, FUTURE_YEARS } from "./ui/chart";
import { startLogo } from "./ui/logo";
import { MapRenderer, type Aim } from "./ui/map";
import { splash } from "./ui/splash";
import { bleep, blip, isMuted, setMusic, setMuted } from "./ui/sound";
import { factionColor, FIRST_YEAR } from "./ui/theme";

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

let sim: Sim;
let view: CommandView;
let seed = 0;
let speed = 0;
let resumeSpeed = 0.5;
let fraction = 0.5;
/** For the next game; the one being played keeps its own in `sim.powers`. */
let powers: SwarmPowers = { ...DIFFICULTIES.normal };
/** While on, orders given on the map repeat until cleared. */
let ongoing = false;
let selected: number | null = null;
let hovered: number | null = null;
let aim: Aim | null = null;
let over = false;
/** False while the sector is only a backdrop to the start menu. */
let started = false;
/** Speed to go back to when the menu closes. */
let menuSpeed = 0.5;
let pendingTime = 0;

// ---------------------------------------------------------------- game flow

function newGame(nextSeed: number): void {
  seed = nextSeed;
  sim = new Sim(seed, { ...powers });
  view = new CommandView(sim);
  over = false;
  setOngoing(false);
  selected = view.home;
  hovered = aim = null;
  pendingTime = heardTick = 0;
  $("difficulty").textContent = difficultyName(sim.powers);
  map.reset(RULES.sectorRadius);
  setSpeed(0);
  refresh();
}

function startGame(nextSeed: number): void {
  newGame(nextSeed);
  started = true;
  history.replaceState(null, "", `?seed=${seed}&swarm=${encodePowers(powers)}${AUTOPLAY ? "&auto" : ""}`);
  document.body.classList.remove("title-screen");
  closeOverlay(0.5);
}

// Powers are kept in the address, so that a sector can be shared or reloaded.
const POWER_KEYS = ["growth", "speed", "thinkEvery", "nests"] as const;

const presetOf = (p: SwarmPowers) =>
  (Object.keys(DIFFICULTIES) as Difficulty[])
    .find((d) => POWER_KEYS.every((k) => DIFFICULTIES[d][k] === p[k]));

function difficultyName(p: SwarmPowers): string {
  const d = presetOf(p);
  return d ? d[0].toUpperCase() + d.slice(1) : "Custom";
}

const encodePowers = (p: SwarmPowers) =>
  presetOf(p) ?? POWER_KEYS.map((k) => p[k]).join("_");

const powerButtons = (k: keyof SwarmPowers) =>
  [...document.querySelectorAll<HTMLButtonElement>(`[data-power="${k}"]`)];

function decodePowers(text: string | null): SwarmPowers {
  if (text && Object.hasOwn(DIFFICULTIES, text)) return { ...DIFFICULTIES[text as Difficulty] };
  const values = (text ?? "").split("_").map(Number);
  // Only values the new game page offers: anything else may not be playable.
  const valid = values.length === POWER_KEYS.length &&
    POWER_KEYS.every((k, i) => powerButtons(k).some((b) => Number(b.dataset.value) === values[i]));
  if (!valid) return { ...DIFFICULTIES.normal };
  const [growth, speed, thinkEvery, nests] = values;
  return { growth, speed, thinkEvery, nests };
}

/** A shared or reloaded address names a sector, and the swarm's powers in it. */
const linkedSeed = Number(new URLSearchParams(location.search).get("seed")) || 0;
const linkedPowers = decodePowers(new URLSearchParams(location.search).get("swarm"));

function setPowers(p: SwarmPowers): void {
  powers = { ...p };
  const preset = presetOf(p);
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-difficulty]"))
    b.setAttribute("aria-pressed", String(b.dataset.difficulty === preset));
  for (const k of POWER_KEYS)
    for (const b of powerButtons(k))
      b.setAttribute("aria-pressed", String(Number(b.dataset.value) === p[k]));
  $("n-powers").textContent =
    `${preset ? "The" : "Custom: the"} swarm spawns at ${p.growth * 100}% of your rate, flies at ${p.speed}c ` +
    `to your ${RULES.humanSpeed}c, decides every ${p.thinkEvery} years and starts with ` +
    `${p.nests} nest${p.nests > 1 ? "s" : ""}.`;
}

const randomSeed = () => 1 + Math.floor(Math.random() * 99999);

// ------------------------------------------------------------------- menus

type Page = "menu" | "new" | "help" | "end";
const HUD = ["sector", "clock", "log", "report"];

function showPage(page: Page): void {
  for (const p of ["menu", "new", "help", "end"]) $(`page-${p}`).hidden = p !== page;
  $("m-continue").hidden = !started || over;
  $("m-linked").hidden = started || !linkedSeed;
  if (page === "new") {
    seedInput.value = "";
    $("n-same").hidden = !started && !linkedSeed;
    $("n-same").textContent = `Same again (${seed})`;
    // Choices that match no difficulty should not be out of sight.
    $<HTMLDetailsElement>("n-advanced").open = !presetOf(powers);
  }
  for (const id of HUD) $(id).inert = true;
  $("overlay").classList.toggle("solid", !started);
  $("overlay").hidden = false;
  updateMusic();
  const el = $(`page-${page}`);
  (el.querySelector<HTMLElement>(".primary") ?? el.querySelector<HTMLElement>("button:not([hidden])"))?.focus();
}

function closeOverlay(nextSpeed: number): void {
  $("overlay").hidden = true;
  updateMusic();
  for (const id of HUD) $(id).inert = false;
  (document.activeElement as HTMLElement | null)?.blur();
  setSpeed(nextSpeed);
}

/**
 * The menu's music is for when no game is going on: a pause or the menu during one keeps the game's.
 * There is none in a tab that is out of sight, where the game stands still.
 */
const updateMusic = () => setMusic(document.hidden ? null : started && !over ? "game" : "menu");
document.addEventListener("visibilitychange", updateMusic);

function openMenu(): void {
  menuSpeed = speed;
  drag = aim = null;
  showTip(null, 0, 0);
  setSpeed(0);
  showPage("menu");
}

function toggleSound(): void {
  setMuted(!isMuted());
  showSound();
}

const showSound = () => ($("m-sound").textContent = `Sound: ${isMuted() ? "Off" : "On"}`);

function setSpeed(s: number): void {
  if (s > 0) resumeSpeed = s;
  speed = s;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-speed]"))
    b.setAttribute("aria-pressed", String(Number(b.dataset.speed) === s));
}

function setFraction(f: number): void {
  fraction = f;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-fraction]"))
    b.setAttribute("aria-pressed", String(Number(b.dataset.fraction) === f));
}

function finish(won: boolean): void {
  over = true;
  bleep();
  aim = null;
  showTip(null, 0, 0);
  setSpeed(0);
  $("e-title").textContent = won ? "The sector is quiet" : "Command has fallen";
  const years = Math.round(view.time);
  const home = view.systems[view.home].name;
  $("e-text").textContent = won
    ? `The light of the last swarm nest going out has reached ${home}, ${years} years after first contact.`
    : `The swarm took ${home}, seat of Command, after ${years} years. Your outer systems will not hear of it for a while yet.`;
  showPage("end");
}

function order(from: number, to: number): void {
  if (over || !canSend(from, to)) return;
  if (ongoing) {
    const policy = { to, keep: 1 - fraction };
    const { policy: old } = view.intendedPolicy(from);
    if (old?.to !== to || old.keep !== policy.keep) view.issue(from, { kind: "standing", policy });
  } else view.send(from, to, fraction);
  blip();
  showTip(null, 0, 0);
  refresh();
}

function setOngoing(on: boolean): void {
  ongoing = on;
  $("ongoing").setAttribute("aria-pressed", String(on));
  document.body.classList.toggle("ongoing", on);
  showTip(null, 0, 0);
}

const canSend = (from: number, to: number) =>
  view.systems[from].near.includes(to) && view.commandable(view.project(FUTURE_YEARS), from);

// ------------------------------------------------------------------ panels

const year = (t: number) => (FIRST_YEAR + t).toFixed(1);
const FACTION = ["Uninhabited", "Human", "Swarm"];

function describe(g: Garrison): string {
  if (g.human > 0 && g.swarm > 0)
    return `${Math.ceil(g.human)} human v ${Math.ceil(g.swarm)} swarm`;
  if (g.owner === NEUTRAL) return "empty";
  return g.owner === HUMAN ? `${Math.round(g.human)} human` : `${Math.round(g.swarm)} swarm`;
}

function refresh(): void {
  const p = view.project(FUTURE_YEARS);
  $("year").textContent = year(view.time);
  const owners = view.systems.map((s) => view.known(s.id).owner);
  const count = (o: number) => owners.filter((x) => x === o).length;
  $("held").textContent = `${count(HUMAN)} human, ${count(SWARM)} swarm`;
  sectorChart.update({
    now: view.tick,
    knownTick: p.totals.start,
    at: (t) => view.pastTotals(t) ?? {
      human: p.totals.human[t - p.totals.start], swarm: p.totals.swarm[t - p.totals.start],
    },
  });
  refreshLog();
  $("report").hidden = selected === null;
  if (selected !== null) refreshReport(selected);
}

function refreshReport(id: number): void {
  const p = view.project(FUTURE_YEARS);
  const s = view.systems[id];
  const seen = view.known(id);
  $("r-name").textContent = s.name;
  const owner = $("r-owner");
  owner.textContent = FACTION[seen.owner];
  owner.style.setProperty("--c", factionColor(seen.owner));
  $("r-dist").textContent = id === view.home ? "here, seat of Command" : `${s.dist.toFixed(1)} LY`;
  $("r-light").textContent =
    id === view.home ? "live"
    : view.knownTick(id) < 0 ? "opening survey"
    : `year ${year(view.knownTick(id) * DT)}`;
  $("r-seen").textContent = describe(seen);
  $("r-now").textContent = describe(view.expected(p, id, view.tick));
  const rate = s.rate * (seen.owner === SWARM ? sim.powers.growth : 1);
  $("r-eco").textContent = `${s.capacity} / ${rate.toFixed(1)} per yr`;
  systemChart.update({
    now: view.tick,
    knownTick: p.start[id],
    at: (t) => view.past(id, t) ?? view.expected(p, id, t),
    capacity: s.capacity,
  });

  const traffic = p.fleets
    .filter((f) => f.to === id && f.arriveTick > view.tick)
    .sort((a, b) => a.arriveTick - b.arriveTick)
    .map((f) =>
      `${f.side === HUMAN ? "Human" : "Swarm"} fleet, ${f.observed ? "" : "~"}${f.ships} ships, ` +
      `lands in ${((f.arriveTick - view.tick) * DT).toFixed(1)} yr`);
  const orders = view.pendingOrders()
    .filter((o) => o.from === id && o.execTick > view.tick)
    .map((o) =>
      `Order: ${o.task.kind === "send"
        ? `send ${o.task.fraction * 100}% to ${view.systems[o.task.to].name}`
        : describePolicy(o.task.policy)}, ` +
      `received in ${((o.execTick - view.tick) * DT).toFixed(1)} yr`);
  const more = traffic.length > 4 ? [`and ${traffic.length - 4} more fleets later`] : [];
  $("r-traffic").replaceChildren(...[...orders, ...traffic.slice(0, 4), ...more].map((text) => {
    const li = document.createElement("li");
    li.textContent = text;
    return li;
  }));

  const commandable = view.commandable(p, id);
  $("r-orders").hidden = !commandable;
  if (commandable) {
    const { policy, confirmed } = view.intendedPolicy(id);
    $("r-ongoing").hidden = $("r-clear").hidden = !policy;
    if (policy)
      $("r-ongoing").textContent =
        `Ongoing: to ${view.systems[policy.to].name}, all above ${policy.keep * 100}%` +
        (confirmed ? "" : " (not confirmed)");
    $("r-hint").textContent =
      `Drag to a linked system to send ships${ongoing ? " regularly" : ""}.` +
      (id === view.home ? "" : ` Orders take ${s.dist.toFixed(1)} yr to get here.`);
  }
}

const describePolicy = (p: Policy | null) =>
  p ? `keep sending to ${view.systems[p.to].name} above ${p.keep * 100}%` : "stop sending, accumulate";

function eventText(e: SimEvent): string {
  const at = view.systems[e.at].name;
  const to = e.to === undefined ? "" : view.systems[e.to].name;
  switch (e.kind) {
    case "colonised": return `${at} settled`;
    case "captured": return `${at} taken from the swarm`;
    case "lost": return `${at} lost to the swarm`;
    case "swarm-spread": return `Swarm settles ${at}`;
    case "battle": return `Battle at ${at}`;
    case "held": return `${at} held, attackers destroyed`;
    case "launch": return `${e.ships} ships leave ${at} for ${to}`;
    case "swarm-launch": return `Swarm of ${e.ships} leaves ${at} for ${to}`;
    case "standing":
      return e.to === undefined ? `${at} stops its ongoing order` : `${at} starts sending to ${to}`;
    case "relay": return `${e.ships} ships forwarded from ${at} to ${to}`;
    case "order-failed": return `${at} could not carry out its order`;
  }
}

/** Leaves out routine relays, and swarm launches not aimed at us. */
const relevant = (e: SimEvent) =>
  e.kind !== "relay" &&
  (e.kind !== "swarm-launch" || view.known(e.to!).owner === HUMAN);
const ALERTS = new Set(["lost", "battle", "swarm-launch", "order-failed"]);
let logKey = "";
/** Reports that arrived up to this tick have had their sound. */
let heardTick = 0;

function refreshLog(): void {
  const reports = view.events().filter(relevant);
  if (reports.some((e) => e.seenTick > heardTick && ALERTS.has(e.kind))) bleep();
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
    b.title = `Happened ${year(e.tick * DT)}, seen ${year(e.seenTick * DT)}`;
    b.classList.toggle("alert", ALERTS.has(e.kind));
    b.onclick = () => select(e.kind === "swarm-launch" ? e.to! : e.at);
    li.append(b);
    return li;
  });
  if (!items.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "Nothing yet. News travels at light speed.";
    items.push(li);
  }
  $("log-list").replaceChildren(...items);
}

function select(id: number | null): void {
  selected = id;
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
function forecast(from: number, to: number): string {
  const p = view.project(FUTURE_YEARS);
  const plan = view.schedule(from, to);
  if (ongoing) {
    const reserve = Math.round(view.systems[from].capacity * (1 - fraction));
    return [
      `${view.systems[from].name} to ${view.systems[to].name}, ongoing: all ships above ${reserve}`,
      `order received        +${plan.exec.toFixed(1)} yr`,
      `first landing         +${plan.arrive.toFixed(1)} yr at the earliest`,
      `you will know         +${plan.confirm.toFixed(1)} yr at the earliest`,
    ].join("\n");
  }
  const ships = Math.floor(
    view.expected(p, from, view.tick + Math.round(plan.exec / DT)).human * fraction);
  const there = view.expected(p, to, plan.arriveTick);
  return [
    `${view.systems[from].name} to ${view.systems[to].name}: ${fraction * 100}%, about ${ships} ships`,
    `order received  +${plan.exec.toFixed(1)} yr`,
    `fleet lands     +${plan.arrive.toFixed(1)} yr, expecting ${describe(there)}`,
    `you will know   +${plan.confirm.toFixed(1)} yr`,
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
    if (!drag.moved && drag.from !== null && view.commandable(view.project(FUTURE_YEARS), drag.from))
      select(drag.from);
    drag.moved = true;
    if (drag.from === null) {
      map.pan(dx, dy);
      drag.x = e.clientX;
      drag.y = e.clientY;
      return;
    }
    if (!view.commandable(view.project(FUTURE_YEARS), drag.from)) return;
    const target = hovered !== null && canSend(drag.from, hovered) ? hovered : null;
    aim = { from: drag.from, x: e.clientX, y: e.clientY, target };
    if (target !== null) showTip(forecast(drag.from, target), e.clientX, e.clientY);
    else if (hovered !== null && hovered !== drag.from)
      showTip("Out of jump range", e.clientX, e.clientY);
    else showTip(null, 0, 0);
    return;
  }
  if (selected !== null && hovered !== null && hovered !== selected && canSend(selected, hovered))
    showTip(`${forecast(selected, hovered)}\nright-click or drag to ${ongoing ? "set" : "send"}`, e.clientX, e.clientY);
  else showTip(null, 0, 0);
});

const release = (e: PointerEvent) => {
  if (!drag) return;
  if (!drag.moved) select(drag.from);
  else if (e.type === "pointerup" && aim && aim.target !== null) order(aim.from, aim.target);
  drag = aim = null;
  showTip(null, 0, 0);
};
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("pointerleave", () => {
  if (drag) return;
  hovered = null;
  showTip(null, 0, 0);
});

canvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const to = map.pick(view, e.clientX, e.clientY);
  if (selected !== null && to !== null && to !== selected) order(selected, to);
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

$("ongoing").onclick = (e) => {
  setOngoing(!ongoing);
  releaseFocus($("ongoing"), e);
};
$("r-clear").onclick = (e) => {
  if (!over && selected !== null) view.issue(selected, { kind: "standing", policy: null });
  releaseFocus($("r-clear"), e);
  refresh();
};

window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (!$("overlay").hidden) {
    if (e.key !== "Escape") return;
    if ($("page-menu").hidden) showPage("menu");
    else if (started && !over) closeOverlay(menuSpeed);
    blip();
    return;
  }
  const key = e.key.toLowerCase();
  if (key === "m") toggleSound();
  if ([" ", "1", "2", "3", "4", ",", ".", "o", "m", "escape"].includes(key) && !e.repeat) blip();
  if (e.key === " ") {
    e.preventDefault();
    setSpeed(speed ? 0 : resumeSpeed);
  } else if (e.key >= "1" && e.key <= "4") setFraction(Number(e.key) / 4);
  else if (e.key === "," || e.key === ".") {
    const k = SPEEDS.indexOf(speed) + (e.key === "." ? 1 : -1);
    if (k in SPEEDS) setSpeed(SPEEDS[k]);
  } else if (key === "o") setOngoing(!ongoing);
  else if (e.key === "Escape") {
    if (ongoing) setOngoing(false);
    else if (selected !== null) select(null);
    else openMenu();
  }
});

for (const b of document.querySelectorAll<HTMLButtonElement>("[data-difficulty]"))
  b.onclick = () => setPowers(DIFFICULTIES[b.dataset.difficulty as Difficulty]);
for (const k of POWER_KEYS)
  for (const b of powerButtons(k))
    b.onclick = () => setPowers({ ...powers, [k]: Number(b.dataset.value) });

$("menu").onclick = openMenu;
$("m-continue").onclick = () => closeOverlay(menuSpeed);
$("m-linked").onclick = () => {
  setPowers(linkedPowers);
  startGame(linkedSeed);
};
$("m-new").onclick = $("e-new").onclick = () => showPage("new");
$("m-help").onclick = () => showPage("help");
$("m-sound").onclick = toggleSound;
$("n-same").onclick = () => (seedInput.value = String(seed));
seedInput.oninput = () => (seedInput.value = seedInput.value.replace(/\D/g, ""));
seedInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("n-start").click();
});
$("n-start").onclick = () => startGame(Number(seedInput.value) || randomSeed());
$("e-again").onclick = () => {
  setPowers(sim.powers);
  startGame(seed);
};
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-back]"))
  b.onclick = () => showPage("menu");

// Last to run, so that the button which turns sound on is heard, and off is not.
document.addEventListener("click", (e) => {
  if ((e.target as Element).closest("button, summary")) blip();
});

// -------------------------------------------------------------------- loop

let last = performance.now();
let lastRefresh = 0;

function frame(now: number): void {
  // After a stall, drop time rather than fast-forward through it.
  const elapsed = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (speed > 0 && !over) {
    pendingTime += elapsed * speed;
    while (pendingTime >= DT && !over) {
      pendingTime -= DT;
      sim.step();
      if (AUTOPLAY && sim.tick % Math.round(1 / DT) === 0) strategist(view);
      if (view.commandLost()) finish(false);
      else if (view.swarmExtinct()) finish(true);
    }
  }
  if (now - lastRefresh > 120) {
    lastRefresh = now;
    refresh();
  }
  map.draw({
    view, projection: view.project(FUTURE_YEARS), time: view.time + pendingTime,
    selected, hovered, aim,
  });
  requestAnimationFrame(frame);
}

if (AUTOPLAY) document.querySelector("#sector h1")!.append(" (bot playing)");
setFraction(0.5);
setPowers(linkedPowers);
$("m-linked").textContent = `Play Sector ${linkedSeed} (${difficultyName(linkedPowers)})`;
newGame(linkedSeed || randomSeed());
showSound();
startLogo($("logo"));
$("overlay").inert = true;
showPage("menu");
void splash($("splash")).then(() => {
  $("overlay").inert = false;
  showPage("menu"); // Again, as nothing inert can take the focus.
});
requestAnimationFrame(frame);
