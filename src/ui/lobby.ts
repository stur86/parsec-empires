import { Peer } from "../net/peer";
import type { Settings } from "../sim/protocol";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const area = (id: string) => $<HTMLTextAreaElement>(id);

/** The first thing the host sends. */
interface Hello {
  settings: Settings;
}

interface Hooks {
  /** Both players are there. The host's settings are the match's. */
  connected(settings: Settings): void;
  /** After it was made. */
  lost(): void;
}

/** The pages where two players exchange codes, and the connection that comes of it. */
export class Lobby {
  private peer: Peer | null = null;
  /** Changes when the player leaves, so that what was still being prepared is dropped. */
  private visit = 0;
  private settings: Settings | null = null;

  constructor(private readonly hooks: Hooks) {
    for (const b of document.querySelectorAll<HTMLButtonElement>("[data-copy]"))
      b.onclick = () => void copy(area(b.dataset.copy!), b);
    $("h-connect").onclick = () => void this.accept();
    $("h-renew").onclick = () => void this.host(this.settings!);
    $("j-reply").onclick = () => void this.join();
    addEventListener("pagehide", () => this.leave());
  }

  /** Makes a code for a match with these settings. */
  async host(settings: Settings): Promise<void> {
    this.leave();
    this.settings = settings;
    const { visit } = this;
    area("h-code").value = area("h-response").value = "";
    this.lockHost(true);
    $("h-renew").hidden = true;
    $("h-status").textContent = "Making a code…";
    try {
      const { peer, code } = await Peer.host();
      if (visit !== this.visit) return peer.close();
      this.follow(peer);
      area("h-code").value = code;
      this.lockHost(false);
      $("h-copy").focus();
      $("h-status").textContent = "Waiting for the response code.";
    } catch {
      if (visit === this.visit) this.hostFailed("This browser cannot connect to other players.");
    }
  }

  private lockHost(locked: boolean): void {
    for (const id of ["h-copy", "h-connect"]) $<HTMLButtonElement>(id).disabled = locked;
    area("h-response").disabled = locked;
  }

  private hostFailed(why: string): void {
    this.lockHost(true);
    $("h-status").textContent = why;
    $("h-renew").hidden = false;
  }

  private async accept(): Promise<void> {
    const { peer } = this;
    const button = $<HTMLButtonElement>("h-connect");
    button.disabled = true;
    $("h-status").textContent = "Connecting…";
    try {
      await peer?.accept(area("h-response").value);
    } catch (e) {
      if (peer !== this.peer) return;
      $("h-status").textContent = (e as Error).message;
      button.disabled = false;
    }
  }

  /** Empties the page where the host's code goes. */
  prepareJoin(): void {
    this.leave();
    area("j-host").value = area("j-code").value = $("j-status").textContent = "";
    $<HTMLButtonElement>("j-reply").disabled = false;
    $("j-paste").hidden = false;
    $("j-answer").hidden = true;
    area("j-host").focus();
  }

  private async join(): Promise<void> {
    const { visit } = this;
    const button = $<HTMLButtonElement>("j-reply");
    button.disabled = true;
    $("j-status").textContent = "Making the response…";
    try {
      const { peer, code } = await Peer.join(area("j-host").value);
      if (visit !== this.visit) return peer.close();
      this.follow(peer);
      area("j-code").value = code;
      $("j-paste").hidden = true;
      $("j-answer").hidden = false;
      $("j-copy").focus();
      $("j-status").textContent = "Waiting for the host. Keep this page open.";
    } catch (e) {
      if (visit !== this.visit) return;
      $("j-status").textContent = (e as Error).message;
      button.disabled = false;
    }
  }

  private follow(peer: Peer): void {
    this.peer = peer;
    let connected = false;
    const { settings } = this;
    const start = (s: Settings) => {
      if (connected) return;
      connected = true;
      this.hooks.connected(s);
    };
    if (settings)
      peer.onopen = () => {
        peer.send({ settings } satisfies Hello);
        start(settings);
      };
    else peer.onmessage = (m) => start((m as Hello).settings);
    peer.onclose = () => {
      this.peer = null;
      if (connected) this.hooks.lost();
      else if (settings) this.hostFailed("Could not connect. Try again with a new code. Some networks do not allow direct connections.");
      else $("j-status").textContent = "The host has left.";
    };
  }

  /** Ends the connection, or the wait for one. */
  leave(): void {
    this.visit++;
    this.peer?.close();
    this.peer = null;
    this.settings = null;
  }
}

async function copy(from: HTMLTextAreaElement, button: HTMLButtonElement): Promise<void> {
  from.select();
  await navigator.clipboard.writeText(from.value).catch(() => document.execCommand("copy"));
  button.textContent = "Copied";
  setTimeout(() => (button.textContent = "Copy"), 1500);
}
