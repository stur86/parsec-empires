export const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

export async function bundle(minify: boolean) {
  const result = await Bun.build({
    entrypoints: [`${decodeURIComponent(root)}src/main.ts`],
    target: "browser",
    minify,
    sourcemap: minify ? "none" : "inline",
  });
  if (!result.success) throw new AggregateError(result.logs, "Bundle failed");
  return result.outputs[0];
}
