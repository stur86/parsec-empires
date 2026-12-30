/**
 * The text that two players copy to each other: a browser's connection description, compressed.
 * The first letter tells the host's code from the reply.
 */
export type CodeKind = "offer" | "answer";

const PREFIX: { [K in CodeKind]: string } = { offer: "PEH-", answer: "PEJ-" };

/** Written for the player to read. */
export class CodeError extends Error {}

const through = async (data: BlobPart, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());

export async function encodeCode(kind: CodeKind, content: string): Promise<string> {
  const bytes = await through(content, new CompressionStream("deflate-raw"));
  const text = btoa(String.fromCharCode(...bytes));
  return PREFIX[kind] + text.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function decodeCode(kind: CodeKind, code: string): Promise<string> {
  // Chat programs may add line breaks.
  const text = code.replace(/\s/g, "");
  const other = kind === "offer" ? "answer" : "offer";
  if (text.startsWith(PREFIX[other]))
    throw new CodeError(kind === "offer" ? "This is a response code. Paste the host's code here."
      : "This is a host code. Paste the response code here.");
  if (!text.startsWith(PREFIX[kind])) throw new CodeError("This is not a Parsec Empires code.");
  try {
    const raw = atob(text.slice(PREFIX[kind].length).replaceAll("-", "+").replaceAll("_", "/"));
    const content = new TextDecoder().decode(
      await through(Uint8Array.from(raw, (c) => c.charCodeAt(0)), new DecompressionStream("deflate-raw")));
    if (/^v=0/m.test(content)) return content;
  } catch { /* Reported below. */ }
  throw new CodeError("This code is incomplete. Copy all of it and try again.");
}
