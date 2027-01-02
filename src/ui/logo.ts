import { COLORS } from "./theme";

/** Block letters, drawn here so that the signs need no font. */
const GLYPHS: Record<string, string[]> = {
  P: ["######", "##..##", "##..##", "######", "##....", "##....", "##...."],
  A: ["..##..", ".####.", "##..##", "##..##", "######", "##..##", "##..##"],
  R: ["######", "##..##", "##..##", "#####.", "##..##", "##..##", "##..##"],
  S: ["######", "##....", "##....", "######", "....##", "....##", "######"],
  E: ["######", "##....", "##....", "#####.", "##....", "##....", "######"],
  C: ["######", "##..##", "##....", "##....", "##....", "##..##", "######"],
  M: ["##....##", "###..###", "########", "##.##.##", "##....##", "##....##", "##....##"],
  I: ["##", "##", "##", "##", "##", "##", "##"],
  V: ["##....##", "##....##", "##....##", ".##..##.", ".##..##.", "..####..", "...##..."],
  T: ["######", "..##..", "..##..", "..##..", "..##..", "..##..", "..##.."],
  O: ["######", "##..##", "##..##", "##..##", "##..##", "##..##", "######"],
  Y: ["##..##", "##..##", "##..##", ".####.", "..##..", "..##..", "..##.."],
  D: ["#####.", "##..##", "##..##", "##..##", "##..##", "##..##", "#####."],
  F: ["######", "##....", "##....", "#####.", "##....", "##....", "##...."],
  L: ["##....", "##....", "##....", "##....", "##....", "##....", "######"],
  G: ["######", "##..##", "##....", "##.###", "##..##", "##..##", "######"],
  N: ["##...##", "###..##", "####.##", "##.####", "##..###", "##...##", "##...##"],
  " ": ["...", "...", "...", "...", "...", "...", "..."],
};

export interface Sign {
  /** Capitals. All lines are made equally wide. */
  lines: { text: string; color: string }[];
  glow: string;
  /** What it does besides glowing: a glint that runs over it, or a bad signal. */
  effect?: "shine" | "tear";
}
/** The game's logo. After changing how it looks, run `bun run logo` to make art/logo.png again. */
export const LOGO: Sign = {
  lines: [{ text: "PARSEC", color: COLORS.ink }, { text: "EMPIRES", color: COLORS.human }], glow: COLORS.human,
};

const ROWS = 7;
/** All in units of a cell's width in the longest line. */
const CELL_HEIGHT = 1.25;
const LINE_GAP = 2.2;
const MARGIN = 4;
const SLANT = 0.22;

const lineCells = (text: string) =>
  [...text].reduce((n, c) => n + GLYPHS[c][0].length, text.length - 1);
function measure({ lines }: Sign) {
  const textWidth = Math.max(...lines.map((l) => lineCells(l.text)));
  const textHeight = lines.length * ROWS * CELL_HEIGHT + (lines.length - 1) * LINE_GAP;
  return {
    textWidth, textHeight, width: textWidth + SLANT * textHeight + 2 * MARGIN, height: textHeight + 2 * MARGIN,
  };
}

