import { wakeSound } from "./sound";

/** Time for the logo to draw itself (see public/lightcone.svg) and then stay for a moment, in ms. */
const SHOW_TIME = 3400;
/** As in the style sheet, which also sets how long to hold for a skip. */
const FADE_TIME = 500;

/**
 * Waits for the studio logo to play. Holding a key or the pointer fills the ring in the corner, and a
 * full ring skips the logo. A short press only lets the music start. Resolves when the logo starts to fade.
 */
export function splash(el: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    let ended = false;
    let heldKey: string | null = null;

    const hold = (on: boolean) => el.classList.toggle("holding", on);
    const letGo = () => {
      heldKey = null;
      hold(false);
      if (ended) stopListening();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (heldKey === null) {
        // Browser shortcuts are not meant for the game.
        if (ended || e.repeat || e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) return;
        heldKey = e.code;
        hold(true);
      }
      // Else a key that is still down when the menu appears would press its first button.
      e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== heldKey) return;
      e.preventDefault();
      letGo();
    };
    const onPointerDown = () => {
      wakeSound();
      hold(true);
    };
    const noMenu = (e: Event) => e.preventDefault();

    function stopListening(): void {
      removeEventListener("keydown", onKeyDown, true);
      removeEventListener("keyup", onKeyUp, true);
      removeEventListener("pointerup", letGo);
      removeEventListener("pointercancel", letGo);
      removeEventListener("blur", letGo);
    }
    function end(): void {
      if (ended) return;
      ended = true;
      el.classList.add("gone");
      setTimeout(() => el.remove(), FADE_TIME);
      // A key that is still down is followed until it is let go.
      if (heldKey === null) stopListening();
      resolve();
    }

    addEventListener("keydown", onKeyDown, true);
    addEventListener("keyup", onKeyUp, true);
    addEventListener("pointerup", letGo);
    addEventListener("pointercancel", letGo);
    addEventListener("blur", letGo);
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("contextmenu", noMenu); // What a long press opens on a touch screen.
    el.querySelector(".ring .full")!.addEventListener("transitionend", () => {
      if (el.classList.contains("holding")) end();
    });
    // The logo's own clock starts when it has loaded. A game without its logo should still start.
    el.querySelector("img")!.decode().then(() => setTimeout(end, SHOW_TIME), end);
  });
}
