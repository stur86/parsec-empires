import { HOME_NAMES, NAMES } from "./names";
import { MAP_SIZES, RULES, type Economy, type Layout, type MapSize, type Topology } from "./rules";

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
}

export function generateMap(
  seed: number, nestCount = 1, topology: Topology = "disc", size: MapSize = "standard",
): SectorMap {
  const rng = mulberry32(seed);
  for (;;) {
    const map = attempt(rng, nestCount, topology, MAP_SIZES[size]);
    if (map) return map;
  }
}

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
function shapeOf(topology: Topology, rng: () => number, k: number): Shape {
  const area = (x: number, y: number, inside: Shape["inside"], home: Point = { x: 0, y: 0 }): Shape => ({
    x, y, home, inside,
    pick() {
      for (;;) {
        const p = { x: x * (2 * rng() - 1), y: y * (2 * rng() - 1) };
        if (inside(p.x, p.y)) return p;
      }
    },
  });
  switch (topology) {
    case "disc": {
      const R = RULES.shape.disc * k;
      return {
        ...area(R, R, (x, y) => Math.hypot(x, y) <= R),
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
      return area(outer, outer, (x, y) => within(outer, x, y) && !within(inner, x, y), home);
    }
    case "holes": {
      const { hole, passage } = RULES.shape.holes;
      const radius = RULES.shape.holes.radius * k;
      const count = Math.round(RULES.shape.holes.count * k * k);
      const holes: Point[] = [];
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
      return area(c.x + c.radius, Math.max(c.y + c.radius, c.bend + c.width), (x, y) =>
        within(c.radius, x - home.x, y - home.y) || within(c.radius, x - far.x, y - far.y) ||
        corners.some((k) => Math.min(offLine({ x, y }, home, k), offLine({ x, y }, k, far)) <= c.width / 2), home);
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
        nests: others,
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
        nests: [far],
      };
    }
  }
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
    pick.size = 4;
    pick.capacity = 100;
    pick.rate = 4;
    nests.push(pick.id);
  }
  return { systems, home: 0, nests };
}
