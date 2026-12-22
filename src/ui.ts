import type { Cat } from "./formats";

type Child = Node | string | null | undefined | false;
type Attrs = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function")
      el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) if (c != null && c !== false) el.append(c);
  return el;
}

const NS = "http://www.w3.org/2000/svg";

export function s(
  tag: string,
  attrs: Record<string, string | number> = {},
  ...children: Element[]
) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el as SVGElement;
}

export const EMPH = "cubic-bezier(.2,0,0,1)";
export const DECEL = "cubic-bezier(.05,.7,.1,1)";
export const ACCEL = "cubic-bezier(.3,0,.8,.15)";

// the toggle in the header wins over the system setting
export const reduced = () => {
  const m = document.documentElement.dataset.motion;
  return m
    ? m === "reduce"
    : matchMedia("(prefers-reduced-motion: reduce)").matches;
};

// phones get their own layouts: sheets from the bottom instead of popovers and panels
export const phone = matchMedia("(max-width: 760px)");

// set both so browsers without css `d` still draw the shape
export function setD(p: Element, d: string) {
  p.setAttribute("d", d);
  (p as SVGPathElement).style.setProperty("d", `path("${d}")`);
}

const ICONS = {
  x: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6",
  left: "M15 6l-6 6 6 6",
  up: "M6 15l6-6 6 6",
  check: "M5 12.5l4.5 4.5L19 7",
  save: "M12 4v11M7 10.5l5 4.5 5-4.5M5 20h14",
  retry: "M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4",
  rotate: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4",
  sidebar: "M4 5h16v14H4zM9.5 5v14",
  fitPage: "M6 3.5h12v17H6zM12 7.5v9M10 9.5l2-2 2 2M10 14.5l2 2 2-2",
  fitWidth:
    "M4 5v14M20 5v14M7.5 12h9M10 9.5L7.5 12l2.5 2.5M14 9.5l2.5 2.5-2.5 2.5",
  print: "M7 9V4h10v5M7 17H4.5V9h15v8H17M7 14h10v6H7z",
  arrow: "M5 12h14M13 6l6 6-6 6",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13z",
  search: "M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.2-4.2",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  minus: "M5 12h14",
  trash: "M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7M10.5 11v5M13.5 11v5",
  copy: "M9 9h11v11H9zM15 9V4H4v11h5",
  wrap: "M4 6h16M4 12h13a3 3 0 0 1 0 6h-4M15 15.5L12.5 18l2.5 2.5M4 18h4",
  pack: "M4 8.5h16v11H4zM4 8.5l2-4h12l2 4M12 4.5v8.5M10 13h4",
  open: "M14 5h5v5M19 5l-8 8M17.5 13.5V19h-12V6.5H11",
  clock: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.2l2.8 1.8",
  brain:
    "M12 5a3 3 0 1 0-6 .1 4 4 0 0 0-2.5 5.8 4 4 0 0 0 .6 6.6A4 4 0 1 0 12 18zM12 5a3 3 0 1 1 6 .1 4 4 0 0 1 2.5 5.8 4 4 0 0 1-.6 6.6A4 4 0 1 1 12 18zM15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4M6 18a4 4 0 0 1-2-.5M20 17.5a4 4 0 0 1-2 .5",
} as const;

export function icon(name: keyof typeof ICONS, size = 16, width = 2.2) {
  return s(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": width,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    s("path", { d: ICONS[name] })
  );
}

export const ARROW = "M5 12 L19 12 M13 6 L19 12 L13 18";
export const CHECK = "M5 12.5 L9.5 17 M9.5 17 L19 7 L19 7";
export const FOLDER = "M3.5 7 L9 7 L11 9 L20.5 9 L20.5 18.5 L3.5 18.5 Z";
export const ASK = "M5 6 L19 6 L19 16 L13 16 L9 19.5 L9 16 L5 16 Z";

// every file icon shares one path structure so they can morph into each other
const PAGE = [
  "M6 3.5 L14 3.5 L18.5 8 L18.5 20.5 L6 20.5 Z",
  "M14 3.5 L14 8 L18.5 8",
];
const FRAME = ["M4 6 L15 6 L20 6 L20 18 L4 18 Z", "M20 6 L20 6 L20 6"];
const INNER: Record<Cat, string> = {
  doc: "M9 11 L15.5 11 M9 14 L15.5 14 M9 17 L13 17",
  sheet: "M9 11.5 L15.5 11.5 M9 15 L15.5 15 M12.25 10 L12.25 18",
  image: "M7 16 L10.5 11.5 M10.5 11.5 L13 14.5 M13 14.5 L17 10",
  audio: "M9 10.5 L9 15.5 M12 8.5 L12 17.5 M15 10 L15 16",
  video: "M10 9 L15.5 12 M15.5 12 L10 15 M10 15 L10 9",
  archive: "M12.25 9.5 L12.25 11 M12.25 13 L12.25 14.5 M12.25 16.5 L12.25 18",
  data: "M10.5 11 L8.5 14 M8.5 14 L10.5 17 M14.5 11 L13 17",
  other: "M9.5 14 L9.5 14 M12.25 14 L12.25 14 M15 14 L15 14",
};

