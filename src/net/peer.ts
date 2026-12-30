import { every } from "./clock";
import { CodeError, decodeCode, encodeCode } from "./code";

/** They only tell each browser its address as seen from the internet. Two, in case one is down. */
const STUN = ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"];
/** Longest wait for our own addresses, in ms. */
const GATHER = 5000;
/** How often the joiner knocks again while the host has not pasted the response, in ms. */
const KNOCK = 8000;
/** How long the host tries to connect after pasting it, in ms. */
const PATIENCE = 30000;
/** Bytes per piece of a message. Browsers limit the size of what they send in one go. */
const PIECE = 16000;
/** Unsent bytes above which the connection counts as busy. */
const BACKLOG = 500_000;

const ufragOf = (sdp: string) => /^a=ice-ufrag:(\S+)/m.exec(sdp)?.[1] ?? "";

/** A direct connection to the other player's browser. */
export class Peer {
  onopen = () => {};
  onmessage = (_message: unknown) => {};
  /** The connection was lost, or never made. Called once, and not after `close`. */
  onclose = () => {};
  open = false;
  private closed = false;
  private channel: RTCDataChannel | null = null;
  private stopKnocking = () => {};
  private patience: ReturnType<typeof setTimeout> | undefined;
  /** Compression takes a moment, so messages wait here for their turn. */
  private outbox: Promise<void> = Promise.resolve();
  private inbox: Promise<void> = Promise.resolve();
  private pieces: Uint8Array[] = [];

  private constructor(private readonly pc: RTCPeerConnection) {
    pc.onconnectionstatechange = () => {
      // Before the first connection a failure only means that the other side is not ready.
      if (this.open && pc.connectionState === "failed") this.lose();
    };
  }

  /** The first step: gives the code to send to the other player. */
  static async host(): Promise<{ peer: Peer; code: string }> {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: STUN }] });
    const peer = new Peer(pc);
    peer.use(pc.createDataChannel("game"));
    await pc.setLocalDescription(await pc.createOffer());
    return { peer, code: await encodeCode("offer", await peer.gathered()) };
  }

  /** The second step, by the other player: takes the host's code and gives the response. */
  static async join(hostCode: string): Promise<{ peer: Peer; code: string }> {
    const offer = await decodeCode("offer", hostCode);
    const pc = new RTCPeerConnection({ iceServers: [{ urls: STUN }] });
    const peer = new Peer(pc);
    pc.ondatachannel = (e) => peer.use(e.channel);
    const addresses = [...offer.matchAll(/^a=candidate:\S+ (.+?)\r?$/gm)].map((m) => m[1]);
    try {
      // The host starts the encryption handshake, once it has the response. We would start now, and a browser
      // gives up for good after a few minutes without an answer.
      const sdp = offer.replace(/^a=(candidate:.*|end-of-candidates)\r?\n/gm, "").replace("a=setup:actpass", "a=setup:active");
      await pc.setRemoteDescription({ type: "offer", sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      const code = await encodeCode("answer", `${ufragOf(offer)}\n${await peer.gathered()}`);
      peer.knock(addresses);
      return { peer, code };
    } catch {
      pc.close();
      throw new CodeError("This code does not work. Ask the host for a new one.");
    }
  }

  /** The last step, by the host: takes the response. Then `onopen` or `onclose` follows. */
  async accept(response: string): Promise<void> {
    const content = await decodeCode("answer", response);
    const [ufrag] = content.split("\n", 1);
    if (ufrag !== ufragOf(this.pc.localDescription!.sdp))
      throw new CodeError("This response is for a different host code. Send the one above again.");
    try {
      await this.pc.setRemoteDescription({ type: "answer", sdp: content.slice(ufrag.length + 1) });
    } catch {
      throw new CodeError("This code does not work. Ask for a new response.");
    }
    if (!this.open) this.patience = setTimeout(() => this.lose(), PATIENCE);
  }

  /**
   * Keeps trying the host's addresses. Routers let the host in only while we keep sending, but a browser
   * gives up after 15 s and ignores an address it has seen. A new label at the front makes it look new.
   */
  private knock(addresses: string[]): void {
    let round = 0;
    const once = () => {
      round++;
      addresses.forEach((a, i) =>
        this.pc.addIceCandidate({ candidate: `candidate:${round * 100 + i} ${a}`, sdpMLineIndex: 0 }).catch(() => {}));
    };
    once();
    this.stopKnocking = every(KNOCK, once);
  }

  private gathered(): Promise<string> {
    const { pc } = this;
    return new Promise((resolve) => {
      const done = () => resolve(pc.localDescription!.sdp);
      const check = () => pc.iceGatheringState === "complete" && done();
      pc.addEventListener("icegatheringstatechange", check);
      setTimeout(done, GATHER);
      check();
    });
  }

  private use(channel: RTCDataChannel): void {
    this.channel = channel;
    channel.binaryType = "arraybuffer";
    channel.onopen = () => {
      this.open = true;
      this.stopTimers();
      this.onopen();
    };
    channel.onclose = () => this.lose();
    channel.onmessage = (e) => this.collect(new Uint8Array(e.data as ArrayBuffer));
  }

  /** Whether a lot is still waiting to be sent. Updates can then be left out, as the next one covers them. */
  get busy(): boolean {
    return !this.channel || this.channel.bufferedAmount > BACKLOG;
  }

  /** Sends anything that can be JSON. */
  send(message: unknown): void {
    const text = JSON.stringify(message);
    this.outbox = this.outbox.then(async () => {
      const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      if (this.channel?.readyState !== "open") return;
      for (let start = 0; start < bytes.length; start += PIECE) {
        const piece = bytes.subarray(start, start + PIECE);
        // The first byte tells whether more pieces follow.
        const framed = new Uint8Array(piece.length + 1);
        framed[0] = start + PIECE < bytes.length ? 1 : 0;
        framed.set(piece, 1);
        this.channel.send(framed);
      }
    }).catch(() => {});
  }

  private collect(piece: Uint8Array): void {
    this.pieces.push(piece.slice(1));
    if (piece[0]) return;
    const whole = new Blob(this.pieces as BlobPart[]);
    this.pieces = [];
    this.inbox = this.inbox.then(async () => {
      const text = await new Response(whole.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
      if (!this.closed) this.onmessage(JSON.parse(text));
    }).catch(() => {});
  }

  private stopTimers(): void {
    this.stopKnocking();
    clearTimeout(this.patience);
  }

  private lose(): void {
    if (this.closed) return;
    this.close();
    this.onclose();
  }

  close(): void {
    this.closed = true;
    this.open = false;
    this.stopTimers();
    this.pc.close();
  }
}
