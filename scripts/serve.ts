/** Dev server: rebuilds the bundle on every page load. */
import { bundle, root } from "./bundle";

const dir = `${decodeURIComponent(root)}public`;
const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  hostname: "localhost",
  async fetch(req) {
    const { pathname } = new URL(req.url);
    if (pathname === "/main.js") {
      try {
        return new Response(await bundle(false), {
          headers: { "content-type": "text/javascript", "cache-control": "no-store" },
        });
      } catch (e) {
        console.error(e);
        return new Response("Build failed, see the terminal", { status: 500 });
      }
    }
    const name = pathname === "/" ? "index.html" : pathname.slice(1);
    if (!/^[\w-]+\.\w+$/.test(name)) return new Response("Not found", { status: 404 });
    const file = Bun.file(`${dir}/${name}`);
    if (!(await file.exists())) return new Response("Not found", { status: 404 });
    return new Response(file, { headers: { "cache-control": "no-store" } });
  },
});
console.log(`Parsec Empires on ${server.url}`);
