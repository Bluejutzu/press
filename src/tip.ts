import { DECEL, h, layer, reduced, zoomOf } from "./ui";

// one shared tooltip. it reads data-tip, or the aria-label of icon buttons.
// data-tip-clip means: only show it when the text is cut off

const SEL = "[data-tip], .icon-btn[aria-label], .send[aria-label]";
const DELAY = 450;
// once one tip has shown, moving to the next button shows its tip right away
const WARM = 500;

const el = h("div", { class: "tip", role: "tooltip", hidden: true });
let on: HTMLElement | null = null;
let showT = 0;
let hideAt = 0;

function text(t: HTMLElement) {
  if (t.hasAttribute("data-tip-clip") && t.scrollWidth <= t.clientWidth)
    return "";
  return t.dataset.tip || t.getAttribute("aria-label") || "";
}

function show(t: HTMLElement) {
  const msg = text(t);
  // touch screens: a tap would leave the tip stuck on screen
  if (!msg || !t.isConnected || !matchMedia("(hover: hover)").matches) return;
  on = t;
  el.textContent = msg;
  el.hidden = false;
  const home = layer();
  if (el.parentElement !== home) home.append(el);
  const z = zoomOf(document.body);
  const r = t.getBoundingClientRect();
  const w = el.offsetWidth;
  const ht = el.offsetHeight;
  const vw = window.innerWidth / z;
  const below = r.top / z - ht - 10 < 8;
  const x = Math.max(
    8,
    Math.min((r.left + r.width / 2) / z - w / 2, vw - w - 8)
  );
  const y = below ? r.bottom / z + 8 : r.top / z - ht - 8;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.classList.toggle("below", below);
  if (!reduced())
    el.animate(
      [
        {
          opacity: 0,
          transform: `translateY(${below ? -4 : 4}px) scale(.96)`,
        },
        { opacity: 1, transform: "none" },
      ],
      { duration: 180, easing: DECEL }
    );
}

function hide() {
  clearTimeout(showT);
  if (on) hideAt = performance.now();
  on = null;
  el.hidden = true;
}

function target(e: Event) {
  return (e.target as Element | null)?.closest?.(SEL) as HTMLElement | null;
}

document.addEventListener("pointerover", e => {
  if (e.pointerType !== "mouse") return;
  const t = target(e);
  if (t === on) return;
  hide();
  if (!t) return;
  const warm = performance.now() - hideAt < WARM;
  showT = window.setTimeout(() => show(t), warm ? 0 : DELAY);
});
document.addEventListener("pointerout", e => {
  const t = target(e);
  if (t && !t.contains(e.relatedTarget as Node)) hide();
});
document.addEventListener("pointerdown", hide, true);
document.addEventListener("scroll", hide, true);
document.addEventListener("keydown", e => e.key === "Escape" && hide());
document.addEventListener("focusin", e => {
  const t = target(e);
  hide();
  if (t?.matches(":focus-visible"))
    showT = window.setTimeout(() => show(t), 200);
});
document.addEventListener("focusout", hide);
