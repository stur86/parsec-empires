import { HOME_NAMES, NAMES } from "./names";
import { MAP_SIZES, RULES, type Economy, type Layout, type MapSize, type Mode, type Topology } from "./rules";

export interface StarSystem extends Economy {
  id: number;
  name: string;
  x: number;
  y: number;
  /** Distance to Command. */
  dist: number;
  /** 1 to 4: sets capacity, spawn rate and the number of planets drawn. */
  size: number;
  /** Ids of the systems within one jump, nearest first. */
  near: number[];
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const distance = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
  Math.hypot(a.x - b.x, a.y - b.y);

export interface SectorMap {
  systems: StarSystem[];
  /** Always 0. */
  home: number;
  nests: number[];
  /** Command of the second player. */
  rival: number | null;
  /** For a duel: the reflection that swaps the players and leaves the sector as it is. */
  mirror?: (p: Point) => Point;
}

export function generateMap(
  seed: number, nestCount = 1, topology: Topology = "disc", size: MapSize = "standard", mode: Mode = "solo",
): SectorMap {
  const rng = mulberry32(seed);
  for (;;) {
    const map = mode === "pvp" ? duel(rng, nestCount, topology, MAP_SIZES[size])
      : attempt(rng, nestCount, topology, MAP_SIZES[size]);
    if (map) return mode === "coop" ? { ...map, rival: secondCommand(map) } : map;
  }
}

/** A neighbour of the first Command, away from the swarm. It becomes as big. */
function secondCommand({ systems, home, nests }: SectorMap): number {
  const safety = (id: number) => Math.min(...nests.map((n) => distance(systems[id], systems[n])));
  const id = systems[home].near.filter((n) => !nests.includes(n)).reduce((a, b) => (safety(b) > safety(a) ? b : a));
  enlarge(systems[id]);
  return id;
}

/** Makes a system as big as Command. */
const enlarge = (s: StarSystem) => Object.assign(s, { size: 4, capacity: 100, rate: 4 });

interface Point {
  x: number;
  y: number;
}

/** The area that stars may take, around the origin. */
interface Shape {
  /** Half its width and height. */
  x: number;
  y: number;
  home: Point;
  /** The other player's, in a duel. As far from the middle as `home`, and the area mirrors one into the other. */
  far?: Point;
  /** Where nests go, in turn. By default, far from Command and from each other. */
  nests?: Point[];
  inside(x: number, y: number): boolean;
  /** A random point in it. */
  pick(): Point;
}

const within = (r: number, x: number, y: number) => x * x + y * y <= r * r;

/** Distance from a point to the line between two others. */
function offLine(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const u = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return distance(p, { x: a.x + u * dx, y: a.y + u * dy });
}

/** Lengths grow by `k`, except for gaps and corridors, which depend on the jump range. */
function shapeOf(topology: Topology, rng: () => number, k: number, forTwo = false): Shape {
  const area = (x: number, y: number, inside: Shape["inside"], home: Point = { x: 0, y: 0 }): Shape => ({
    x, y, home, inside,
    pick() {
      for (;;) {
        const p = { x: x * (2 * rng() - 1), y: y * (2 * rng() - 1) };
        if (inside(p.x, p.y)) return p;
      }
    },
  });
  const opposite = (p: Point): Point => ({ x: -p.x, y: -p.y });
  /** Two places on opposite sides of a round sector. */
  const facing = (R: number) => {
    const a = rng() * Math.PI * 2;
    const home = { x: 0.6 * R * Math.cos(a), y: 0.6 * R * Math.sin(a) };
    return { home, far: opposite(home) };
  };
  switch (topology) {
    case "disc": {
      const R = RULES.shape.disc * k;
      return {
        ...area(R, R, (x, y) => Math.hypot(x, y) <= R), ...(forTwo ? facing(R) : {}),
        pick() {
          const r = R * Math.sqrt(rng());
          const a = rng() * Math.PI * 2;
          return { x: r * Math.cos(a), y: r * Math.sin(a) };
        },
      };
    }
    case "ring": {
      const inner = RULES.shape.ring.inner * k;
      const outer = RULES.shape.ring.outer * k;
      const middle = (inner + outer) / 2;
      const home = area(outer, outer, (x, y) => within(middle + 0.5, x, y) && !within(middle - 0.5, x, y)).pick();
      return { ...area(outer, outer, (x, y) => within(outer, x, y) && !within(inner, x, y), home), far: opposite(home) };
    }
    case "holes": {
      const { hole, passage } = RULES.shape.holes;
      const radius = RULES.shape.holes.radius * k;
      const count = Math.round(RULES.shape.holes.count * k * k);
      const holes: Point[] = [];
      if (forTwo) {
        const { home, far } = facing(radius);
        const mirror = reflection(home, far);
        // Fewer if they do not fit.
        for (let tries = 0; holes.length < count && tries < 3000; tries++) {
          const a = rng() * Math.PI * 2;
          const r = Math.sqrt(rng()) * (radius - hole - passage / 2);
          let p = { x: r * Math.cos(a), y: r * Math.sin(a) };
          let twin = mirror(p);
          // An odd one goes in the middle.
          if (count - holes.length === 1) p = twin = halfway(p, twin);
          if (p !== twin && distance(p, twin) < 2 * hole + passage) continue;
          if ([home, far].some((c) => distance(c, p) < hole + passage / 2)) continue;
          if (holes.some((h) => distance(h, p) < 2 * hole + passage || distance(h, twin) < 2 * hole + passage)) continue;
          holes.push(...(p === twin ? [p] : [p, twin]));
        }
        return { ...area(radius, radius, (x, y) =>
          within(radius, x, y) && holes.every((h) => !within(hole, x - h.x, y - h.y)), home), far };
      }
      // Clear of the rim, of Command and of each other, so that there is a way around each.
      const room = area(radius, radius, (x, y) =>
        within(radius - hole - passage / 2, x, y) && !within(hole + passage / 2, x, y));
      while (holes.length < count) {
        const p = room.pick();
        if (holes.every((h) => distance(h, p) >= 2 * hole + passage)) holes.push(p);
        else if (rng() < 0.05) holes.length = 0; // The first ones may leave no space for the rest.
      }
      return area(radius, radius, (x, y) =>
        within(radius, x, y) && holes.every((h) => !within(hole, x - h.x, y - h.y)));
    }
    case "clusters": {
      const s = RULES.shape.clusters;
      const c = { x: s.x * k, y: s.y * k, radius: s.radius * k, bend: s.bend * k, width: s.width };
      const home = { x: rng() < 0.5 ? c.x : -c.x, y: rng() < 0.5 ? c.y : -c.y };
      const far = { x: -home.x, y: -home.y };
      const length = Math.sqrt(c.x * c.x + c.y * c.y);
      const bends = [rng() < 0.5 ? 1 : -1];
      if (rng() < 0.5) bends.push(-bends[0]);
      const corners = bends.map((side) =>
        ({ x: (-home.y / length) * c.bend * side, y: (home.x / length) * c.bend * side }));
      return { far, ...area(c.x + c.radius, Math.max(c.y + c.radius, c.bend + c.width), (x, y) =>
        within(c.radius, x - home.x, y - home.y) || within(c.radius, x - far.x, y - far.y) ||
        corners.some((k) => Math.min(offLine({ x, y }, home, k), offLine({ x, y }, k, far)) <= c.width / 2), home) };
    }
    case "triangle": {
      const { width } = RULES.shape.triangle;
      const d = RULES.shape.triangle.distance * k;
      const radius = RULES.shape.triangle.radius * k;
      const up = rng() < 0.5 ? 1 : -1;
      const half = (d * Math.sqrt(3)) / 2;
      const ends = [{ x: 0, y: -d * up }, { x: half, y: (d / 2) * up }, { x: -half, y: (d / 2) * up }];
      const first = Math.floor(rng() * 3);
      const [home, ...others] = [0, 1, 2].map((i) => ends[(first + i) % 3]);
      if (rng() < 0.5) others.reverse();
      return {
        ...area(half + radius, d + radius, (x, y) =>
          ends.some((e, i) => within(radius, x - e.x, y - e.y) ||
            offLine({ x, y }, e, ends[(i + 1) % 3]) <= width / 2), home),
        far: others[0],
        nests: forTwo ? [others[1]] : others,
      };
    }
    case "midway": {
      const { width } = RULES.shape.midway;
      const d = RULES.shape.midway.distance * k;
      const radius = RULES.shape.midway.radius * k;
      const central = RULES.shape.midway.central * k;
      const home = { x: rng() < 0.5 ? d : -d, y: 0 };
      const far = { x: -home.x, y: 0 };
      return {
        ...area(d + radius, central, (x, y) =>
          within(central, x, y) || within(radius, x - d, y) || within(radius, x + d, y) ||
          offLine({ x, y }, home, far) <= width / 2, home),
        far,
        nests: forTwo ? undefined : [far],
      };
    }
  }
}

const halfway = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Swaps two points that are as far from the middle of the sector. */
function reflection(a: Point, b: Point): (p: Point) => Point {
  const length = distance(a, b);
  const u = { x: (a.x - b.x) / length, y: (a.y - b.y) / length };
  return (p) => {
    const d = 2 * (p.x * u.x + p.y * u.y);
    return { x: p.x - d * u.x, y: p.y - d * u.y };
  };
}

/** Command and random points, if possible at least `apart` from each other. */
function scatter(shape: Shape, count: number, apart = 0): Point[] {
  const points: Point[] = [shape.home];
  for (let tries = 0; points.length < count;) {
    const p = shape.pick();
    // Gives up on the distance when there seems to be no room left.
    if (tries++ < 100 && points.some((q) => distance(p, q) < apart)) continue;
    points.push(p);
    tries = 0;
  }
  return points;
}

/** Moves each point but Command to the middle of the area closest to it, which evens them out. */
function spread(points: Point[], shape: Shape): Point[] {
  const sums = points.map(() => ({ x: 0, y: 0, n: 0 }));
  const [w, h] = [Math.ceil(shape.x), Math.ceil(shape.y)];
  for (let x = -w; x <= w; x++)
    for (let y = -h; y <= h; y++) {
      if (!shape.inside(x, y)) continue;
      let best = 0;
      let reach = Infinity;
      // Runs millions of times over the rejected attempts, hence the plain loop.
      for (let i = 0; i < points.length; i++) {
        const dx = points[i].x - x;
        const dy = points[i].y - y;
        const d = dx * dx + dy * dy;
        if (d < reach) {
          reach = d;
          best = i;
        }
      }
      sums[best].x += x;
      sums[best].y += y;
      sums[best].n++;
    }
  // Command stays where it is.
  return points.map((p, i) =>
    i === 0 || !sums[i].n ? p : { x: sums[i].x / sums[i].n, y: sums[i].y / sums[i].n });
}

/** Cheapest route between every two points, in jumps within range. The cost of a jump is its length by default. */
export function routes<P extends Point>(points: readonly P[], cost: (a: P, b: P) => number = distance): number[][] {
  const d = points.map((a) =>
    points.map((b) => (distance(a, b) <= RULES.jumpRange ? cost(a, b) : Infinity)));
  for (let k = 0; k < d.length; k++) {
    const via = d[k];
    for (const row of d) {
      const first = row[k];
      if (first === Infinity) continue;
      for (let j = 0; j < row.length; j++)
        if (first + via[j] < row[j]) row[j] = first + via[j];
    }
  }
  return d;
}

/** Rejects crowded or disconnected layouts, long detours, and directions with no neighbour. */
export function wellConnected(points: readonly Point[], layout: Layout = RULES.layout.disc): boolean {
  const { detourFromCommand, detourNearby, blindAngle } = layout;
  for (let i = 0; i < points.length; i++)
    for (let j = 0; j < i; j++)
      if (distance(points[i], points[j]) < RULES.minSeparation) return false;

  const bearings = points.slice(1)
    .filter((p) => distance(p, points[0]) <= RULES.jumpRange)
    .map((p) => (Math.atan2(p.y - points[0].y, p.x - points[0].x) * 180) / Math.PI)
    .sort((a, b) => a - b);
  if (!bearings.length) return false;
  bearings.push(bearings[0] + 360);
  if (bearings.some((b, i) => i > 0 && b - bearings[i - 1] > blindAngle)) return false;

  const route = routes(points);
  for (let i = 0; i < points.length; i++)
    for (let j = 0; j < i; j++) {
      const straight = distance(points[i], points[j]);
      if (j === 0 && route[i][j] > straight * detourFromCommand) return false;
      if (straight < RULES.jumpRange * 1.6 && route[i][j] > straight * detourNearby) return false;
    }
  return true;
}

function attempt(rng: () => number, nestCount: number, topology: Topology, scale: number): SectorMap | null {
  const layout = RULES.layout[topology];
  const shape = shapeOf(topology, rng, Math.sqrt(scale));
  const bigger = scale > 1;
  const count = Math.round(layout.systems * scale * (bigger ? layout.thinning ?? 1 : 1));
  // The more systems, the likelier that two are too close.
  let points = scatter(shape, count, bigger ? RULES.minSeparation : 0);
  const rounds = bigger ? layout.evenness + 3 : layout.evenness;
  for (let i = 0; i < rounds; i++) points = spread(points, shape);
  if (!points.every((p) => shape.inside(p.x, p.y)) || !wellConnected(points, layout)) return null;
  const systems = populate(points, rng);

  // The swarm enters from the rim, unless the shape has a place for it. Further nests start far from the
  // first, but not on Command's side.
  const nests: number[] = [];
  const reach = Math.max(...systems.map((s) => s.dist));
  while (nests.length < nestCount) {
    const score = (s: StarSystem) =>
      s.dist + nests.reduce((sum, n) => sum + distance(s, systems[n]) / 2, 0);
    const place = shape.nests?.[nests.length % shape.nests.length];
    const free = systems.filter((s) => s.dist > reach * 0.6 && !nests.includes(s.id));
    const pick = place
      ? free.reduce((a, b) => (distance(b, place) < distance(a, place) ? b : a))
      : free.reduce((a, b) => (score(b) > score(a) ? b : a));
    enlarge(pick);
    nests.push(pick.id);
  }
  return { systems, home: 0, nests, rival: null };
}

/**
 * A sector that is the same for both players: one half is the reflection of the other.
 * The systems are the two Commands, then pairs, each next to its twin, then single ones on the line between the halves.
 */
function duel(rng: () => number, nestCount: number, topology: Topology, scale: number): SectorMap | null {
  const layout = RULES.layout[topology];
  const shape = shapeOf(topology, rng, Math.sqrt(scale), true);
  const { home, far } = shape as Shape & { far: Point };
  const mirror = reflection(home, far);
  const count = Math.round(layout.systems * scale * (scale > 1 ? layout.thinning ?? 1 : 1));
  let pairs: Point[] = [home];
  let middle: Point[] = [];
  const total = () => 2 * pairs.length + middle.length;
  while (total() < count) {
    const p = shape.pick();
    const all = [...pairs, ...pairs.map(mirror), ...middle];
    // As in `scatter`, crowded places are left out while there is room elsewhere.
    if (all.some((q) => distance(p, q) < RULES.minSeparation) && rng() > 0.02) continue;
    if (distance(p, mirror(p)) < RULES.minSeparation || count - total() === 1) middle.push(halfway(p, mirror(p)));
    else pairs.push(p);
  }
  for (let i = 0; i < layout.evenness + 3; i++) {
    const moved = spread([...pairs, ...pairs.map(mirror), ...middle], shape);
    const n = pairs.length;
    const next = pairs.map((_, k) => (k ? halfway(moved[k], mirror(moved[n + k])) : home));
    middle = moved.slice(2 * n).map((p) => halfway(p, mirror(p)));
    // Twins that come too close become one.
    pairs = next.filter((p) => distance(p, mirror(p)) >= RULES.minSeparation);
    middle.push(...next.filter((p) => !pairs.includes(p)).map((p) => halfway(p, mirror(p))));
  }
  const points = [...pairs.flatMap((p) => [p, mirror(p)]), ...middle];
  if (!points.every((p) => shape.inside(p.x, p.y)) || !wellConnected(points, layout)) return null;
  const systems = populate(points, rng);
  const twins = 2 * pairs.length;
  for (let i = 0; i < twins; i += 2) {
    const { size, capacity, rate } = systems[i];
    Object.assign(systems[i + 1], { size, capacity, rate });
  }
  // From the middle, twins are equally near. A nest there tries the first one first, so a coin decides which.
  for (const { near } of systems.slice(twins)) {
    const favourite = rng() < 0.5 ? 0 : 1;
    for (let k = 0; k + 1 < near.length; k++) {
      const a = near[k];
      if (a >= twins || near[k + 1] !== (a ^ 1)) continue;
      const pair = a - (a % 2);
      near[k] = pair + favourite;
      near[k + 1] = pair + 1 - favourite;
      k++;
    }
  }

  // Nests are as far from one player as from the other: in pairs, and an odd one on the line in the middle.
  const nests: number[] = [];
  const safety = (s: StarSystem) => {
    const apart = nests.length ? Math.min(...nests.map((n) => distance(s, systems[n]))) : 0;
    return Math.min(s.dist, distance(s, systems[1])) + apart / 4 - (shape.nests ? distance(s, shape.nests[0]) : 0);
  };
  const best = (from: StarSystem[]) => from.filter((s) => !nests.includes(s.id)).reduce<StarSystem | null>(
    (a, b) => (a && safety(a) >= safety(b) ? a : b), null);
  if (nestCount % 2) {
    const pick = best(systems.slice(twins));
    if (!pick) return null;
    nests.push(pick.id);
  }
  while (nests.length < nestCount) {
    const pick = best(systems.slice(2, twins).filter((s) => s.id % 2 === 0));
    if (!pick) return null;
    nests.push(pick.id, pick.id + 1);
  }
  for (const n of nests) enlarge(systems[n]);
  return { systems, home: 0, nests, rival: 1, mirror };
}

/** Systems of random sizes at these points. The first is Command. */
function populate(points: Point[], rng: () => number): StarSystem[] {
  const names = [...NAMES];
  const systems = points.map((p, id): StarSystem => {
    const size = id === 0 ? 4 : 1 + Math.floor(rng() * 3.4);
    const capacity = 20 + size * 20;
    return {
      id,
      name: id === 0 ? "" : names.splice(Math.floor(rng() * names.length), 1)[0],
      ...p,
      dist: distance(p, points[0]),
      size,
      capacity,
      rate: capacity / 25,
      near: [],
    };
  });
  const homeNames = HOME_NAMES.filter((n) => names.includes(n));
  systems[0].name = homeNames[Math.floor(rng() * homeNames.length)];
  for (const s of systems)
    s.near = systems
      .filter((o) => o !== s && distance(o, s) <= RULES.jumpRange)
      .sort((a, b) => distance(a, s) - distance(b, s))
      .map((o) => o.id);
  return systems;
}