export function glyphPaths(cat: Cat) {
  const framed = cat === "image" || cat === "video" || cat === "audio";
  const [page, fold] = framed ? FRAME : PAGE;
  return { page, fold, inner: INNER[cat] };
}

export function glyph(
  cat: Cat,
  o: { size: number; viewBox: string; width: number; fill?: number }
) {
  const g = glyphPaths(cat);
  const page = s("path", {
    class: "morph",
    fill: "currentColor",
    "fill-opacity": o.fill ?? 0.1,
  });
  const fold = s("path", { class: "morph" });
  const inner = s("path", { class: "morph" });
  setD(page, g.page);
  setD(fold, g.fold);
  setD(inner, g.inner);
  const el = s(
    "svg",
    {
      width: o.size,
      height: o.size,
      viewBox: o.viewBox,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": o.width,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    page,
    fold,
    inner
  );
  return {
    el,
    set(c: Cat) {
      const n = glyphPaths(c);
      setD(page, n.page);
      setD(fold, n.fold);
      setD(inner, n.inner);
    },
  };
}

// tips and toasts have to go inside an open dialog, or it covers them
export const layer = () =>
  document.querySelector<HTMLElement>("dialog[open]") ?? document.body;

export function pulse(el: Element | null | undefined) {
  if (!el || reduced()) return;
  el.animate(
    [
      { opacity: 0, transform: "translateY(6px)" },
      { opacity: 1, transform: "none" },
    ],
    { duration: 260, easing: DECEL }
  );
}

// how much css zoom scales an element, so measured pixels can be turned back into css pixels
export function zoomOf(el: HTMLElement) {
  return el.getBoundingClientRect().width / el.offsetWidth || 1;
}

export function rects(root: ParentNode, attr: string) {
  const m = new Map<string, DOMRect>();
  root
    .querySelectorAll<HTMLElement>(`[${attr}]`)
    .forEach(el => m.set(el.getAttribute(attr)!, el.getBoundingClientRect()));
  return m;
}

// slide elements from where they were to where they are now
export function flip(
  root: ParentNode,
  attr: string,
  prev: Map<string, DOMRect>,
  from?: Map<string, DOMRect>
) {
  if (reduced()) return;
  root.querySelectorAll<HTMLElement>(`[${attr}]`).forEach(el => {
    const id = el.getAttribute(attr)!;
    const b = el.getBoundingClientRect();
    const z = zoomOf(el);
    const a = prev.get(id);
    if (a) {
      const dx = (a.left - b.left) / z;
      const dy = (a.top - b.top) / z;
      if (Math.abs(dx) + Math.abs(dy) > 1)
        el.animate(
          [{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }],
          { duration: 420, easing: EMPH }
        );
      return;
    }
    const f = from?.get(id);
    if (f) {
      el.animate(
        [
          {
            transformOrigin: "0 0",
            transform: `translate(${(f.left - b.left) / z}px,${(f.top - b.top) / z}px) scale(${(f.width / b.width).toFixed(3)},${(f.height / b.height).toFixed(3)})`,
            opacity: 0.7,
          },
          { transformOrigin: "0 0", transform: "none", opacity: 1 },
        ],
        { duration: 560, easing: EMPH }
      );
    }
  });
}

// play an exit animation, then take the element out
export function leave(el: Element, name: string, ms: number) {
  if (reduced()) {
    el.remove();
    return Promise.resolve();
  }
  (el as HTMLElement).style.animation = `${name} ${ms}ms ${ACCEL} forwards`;
  (el as HTMLElement).style.pointerEvents = "none";
  return new Promise<void>(res =>
    setTimeout(() => {
      el.remove();
      res();
    }, ms)
  );
}

export function fmtSize(b: number) {
  if (b >= 1e9) return `${(b / 1e9).toFixed(2)} GB`;
  if (b >= 1e6) return `${(b / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(b / 1e3))} KB`;
}
