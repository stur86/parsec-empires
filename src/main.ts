import { strategist } from "./sim/bots";
import { DT, HUMAN, NEUTRAL, RULES, SWARM, type Garrison } from "./sim/rules";
import { Sim, type SimEvent } from "./sim/sim";
import { CommandView } from "./sim/view";
import { Chart, FUTURE_YEARS } from "./ui/chart";
import { MapRenderer, type Aim } from "./ui/map";
import { factionColor, FIRST_YEAR } from "./ui/theme";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("map");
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
let selected: number | null = null;
let hovered: number | null = null;
let aim: Aim | null = null;
let over = false;
let pendingTime = 0;

// ---------------------------------------------------------------- game flow

function newGame(nextSeed: number): void {
  seed = nextSeed;
  sim = new Sim(seed);
  view = new CommandView(sim);
  over = false;
  selected = view.home;
  hovered = aim = null;
  pendingTime = 0;
  history.replaceState(null, "", `?seed=${seed}${AUTOPLAY ? "&auto" : ""}`);
  map.reset(RULES.sectorRadius);
  setSpeed(0);
  refresh();
}

const randomSeed = () => 1 + Math.floor(Math.random() * 99999);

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
  aim = null;
  showTip(null, 0, 0);
  setSpeed(0);
  $("o-title").textContent = won ? "The sector is quiet" : "Command has fallen";
  const years = Math.round(view.time);
  $("o-text").innerHTML = won
    ? `<p>The light of the last swarm nest going out has reached Command, ${years} years after first contact.</p>`
    : `<p>The swarm took Command after ${years} years. Your outer systems will not hear of it for a while yet.</p>`;
  $("o-go").textContent = "Same sector again";
  $("overlay").hidden = false;
}

function order(from: number, to: number): void {
  if (over || !canSend(from, to)) return;
  view.issue(from, to, fraction);
  showTip(null, 0, 0);
  refresh();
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
  $("r-dist").textContent = id === view.home ? "here" : `${s.dist.toFixed(1)} LY`;
  $("r-light").textContent =
    id === view.home ? "live"
    : view.knownTick(id) < 0 ? "opening survey"
    : `year ${year(view.knownTick(id) * DT)}`;
  $("r-seen").textContent = describe(seen);
  $("r-now").textContent = describe(view.expected(p, id, view.tick));
  const rate = seen.owner === NEUTRAL ? s.rate : s.rate * RULES.growth[seen.owner];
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
      `Order: send ${o.fraction * 100}% to ${view.systems[o.to].name}, ` +
      `received in ${((o.execTick - view.tick) * DT).toFixed(1)} yr`);
  $("r-traffic").replaceChildren(...[...traffic, ...orders].map((text) => {
    const li = document.createElement("li");
    li.textContent = text;
    return li;
  }));

  const commandable = view.commandable(p, id);
  $("r-orders").hidden = !commandable;
  if (commandable)
    $("r-hint").textContent =
      id === view.home ? "Drag to a linked system to send ships."
      : `Drag to a linked system to send ships. Orders take ${s.dist.toFixed(1)} yr to get here.`;
}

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
    case "order-failed": return `${at} could not carry out its order`;
  }
}

/** Swarm launches matter only when aimed at something of ours. */
const relevant = (e: SimEvent) =>
  e.kind !== "swarm-launch" || view.known(e.to!).owner === HUMAN;
const ALERTS = new Set(["lost", "battle", "swarm-launch", "order-failed"]);
let logKey = "";

function refreshLog(): void {
  const events = view.events().filter(relevant).slice(-7).reverse();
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
    showTip(`${forecast(selected, hovered)}\nright-click or drag to send`, e.clientX, e.clientY);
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

window.addEventListener("keydown", (e) => {
  if (!$("overlay").hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === " ") {
    e.preventDefault();
    setSpeed(speed ? 0 : resumeSpeed);
  } else if (e.key >= "1" && e.key <= "4") setFraction(Number(e.key) / 4);
  else if (e.key === "," || e.key === ".") {
    const k = SPEEDS.indexOf(speed) + (e.key === "." ? 1 : -1);
    if (k in SPEEDS) setSpeed(SPEEDS[k]);
  } else if (e.key === "Escape") select(null);
});

$("o-go").onclick = () => {
  if (over) newGame(seed);
  $("overlay").hidden = true;
  setSpeed(0.5);
};
$("o-new").onclick = () => {
  newGame(randomSeed());
  $("overlay").hidden = true;
  setSpeed(0.5);
};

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

setFraction(0.5);
newGame(Number(new URLSearchParams(location.search).get("seed")) || randomSeed());
requestAnimationFrame(frame);
