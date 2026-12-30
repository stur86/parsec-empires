/** Builds dist/connection-test.html: a single file to try the connection between two computers. */
import { root } from "./bundle";

const base = decodeURIComponent(root);
const result = await Bun.build({ entrypoints: [`${base}src/net/test-page.ts`], target: "browser", minify: true });
if (!result.success) throw new AggregateError(result.logs, "Bundle failed");
const script = (await result.outputs[0].text()).replaceAll("</script", "<\\/script");
await Bun.write(`${base}dist/connection-test.html`, `<!DOCTYPE html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Parsec Empires: connection test</title>
<style>
  body { max-width: 620px; margin: 24px auto; padding: 0 16px; background: #070b12; color: #dfe7f2;
    font: 14px/1.5 ui-monospace, "Cascadia Mono", Consolas, monospace; color-scheme: dark; }
  h1 { font-size: 18px; } p { margin: 12px 0 4px; }
  textarea { width: 100%; height: 110px; box-sizing: border-box; font: 12px/1.4 inherit; background: #0b111c;
    color: inherit; border: 1px solid #243044; padding: 8px; resize: vertical; overflow-wrap: anywhere; }
  button { font: inherit; padding: 6px 14px; margin: 4px 8px 4px 0; background: #dfe7f2; color: #070b12; border: 0; cursor: pointer; }
  button:disabled { opacity: .4; cursor: default; } [hidden] { display: none; }
  #status { border: 1px solid #243044; padding: 10px; margin-top: 16px; white-space: pre-line; }
</style>
<h1>Connection test</h1>
<div id="start">
  <p>One player hosts, the other joins. The codes contain your IP address: only send them to each other.</p>
  <button id="host">Host</button><button id="join">Join</button>
</div>
<div id="paste-host" hidden><p>Paste the host's code:</p><textarea id="host-code"></textarea><button id="reply">Get my response code</button></div>
<div id="mine" hidden><p id="mine-label"></p><textarea id="code" readonly></textarea><button id="copy">Copy</button></div>
<div id="paste-reply" hidden><p>Then paste the response code here:</p><textarea id="response"></textarea><button id="connect">Connect</button></div>
<div id="status" role="status">Not connected.</div>
<script type="module">${script}</script>
</html>
`);
console.log("Built dist/connection-test.html");
