import { Client } from "../sim/client";
import type { Request, Settings, Update, Welcome } from "../sim/protocol";
import { DT } from "../sim/rules";
import { Server } from "../sim/server";
import { every } from "./clock";
import type { Peer } from "./peer";

/** Time between messages to the other player, in ms. */
const BEAT = 100;

/** Without a word for this long, in ms, a player counts as quiet. */
const QUIET = 3000;

/** Host to guest. */
export interface HostMessage {
  /** Left out once the guest has answered. */
  welcome?: Welcome;
  update: Update;
}

/** A match being played on this page. */
export interface Match {
  readonly client: Client;
  /** Whether this page sets the speed. */
  readonly hosting: boolean;
  /** The other player is gone. */
  onlost: () => void;
  /** Brings the client up to date. For every frame. */
  sync(): void;
  /** Time to show, in years. Runs on between updates. */
  time(): number;
  /** Whether the other player has not been heard from for a while. */
  quiet(): boolean;
  stop(): void;
}

/** With the server on this page: for one player, or to host another. */
export class LocalMatch implements Match {
  readonly client: Client;
  readonly hosting = true;
  onlost = () => {};
  private readonly server: Server;
  private last = performance.now();
  private heard = performance.now();
  private stopClock = () => {};

  constructor(settings: Settings, private readonly guest?: Peer) {
    this.server = new Server(settings);
    this.client = new Client(this.server.sessions[0].welcome());
    this.sync();
    if (!guest) return;
    const session = this.server.sessions[1];
    let answered = false;
    guest.onmessage = (m) => {
      session.receive(m as Request);
      answered = true;
      this.heard = performance.now();
    };
    guest.onclose = () => {
      this.stop();
      this.onlost();
    };
    // Also runs while this tab is hidden, or the guest would be stuck.
    this.stopClock = every(BEAT, () => {
      this.sync();
      if (guest.busy) return;
      const message: HostMessage = { update: session.update() };
      if (!answered) message.welcome = session.welcome();
      guest.send(message);
    });
  }

  sync(): void {
    const now = performance.now();
    // Drops time after a stall. Hidden tabs have no frames, only the clock above.
    const seconds = Math.min(this.guest ? 0.5 : 0.1, (now - this.last) / 1000);
    this.last = now;
    const [host] = this.server.sessions;
    host.receive(this.client.request());
    this.server.advance(seconds);
    this.client.receive(host.update());
  }

  time(): number {
    return this.client.tick * DT + this.client.fraction;
  }

  quiet(): boolean {
    return !!this.guest && performance.now() - this.heard > QUIET;
  }

  stop(): void {
    this.stopClock();
    this.guest?.close();
  }
}

/** With the server on the other player's page. */
export class RemoteMatch implements Match {
  readonly client: Client;
  readonly hosting = false;
  onlost = () => {};
  private received = performance.now();
  private shown = 0;
  private readonly stopClock: () => void;

  constructor(private readonly host: Peer, welcome: Welcome, first: Update) {
    this.client = new Client(welcome);
    this.client.receive(first);
    host.onmessage = (m) => {
      this.client.receive((m as HostMessage).update);
      this.received = performance.now();
    };
    host.onclose = () => {
      this.stop();
      this.onlost();
    };
    this.stopClock = every(BEAT, () => host.send(this.client.request()));
  }

  sync(): void {}

  time(): number {
    const { tick, fraction, speed } = this.client;
    // Not far ahead of the last update, in case the next one is late.
    const since = Math.min(0.3, (performance.now() - this.received) / 1000);
    const now = tick * DT + fraction + since * speed;
    // Updates do not come evenly, and time should not go back for that.
    this.shown = speed ? Math.max(now, Math.min(this.shown, now + 0.3 * speed)) : now;
    return this.shown;
  }

  quiet(): boolean {
    return performance.now() - this.received > QUIET;
  }

  stop(): void {
    this.stopClock();
    this.host.close();
  }
}
