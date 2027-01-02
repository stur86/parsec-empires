/**
 * Writes art/logo.png: the logo as the title screen shows it, on a transparent background.
 * The game's own code draws it, in a hidden browser.
 * Usage: bun run logo [width in pixels]. Needs Chrome, Edge or Chromium; set BROWSER to its path if it is not found.
 */
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { root } from "./bundle";

/** The widest the title screen shows it, in CSS pixels: see #logo in public/style.css. */
const SHOWN_WIDTH = 600;

const width = Number(process.argv[2] ?? 1200);
if (!Number.isInteger(width) || width < 100 || width > 8192) {
  console.error("The width must be a whole number of pixels, from 100 to 8192");
  process.exit(1);
}

function findBrowser(): string {
  const { BROWSER, ProgramFiles, LOCALAPPDATA } = process.env;
  const folders = [ProgramFiles, process.env["ProgramFiles(x86)"], LOCALAPPDATA].filter((f) => f);
  const found = [
    BROWSER,
    ...folders.map((f) => `${f}/Google/Chrome/Application/chrome.exe`),
    ...folders.map((f) => `${f}/Microsoft/Edge/Application/msedge.exe`),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ...["google-chrome", "chromium", "chromium-browser", "microsoft-edge"].map((name) => Bun.which(name)),
  ].find((path) => path && existsSync(path));
  if (!found) throw new Error("No Chrome, Edge or Chromium found. Set BROWSER to the path of one.");
  return found;
}

const base = decodeURIComponent(root);
const browserPath = findBrowser();
const built = await Bun.build({ entrypoints: [`${base}scripts/logo-page.ts`], target: "browser" });
if (!built.success) throw new AggregateError(built.logs, "Bundle failed");
const script = await built.outputs[0].text();

let finish!: (result: ArrayBuffer | Error) => void;
const result = new Promise<ArrayBuffer | Error>((resolve) => { finish = resolve; });
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    const { pathname } = new URL(req.url);
    if (pathname === "/page.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
    if (pathname === "/result" && req.method === "POST") {
      const isPicture = req.headers.get("content-type") === "image/png";
      finish(isPicture ? await req.arrayBuffer() : new Error(await req.text()));
      return new Response();
    }
    if (pathname !== "/") return new Response("Not found", { status: 404 });
    return new Response(`<!DOCTYPE html><canvas style="display: block; width: ${SHOWN_WIDTH}px"></canvas>
<script type="module" src="/page.js"></script>`, { headers: { "content-type": "text/html" } });
  },
});

const profile = await mkdtemp(join(tmpdir(), "parsec-logo-"));
const browser = Bun.spawn([
  browserPath, "--headless=new", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
  "--enable-unsafe-swiftshader", // WebGL without a graphics card.
  "--force-prefers-reduced-motion", // The still version, so that the result is always the same.
  `--force-device-scale-factor=${width / SHOWN_WIDTH}`,
  server.url.href,
], { stdout: "ignore", stderr: "ignore" });
const timer = setTimeout(() => finish(new Error("The browser did not answer in 30 seconds")), 30_000);

const picture = await result;
clearTimeout(timer);
browser.kill();
await browser.exited;
server.stop(true);
// The browser can hold on to its files for a moment. What is left is in the system's temporary folder.
await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
if (picture instanceof Error) {
  console.error(picture.message);
  process.exit(1);
}
await Bun.write(`${base}art/logo.png`, picture);
const height = new DataView(picture).getUint32(20);
console.log(`Wrote art/logo.png, ${new DataView(picture).getUint32(16)} x ${height}`);
