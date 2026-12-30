/** A bare page to try the connection by itself. See scripts/connection-test.ts. */
import { Peer } from "./peer";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const area = (id: string) => $<HTMLTextAreaElement>(id);
const say = (text: string) => ($("status").textContent = text);
const seconds = (since: number) => ((performance.now() - since) / 1000).toFixed(1);

/** Bytes a full history may take: the largest thing the game would send. */
const BIG = 1_500_000;
let codeShown = 0;

function follow(peer: Peer, waiting: () => string): void {
  const timer = setInterval(() => say(waiting()), 1000);
  const trips: number[] = [];
  let big = "";
  let ping: ReturnType<typeof setInterval>;
  peer.onopen = () => {
    clearInterval(timer);
    const connected = `Connected, ${seconds(codeShown)} s after the code was made.`;
    say(connected);
    ping = setInterval(() => {
      peer.send({ ping: performance.now() });
      const mean = trips.reduce((a, b) => a + b, 0) / (trips.length || 1);
      say(`${connected}\nRound trip: ${mean.toFixed(0)} ms, ${trips.length} answers.${big}`);
    }, 200);
    peer.send({ big: Array.from({ length: BIG / 10 }, () => Math.random().toFixed(7)).join(), sent: BIG });
  };
  peer.onmessage = (m) => {
    const message = m as { ping?: number; pong?: number; big?: string };
    if (message.ping !== undefined) peer.send({ pong: message.ping });
    if (message.pong !== undefined) trips.push(performance.now() - message.pong);
    if (message.big) big = `\nA large message arrived whole: ${(message.big.length / 1e6).toFixed(1)} MB.`;
  };
  peer.onclose = () => {
    clearInterval(timer);
    clearInterval(ping);
    say("The connection was lost, or could not be made. Reload both pages to try again.");
  };
  addEventListener("pagehide", () => peer.close());
}

function show(code: string, label: string): void {
  codeShown = performance.now();
  $("mine-label").textContent = label;
  area("code").value = code;
  $("mine").hidden = false;
}

/** Shows what goes wrong, and lets the player try again. */
const attempt = (button: string, action: () => Promise<void>) => {
  $(button).onclick = async () => {
    $<HTMLButtonElement>(button).disabled = true;
    try {
      await action();
    } catch (e) {
      say((e as Error).message);
      $<HTMLButtonElement>(button).disabled = false;
    }
  };
};

attempt("host", async () => {
  const { peer, code } = await Peer.host();
  $("start").hidden = true;
  show(code, "Send this code to the other player:");
  $("paste-reply").hidden = false;
  say("Waiting for the response code.");
  attempt("connect", async () => {
    await peer.accept(area("response").value);
    const since = performance.now();
    follow(peer, () => `Connecting, ${seconds(since)} s…`);
  });
});

$("join").onclick = () => {
  $("start").hidden = true;
  $("paste-host").hidden = false;
};

attempt("reply", async () => {
  const { peer, code } = await Peer.join(area("host-code").value);
  show(code, "Send this response back to the host, and keep this page open:");
  follow(peer, () => `Waiting for the host to paste it, ${seconds(codeShown)} s…`);
});

$("copy").onclick = async () => {
  area("code").select();
  await navigator.clipboard.writeText(area("code").value).catch(() => document.execCommand("copy"));
  $("copy").textContent = "Copied";
  setTimeout(() => ($("copy").textContent = "Copy"), 1500);
};