/** The flat artwork: slanted text with a glow. */
function artwork(sign: Sign, width: number, height: number): HTMLCanvasElement {
  const size = measure(sign);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d")!;
  const unit = width / size.width;
  g.setTransform(unit, 0, -SLANT * unit, unit, (MARGIN + SLANT * size.textHeight) * unit, MARGIN * unit);
  sign.lines.forEach(({ text, color }, i) => {
    const cell = size.textWidth / lineCells(text);
    const top = i * (ROWS * CELL_HEIGHT + LINE_GAP);
    const path = new Path2D();
    let x = 0;
    for (const c of text) {
      GLYPHS[c].forEach((row, r) => {
        // A slight overlap hides the seams between cells.
        for (const run of row.matchAll(/#+/g))
          path.rect((x + run.index) * cell, top + r * CELL_HEIGHT,
            run[0].length * cell, CELL_HEIGHT + (r < ROWS - 1 ? 0.05 : 0));
      });
      x += GLYPHS[c][0].length + 1;
    }
    g.fillStyle = color;
    g.shadowColor = sign.glow;
    g.shadowBlur = 2.2 * unit;
    g.fill(path);
  });
  return canvas;
}

const VERTEX = `
attribute vec2 p;
varying vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

/** Slight tube curvature, colour fringes, scanlines and a slow rolling band, and the effects of a sign. */
const FRAGMENT = `
precision highp float;
varying vec2 uv;
uniform sampler2D art;
uniform float time;
uniform float line; // device pixels per scanline
uniform float age; // seconds since it was switched on
uniform float shine;
uniform float tear;
float hash(vec2 v) { return fract(sin(dot(v, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 c = uv * 2.0 - 1.0;
  c *= 1.0 + 0.035 * c.yx * c.yx;
  // Opens from a bright line, like an old screen.
  float open = 1.0 - pow(1.0 - clamp(age / 0.45, 0.0, 1.0), 3.0);
  c.y /= max(open, 0.02);
  vec2 q = c * 0.5 + 0.5;
  // Bursts in which rows of the picture slip sideways: one at the start, then now and then.
  float moment = floor(time * 15.0);
  float burst = tear * max(step(age, 0.9), step(0.86, hash(vec2(floor(time * 2.5), 3.0))));
  float row = floor(uv.y * 16.0);
  q.x += burst * step(0.55, hash(vec2(row, moment))) * (hash(vec2(moment, row)) - 0.5) * 0.07;
  float fringe = 0.0012 + 0.0016 * abs(c.x) + 0.004 * burst;
  vec3 rgb = vec3(
    texture2D(art, q - vec2(fringe, 0.0)).r,
    texture2D(art, q).g,
    texture2D(art, q + vec2(fringe, 0.0)).b);
  float scan = 0.80 + 0.20 * cos(6.2831853 * gl_FragCoord.y / line);
  float band = 1.0 + 0.10 * exp(-60.0 * pow(fract(uv.y + time * 0.12) - 0.5, 2.0));
  float flicker = 1.0 + 0.012 * sin(time * 37.0);
  // A glint every few seconds.
  float glint = fract((age - 0.4) / 5.0) * 5.0 * 1.3 - 0.2;
  rgb += rgb * shine * step(0.4, age) * exp(-160.0 * pow(uv.x - 0.12 * uv.y - glint, 2.0));
  rgb *= 1.0 + 1.5 * (1.0 - open);
  rgb *= scan * band * flicker * (1.06 - 0.12 * dot(c, c) * 0.5);
  if (abs(c.y) > 1.0) rgb = vec3(0.0);
  gl_FragColor = vec4(rgb, max(rgb.r, max(rgb.g, rgb.b)));
}`;

/**
 * Draws a sign on `canvas` whenever it is on screen. Without WebGL it stays flat.
 * The function it returns switches on another one in its place.
 * `maxRatio` limits the canvas pixels per CSS pixel.
 */
export function startSign(canvas: HTMLCanvasElement, sign: Sign, maxRatio = 2): (next: Sign) => void {
  let switchedOn = performance.now();
  const shape = () => {
    const { width, height } = measure(sign);
    canvas.style.aspectRatio = `${width} / ${height}`;
    return height / width;
  };
  let slope = shape();
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true });
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const names = ["time", "line", "age", "shine", "tear"] as const;
  let uniforms: Record<(typeof names)[number], WebGLUniformLocation | null> | null = null;
  let drawnWidth = 0;

  function setup(gl: WebGLRenderingContext): void {
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, "p");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) console.error("Sign shader:", gl.getProgramInfoLog(program));
      return;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    uniforms = Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)])) as typeof uniforms;
    drawnWidth = 0;
  }

  function draw(now: number): void {
    requestAnimationFrame(draw);
    if (!canvas.clientWidth) return; // on a hidden page
    const ratio = Math.min(maxRatio, devicePixelRatio);
    const width = Math.round(canvas.clientWidth * ratio);
    const resized = width !== drawnWidth;
    if (resized) {
      canvas.width = width;
      canvas.height = Math.round(width * slope);
    }
    if (!gl) {
      if (resized) canvas.getContext("2d")?.drawImage(artwork(sign, canvas.width, canvas.height), 0, 0);
      drawnWidth = width;
      return;
    }
    if (!uniforms) return;
    if (resized) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, artwork(sign, canvas.width, canvas.height));
      drawnWidth = width;
    }
    const moving = !still.matches;
    gl.uniform1f(uniforms.time, moving ? (now / 1000) % 1000 : 0);
    gl.uniform1f(uniforms.age, moving ? Math.max(0, (now - switchedOn) / 1000) : 1);
    gl.uniform1f(uniforms.shine, moving && sign.effect === "shine" ? 1 : 0);
    gl.uniform1f(uniforms.tear, moving && sign.effect === "tear" ? 1 : 0);
    gl.uniform1f(uniforms.line, 3 * ratio);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  if (gl) {
    setup(gl);
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); uniforms = null; });
    canvas.addEventListener("webglcontextrestored", () => setup(gl));
  }
  requestAnimationFrame(draw);
  return (next) => {
    sign = next;
    slope = shape();
    drawnWidth = 0;
    switchedOn = performance.now();
  };
}
