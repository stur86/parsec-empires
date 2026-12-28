import { wakeSound } from "./sound";

/** Time for the logo to draw itself (see public/lightcone.svg) and then stay for a moment, in ms. */
const SHOW_TIME = 3400;
/** As in the style sheet, which also sets how long to hold for a skip. */
const FADE_TIME = 500;
/** A press let go within this time is a tap. A longer one was the start of a hold. */
const TAP_TIME = 300;

/** The story so far, one screen each, with public/intro-1.svg and so on. */
const INTRO = [
  "The day we learned how to reach the stars was not one of celebration - it was a warning.",
  "An encrypted message came from a distant cluster. It took our best minds years to make sense of it.",
  "It contained the plans for engines and hulls that could withstand relativistic speeds, reach other stars in only a few years.",
  "It also warned us that we would need them. A helpful hand stretched across the stars - or perhaps, a last act of spite and revenge by those about to succumb to their enemy.",
  "The Swarm is coming. But unlike their last victims...",
  "...we will be ready.",
];
/** For the pictures to play out, and for a slow reader. */
const readingTime = (text: string) => Math.max(9000, 4500 + 60 * text.length);

type Outcome = "time" | "tap" | "hold";

/**
 * Follows keys and the pointer on `el`. Holding one fills the ring in the corner. What
 * ends a screen also ends the press, which does nothing to the next one, nor to the page below.
 */
function watchPresses(el: HTMLElement) {
  let finish: ((o: Outcome) => void) | null = null;
  let over = false;
  let heldKey: string | null = null;
  let pressedAt: number | null = null;

  const cancel = () => {
    pressedAt = null;
    el.classList.remove("holding");
  };
  const settle = (o: Outcome) => {
    cancel();
    finish?.(o);
    finish = null;
  };
  const press = () => {
    pressedAt = performance.now();
    el.classList.add("holding");
  };
  const letGo = () => {
    const tapped = pressedAt !== null && performance.now() - pressedAt < TAP_TIME;
    cancel();
    if (tapped) settle("tap");
  };
  const forgetKey = () => {
    heldKey = null;
    if (over) stopListening();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (heldKey === null) {
      // Browser shortcuts are not meant for the game.
      if (over || e.repeat || e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) return;
      heldKey = e.code;
      press();
    }
    // Else a key that is still down when the menu appears would press its first button.
    e.preventDefault();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code !== heldKey) return;
    e.preventDefault();
    letGo();
    forgetKey();
  };
  const onBlur = () => {
    cancel();
    forgetKey();
  };
  const onPointerDown = () => {
    wakeSound();
    press();
  };
  function stopListening(): void {
    removeEventListener("keydown", onKeyDown, true);
    removeEventListener("keyup", onKeyUp, true);
    removeEventListener("pointerup", letGo);
    removeEventListener("pointercancel", cancel);
    removeEventListener("blur", onBlur);
  }

  addEventListener("keydown", onKeyDown, true);
  addEventListener("keyup", onKeyUp, true);
  addEventListener("pointerup", letGo);
  addEventListener("pointercancel", cancel);
  addEventListener("blur", onBlur);
  el.addEventListener("pointerdown", onPointerDown);
  el.addEventListener("contextmenu", (e) => e.preventDefault()); // What a long press opens on a touch screen.
  el.querySelector(".ring .full")!.addEventListener("transitionend", () => {
    if (el.classList.contains("holding")) settle("hold");
  });

  return {
    /** Resolves with what ends a screen. Time only runs out while the page can be seen. */
    next(ms: number): Promise<Outcome> {
      return new Promise((resolve) => {
        const timeUp = () => {
          if (document.hidden) document.addEventListener("visibilitychange", timeUp, { once: true });
          else settle("time");
        };
        const timer = setTimeout(timeUp, ms);
        finish = (o) => {
          clearTimeout(timer);
          document.removeEventListener("visibilitychange", timeUp);
          resolve(o);
        };
      });
    },
    stop(): void {
      over = true;
      cancel();
      // A key that is still down is followed until it is let go.
      if (heldKey === null) stopListening();
    },
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Loads a picture, whose animation starts with it. False if there is none. */
const load = (img: HTMLImageElement) => img.decode().then(() => true, () => false);

/** Fades a screen out. */
async function leave(screen: HTMLElement): Promise<void> {
  screen.classList.add("gone");
  await wait(FADE_TIME);
  screen.remove();
}

/**
 * Plays the studio logo and then the intro. A full ring skips the logo, or all of the intro. A tap turns to
 * the next screen of the intro, but leaves the logo alone. Resolves when the last screen starts to fade.
 */
export async function splash(el: HTMLElement): Promise<void> {
  const presses = watchPresses(el);

  // A game without its logo should still start.
  const logo = el.querySelector("img")!;
  if (await load(logo)) {
    const end = performance.now() + SHOW_TIME;
    while (await presses.next(Math.max(0, end - performance.now())) === "tap");
  }
  await leave(logo);

  for (const [i, text] of INTRO.entries()) {
    const screen = document.createElement("figure");
    const picture = new Image();
    picture.src = `intro-${i + 1}.svg`;
    picture.alt = "";
    const caption = document.createElement("figcaption");
    caption.textContent = text;
    if (await load(picture)) screen.append(picture);
    screen.append(caption);
    el.prepend(screen);
    const outcome = await presses.next(readingTime(text));
    if (outcome === "hold" || i === INTRO.length - 1) break;
    await leave(screen);
  }

  presses.stop();
  void leave(el);
}
