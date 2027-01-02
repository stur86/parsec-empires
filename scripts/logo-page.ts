/** Runs in the browser that scripts/logo.ts opens: draws the logo as the game does, and sends it back as a PNG. */
import { LOGO, startSign } from "../src/ui/logo";

const canvas = document.querySelector("canvas")!;
const report = (body: Blob | string) => fetch("/result", { method: "POST", body });

if (!canvas.getContext("webgl", { premultipliedAlpha: true })) void report("This browser has no WebGL");
else {
  startSign(canvas, LOGO, Infinity);
  // Asked for after the sign's own frame, so it runs right after it, while the canvas still holds the picture.
  requestAnimationFrame(() =>
    canvas.toBlob((png) => void report(png ?? "Could not make the PNG"), "image/png"));
}
