import { factionColor } from "./theme";
import { HUMAN } from "../sim/rules";

/** Block letters, drawn here so that the logo needs no font. */
const GLYPHS: Record<string, string[]> = {
  P: ["######", "##..##", "##..##", "######", "##....", "##....", "##...."],
  A: ["..##..", ".####.", "##..##", "##..##", "######", "##..##", "##..##"],
  R: ["######", "##..##", "##..##", "#####.", "##..##", "##..##", "##..##"],
  S: ["######", "##....", "##....", "######", "....##", "....##", "######"],
  E: ["######", "##....", "##....", "#####.", "##....", "##....", "######"],
  C: ["######", "##..##", "##....", "##....", "##....", "##..##", "######"],
  M: ["##....##", "###..###", "########", "##.##.##", "##....##", "##....##", "##....##"],
  I: ["##", "##", "##", "##", "##", "##", "##"],
};
const LINES = ["PARSEC", "EMPIRES"];
const ROWS = 7;
/** All in units of a cell's width in the longest line. */
const CELL_HEIGHT = 1.25;
const LINE_GAP = 2.2;
const MARGIN = 4;
const SLANT = 0.22;

const lineCells = (text: string) =>
  [...text].reduce((n, c) => n + GLYPHS[c][0].length, text.length - 1);
const TEXT_WIDTH = Math.max(...LINES.map(lineCells));
const TEXT_HEIGHT = LINES.length * ROWS * CELL_HEIGHT + (LINES.length - 1) * LINE_GAP;
const WIDTH = TEXT_WIDTH + SLANT * TEXT_HEIGHT + 2 * MARGIN;
const HEIGHT = TEXT_HEIGHT + 2 * MARGIN;

/** The flat artwork: slanted text with a glow, both lines equally wide. */
function artwork(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d")!;
  const unit = width / WIDTH;
  g.setTransform(unit, 0, -SLANT * unit, unit, (MARGIN + SLANT * TEXT_HEIGHT) * unit, MARGIN * unit);
  LINES.forEach((text, i) => {
    const cell = TEXT_WIDTH / lineCells(text);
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
    g.fillStyle = i === 0 ? "#dfe7f2" : factionColor(HUMAN);
    g.shadowColor = factionColor(HUMAN);
    g.shadowBlur = 2.2 * unit;
    g.fill(path);
  });
  return canvas;
}

const VERTEX = `
attribute vec2 p;
varying vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

/** Slight tube curvature, colour fringes, scanlines and a slow rolling band. */
const FRAGMENT = `
precision highp float;
varying vec2 uv;
uniform sampler2D art;
uniform float time;
uniform float line; // device pixels per scanline
void main() {
  vec2 c = uv * 2.0 - 1.0;
  c *= 1.0 + 0.035 * c.yx * c.yx;
  vec2 q = c * 0.5 + 0.5;
  float fringe = 0.0012 + 0.0016 * abs(c.x);
  vec3 rgb = vec3(
    texture2D(art, q - vec2(fringe, 0.0)).r,
    texture2D(art, q).g,
    texture2D(art, q + vec2(fringe, 0.0)).b);
  float scan = 0.80 + 0.20 * cos(6.2831853 * gl_FragCoord.y / line);
  float band = 1.0 + 0.10 * exp(-60.0 * pow(fract(uv.y + time * 0.12) - 0.5, 2.0));
  float flicker = 1.0 + 0.012 * sin(time * 37.0);
  rgb *= scan * band * flicker * (1.06 - 0.12 * dot(c, c) * 0.5);
  gl_FragColor = vec4(rgb, max(rgb.r, max(rgb.g, rgb.b)));
}`;

/** Draws the logo on `canvas` whenever it is on screen. Without WebGL it stays flat. */
export function startLogo(canvas: HTMLCanvasElement): void {
  canvas.style.aspectRatio = `${WIDTH} / ${HEIGHT}`;
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true });
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let uniforms: { time: WebGLUniformLocation | null; line: WebGLUniformLocation | null } | null = null;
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
      if (!gl.isContextLost()) console.error("Logo shader:", gl.getProgramInfoLog(program));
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
    uniforms = { time: gl.getUniformLocation(program, "time"), line: gl.getUniformLocation(program, "line") };
    drawnWidth = 0;
  }

  function draw(now: number): void {
    requestAnimationFrame(draw);
    if (!canvas.clientWidth) return; // on a hidden page
    const ratio = Math.min(2, devicePixelRatio);
    const width = Math.round(canvas.clientWidth * ratio);
    const resized = width !== drawnWidth;
    if (resized) {
      canvas.width = width;
      canvas.height = Math.round(width * HEIGHT / WIDTH);
    }
    if (!gl) {
      if (resized) canvas.getContext("2d")?.drawImage(artwork(canvas.width, canvas.height), 0, 0);
      drawnWidth = width;
      return;
    }
    if (!uniforms) return;
    if (resized) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, artwork(canvas.width, canvas.height));
      drawnWidth = width;
    }
    gl.uniform1f(uniforms.time, still.matches ? 0 : (now / 1000) % 1000);
    gl.uniform1f(uniforms.line, 3 * ratio);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  if (gl) {
    setup(gl);
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); uniforms = null; });
    canvas.addEventListener("webglcontextrestored", () => setup(gl));
  }
  requestAnimationFrame(draw);
}
