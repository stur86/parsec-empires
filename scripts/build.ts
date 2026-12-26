/** Writes a static, self-contained copy of the game to dist/. */
import { cp, mkdir } from "node:fs/promises";
import { bundle, root } from "./bundle";

const base = decodeURIComponent(root);
await mkdir(`${base}dist`, { recursive: true });
await cp(`${base}public`, `${base}dist`, { recursive: true });
await Bun.write(`${base}dist/main.js`, await bundle(true));
console.log("Built dist/");
