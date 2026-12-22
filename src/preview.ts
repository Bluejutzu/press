import { srcOf, type Src } from "./formats";
import { lang, t, type Key } from "./i18n";
import { errInfo, log } from "./log";
import { save, storedDest } from "./save";
import { canScroll, drag, settle, slideSwitch, type Track } from "./touch";
import {
  ACCEL,
  DECEL,
  EMPH,
  fmtSize,
  glyph,
  h,
  icon,
  phone,
  reduced,
  zoomOf,
} from "./ui";
import {
  build,
  isBig,
  noneView,
  viewsFor,
  type Entry,
  type View,
  type ViewId,
} from "./views";

// ---- the preview: one window that is nearly full screen for pictures, pages and
// video, and a panel on the right for anything made of text. It changes shape
// when stepping from one to the other

export type Side = {
  name: string;
  src: Src;
  size: number;
  load(): Promise<Blob>;
  changed?: number;
  // the file it was made from, when that one isn't here anymore
  from?: string;
  save?(): void;
};

export type PvItem = { key: string; before?: Side; after?: Side };

// for files that are gone or locked, with a message that's ready to show
export class LoadError extends Error {}

type Level = {
  list: () => PvItem[];
  key: string;
  // which one to show when a file has both
  side: "before" | "after";
};

let level: Level | null = null;
// the archives that were stepped into on the way here
const outer: Level[] = [];
let view: View | null = null;
let viewId: ViewId | null = null;
let shown: Side | null = null;
let shownKey = "";
let origin: Element | DOMRect | null | undefined;
// goes up with every change, so a slow file can't land on top of a newer one
let turn = 0;
let busyT = 0;
// how each kind of file was last looked at, so stepping through keeps it
const taste = new Map<string, ViewId>();
const wrapped: Partial<Record<ViewId, boolean>> = { text: true };

let toast: (msg: string, bad?: boolean) => void = () => {};
export const onPreviewToast = (fn: typeof toast) => (toast = fn);

// ---- a small switch with a sliding thumb, like the one in the header

function segment(onPick: (id: string) => void) {
  const thumb = h("span", { class: "pv-seg-thumb", "aria-hidden": "true" });
  const el = h(
    "div",
    { class: "pv-seg", role: "radiogroup", hidden: true },
    thumb
  );
  let ids = "";
  slideSwitch(
    el,
    () => el.querySelectorAll("button").length,
    at => onPick(el.querySelectorAll("button")[at].dataset.id!)
  );
  return {
    el,
    set(options: [id: string, label: string][], now: string) {
      el.hidden = options.length < 2;
      const next = options.map(o => o.join()).join("|");
      if (next !== ids) {
        ids = next;
        el.style.setProperty("--n", String(options.length));
        el.replaceChildren(
          thumb,
          ...options.map(([id, label]) =>
            h(
              "button",
              {
                class: "press",
                role: "radio",
                "data-id": id,
                onclick: () => onPick(id),
              },
              label
            )
          )
        );
      }
      el.style.setProperty(
        "--at",
        String(options.findIndex(o => o[0] === now))
      );
      for (const b of el.querySelectorAll("button"))
        b.setAttribute("aria-checked", String(b.dataset.id === now));
    },
  };
}

// ---- the window

const tool = (name: Parameters<typeof icon>[0], run: () => void, w = 1.9) =>
  h(
    "button",
    { class: "icon-btn md hv press", onclick: run },
    icon(name, 17, w)
  );

const sideSeg = segment(id => {
  if (!level || level.side === id) return;
  level.side = id as Level["side"];
  log("preview.side", { side: id });
  void show();
});
const viewSeg = segment(id => {
  if (!shown || viewId === id) return;
  taste.set(shown.src.fmt, id as ViewId);
  void show();
});
const backBtn = tool("left", goBack, 2.2);
const wrapBtn = tool("wrap", () => {
  if (!viewId) return;
  wrapped[viewId] = !(wrapped[viewId] ?? phone.matches);
  syncWrap();
});
const copyBtn = tool("copy", async () => {
  try {
    await view?.copy?.run();
    log("preview.copy", { view: viewId });
    toast(t("copied"));
  } catch {
    toast(t("copyFail"), true);
  }
});
const tabBtn = tool("open", async () => {
  if (!shown) return;
  // the tab has to open during the click, before anything is loaded
  const tab = window.open("", "_blank");
  if (!tab) return;
  tab.opener = null;
  const url = URL.createObjectURL(await shown.load());
  tab.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
});
const saveBtn = tool("save", () => shown?.save?.(), 2.2);
saveBtn.classList.add("accent");
const prevBtn = tool("left", () => step(-1), 2.2);
const nextBtn = tool("right", () => step(1), 2.2);
const place = h("span", { class: "pv-place mono", "aria-live": "polite" });
const steps = h("div", { class: "pv-steps" }, prevBtn, place, nextBtn);
const closeBtn = tool("x", () => closePreview(), 2.2);

const mark = h("span", { class: "pv-mark" });
const nameEl = h("h2", {
  class: "pv-name",
  id: "pv-name",
  "data-tip-clip": "",
});
const metaEl = h("div", { class: "pv-meta mono" });
const noteEl = h("div", { class: "pv-note", hidden: true });
const body = h("div", { class: "pv-body", tabindex: -1 });
const segs = h("div", { class: "pv-segs" }, sideSeg.el, viewSeg.el);
const tools = h(
  "div",
  { class: "pv-tools" },
  wrapBtn,
  copyBtn,
  tabBtn,
  saveBtn
);
const head = h(
  "header",
  { class: "pv-head" },
  backBtn,
  mark,
  h("div", { class: "pv-title" }, nameEl, metaEl),
  closeBtn
);
const bar = h("div", { class: "pv-bar" });
const win = h("div", { class: "pv" }, head, body, noteEl, bar);

// on phones the controls live at the bottom, where a thumb gets to them
function arrange() {
  if (phone.matches) bar.append(segs, steps, tools);
  else closeBtn.before(segs, tools, steps);
}
phone.addEventListener("change", arrange);
arrange();
const scrim = h("div", { class: "pv-scrim" });
const dialog = h(
  "dialog",
  { class: "pv-dialog", "aria-labelledby": "pv-name" },
  scrim,
  win
);

scrim.addEventListener("click", () => closePreview());

function syncWrap() {
  // sideways scrolling is no fun with a thumb, so phones start out wrapped
  const on = !!viewId && (wrapped[viewId] ?? phone.matches);
  wrapBtn.hidden = !view?.wraps;
  wrapBtn.setAttribute("aria-pressed", String(on));
  view?.el.classList.toggle("wrap", on);
}

function facts(s: Side, item: PvItem, extra: string[] = []) {
  const out = [s.src.fmt, fmtSize(s.size)];
  const { before, after } = item;
  if (
    before &&
    s === after &&
    before.size &&
    ["image", "audio", "video"].includes(before.src.cat) &&
    before.src.cat === after.src.cat
  ) {
    const p = Math.round((after.size / before.size - 1) * 100);
    if (p) out.push(t(p < 0 ? "smaller" : "bigger", { p: Math.abs(p) }));
  }
  out.push(...extra);
  if (s.changed)
    out.push(
      t("changed", {
        date: new Date(s.changed).toLocaleDateString(lang, {
          day: "numeric",
          month: "short",
          year: "numeric",
        }),
      })
    );
  if (s.from) out.push(t("madeFrom", { name: s.from }));
  metaEl.replaceChildren(...out.map(f => h("span", {}, f)));
}

function syncHead(item: PvItem, s: Side) {
  const list = level!.list();
  const at = list.findIndex(i => i.key === item.key);
  mark.className = `pv-mark c-${s.src.cat}`;
  mark.replaceChildren(
    glyph(s.src.cat, { size: 30, viewBox: "1 1 22 22", width: 1.6 }).el
  );
  nameEl.textContent = nameEl.dataset.tip = s.name;
  steps.hidden = list.length < 2;
  place.textContent = `${at + 1}/${list.length}`;
  prevBtn.disabled = at <= 0;
  nextBtn.disabled = at >= list.length - 1;
  backBtn.hidden = !outer.length;
  const up = outer.at(-1);
  const upItem = up?.list().find(i => i.key === up.key);
  const label = (b: HTMLElement, key: Key, name = "") =>
    b.setAttribute("aria-label", t(key, { name }));
  label(backBtn, "backTo", (upItem?.[up!.side] ?? upItem?.before)?.name);
  label(wrapBtn, "wrap");
  label(tabBtn, "openTab");
  label(saveBtn, "save", s.name);
  label(prevBtn, "prevFile");
  label(nextBtn, "nextFile");
  label(closeBtn, "closePeek");
  saveBtn.hidden = !s.save;
  sideSeg.set(
    item.before && item.after
      ? [
          ["before", t("before")],
          ["after", t("after")],
        ]
      : [],
    level!.side
  );
}

const now = () => level?.list().find(i => i.key === level!.key);
const pick = (i: PvItem) =>
  (level!.side === "after" ? i.after : i.before) ?? i.before ?? i.after!;

// `far` is how many px a swiped in view travels, buttons only nudge it
async function show(dir = 0, far = 28) {
  const item = now();
  if (!item) return closePreview();
  const mine = ++turn;
  const s = pick(item);
  const start = performance.now();
  clearTimeout(busyT);
  busyT = window.setTimeout(() => win.classList.add("busy"), 180);
  const cam = shownKey === item.key ? view?.cam?.() : undefined;
  syncHead(item, s);
  facts(s, item);

  let ids: ViewId[] = ["none"];
  let id: ViewId = "none";
  let next: View;
  try {
    const blob = await s.load();
    const input = { name: s.name, src: s.src, blob };
    ids = await viewsFor(input);
    const liked = taste.get(s.src.fmt);
    id = liked && ids.includes(liked) ? liked : ids[0];
    if (mine !== turn) return;
    // the first time there's nothing to keep showing, so the window can come right away
    if (!dialog.open) enter(id);
    next = await build(id, input, { cam, openEntry });
  } catch (e) {
    log(
      "preview.fail",
      { fmt: s.src.fmt, view: id, ...errInfo(e, [s.name]) },
      "warn"
    );
    next = noneView(s.src, e instanceof LoadError ? e.message : t("errRead"));
  }
  if (mine !== turn) {
    next.dispose?.();
    return;
  }
  clearTimeout(busyT);
  win.classList.remove("busy");
  view?.dispose?.();
  flying = false;
  view = next;
  viewId = id;
  shown = s;
  shownKey = item.key;
  if (!dialog.open) enter(id);
  shape(id);
  const at = document.activeElement;
  const idle =
    !at || at === document.body || at === dialog || body.contains(at);
  next.el.tabIndex = -1;
  body.replaceChildren(next.el);
  // so the arrow keys scroll what's shown
  if (idle) next.el.focus({ preventScroll: true });
  viewSeg.set(
    ids.map(v => [v, t(`v_${v}` as Key)]),
    id
  );
  facts(s, item, next.facts);
  noteEl.hidden = !next.note;
  noteEl.textContent = next.note || "";
  copyBtn.hidden = !next.copy;
  if (next.copy) copyBtn.setAttribute("aria-label", next.copy.label);
  // html is left out on purpose: in its own tab a page could run its scripts
  tabBtn.hidden =
    !["pdf", "image", "media"].includes(id) || s.src.fmt === "SVG";
  syncWrap();
  next.start?.();
  // swapping between before and after stays still, so differences stand out
  if (!reduced() && (dir || !cam))
    next.el.animate(
      [
        { opacity: 0, transform: `translateX(${dir * far}px)` },
        { opacity: 1, transform: "none" },
      ],
      { duration: 320, easing: DECEL }
    );
  log("preview.show", {
    fmt: s.src.fmt,
    view: id,
    side: s === item.after ? "after" : "before",
    bytes: s.size,
    ms: Math.round(performance.now() - start),
  });
}

function shape(id: ViewId) {
  win.classList.toggle("big", isBig(id));
  win.classList.toggle("wide", id === "table");
}

// ---- coming and going

function enter(id: ViewId) {
  closing?.();
  win.classList.add("still");
  shape(id);
  document.body.append(dialog);
  // the page behind stays put, and doesn't jump when its scrollbar goes
  const bar = window.innerWidth - document.documentElement.clientWidth;
  document.documentElement.style.overflow = "hidden";
  document.body.style.paddingRight = bar
    ? `${bar / zoomOf(document.body)}px`
    : "";
  dialog.showModal();
  body.focus({ preventScroll: true });
  void win.offsetWidth;
  win.classList.remove("still");
  if (reduced()) return;
  scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
  if (!isBig(id)) {
    win.animate(
      [
        { translate: phone.matches ? "0 100%" : "calc(100% + 24px) 0" },
        { translate: "0 0" },
      ],
      {
        duration: 460,
        easing: DECEL,
      }
    );
    return;
  }
  // grows out of the thumbnail that was clicked
  const from =
    origin instanceof Element ? origin.getBoundingClientRect() : origin;
  const to = win.getBoundingClientRect();
  const z = zoomOf(win);
  if (!from?.width) {
    win.animate(
      [
        { opacity: 0, transform: "scale(.94)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 360, easing: DECEL }
    );
    return;
  }
  const gap = [
    from.top - to.top,
    to.right - from.right,
    to.bottom - from.bottom,
    from.left - to.left,
  ].map(v => `${v / z}px`);
  win.animate(
    [
      { clipPath: `inset(${gap.join(" ")} round 10px)`, opacity: 0.4 },
      { opacity: 1, offset: 0.3 },
      { clipPath: "inset(0px 0px 0px 0px round 24px)", opacity: 1 },
    ],
    { duration: 480, easing: EMPH }
  );
}

let closing: (() => void) | null = null;
// a swiped away view is off screen until the next one is ready
let flying = false;
let exits: Animation[] = [];

export function closePreview(out?: "x" | "y") {
  if (!level) return;
  level = null;
  outer.length = 0;
  turn++;
  clearTimeout(busyT);
  if (!dialog.open) return;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    closing = null;
    // a "copied" note still showing moves back to the page
    dialog.querySelectorAll(".toast").forEach(el => document.body.append(el));
    dialog.close();
    dialog.remove();
    // they hold their last frame, which would keep the next preview invisible
    exits.forEach(a => a.cancel());
    exits = [];
    win.classList.remove("busy");
    win.style.translate = win.style.scale = scrim.style.opacity = "";
    flying = false;
    view?.dispose?.();
    view = viewId = shown = null;
    shownKey = "";
    body.replaceChildren();
    document.documentElement.style.overflow = "";
    document.body.style.paddingRight = "";
  };
  closing = finish;
  if (reduced()) return finish();
  const opts = { duration: 220, easing: ACCEL, fill: "forwards" } as const;
  exits = [
    scrim.animate([{}, { opacity: 0 }], opts),
    win.animate(
      // pushed away by a finger it keeps going, otherwise it leaves how it came
      out === "y" || (!isBigNow() && phone.matches)
        ? [{}, { translate: "0 105%" }]
        : isBigNow()
          ? [{ opacity: 1 }, { opacity: 0, transform: "scale(.95)" }]
          : [{}, { translate: "calc(100% + 24px) 0" }],
      opts
    ),
  ];
  setTimeout(finish, 220);
}

export function openPreview(
  list: () => PvItem[],
  key: string,
  from?: Element | DOMRect | null
) {
  closing?.();
  outer.length = 0;
  origin = from;
  level = { list, key, side: "after" };
  void show();
}

// a conversion can finish while its file is being looked at
export function refreshPreview() {
  const item = now();
  if (!item || !dialog.open || !shown) return;
  // stay on what's shown instead of jumping to the result
  if (
    item.before &&
    item.after &&
    level!.side === "after" &&
    shownKey === item.key
  )
    level!.side = "before";
  syncHead(item, pick(item));
}

const isBigNow = () => win.classList.contains("big");

function neighbour(by: number) {
  const list = level?.list() ?? [];
  return list[list.findIndex(i => i.key === level!.key) + by];
}

function step(by: number, far?: number) {
  const to = neighbour(by);
  if (!to) return;
  level!.key = to.key;
  void show(by, far);
}

// ---- fingers: sideways for the next file, down (or off to the side) to put it away

function dismiss(axis: "x" | "y"): Track {
  const size = axis === "y" ? win.offsetHeight : win.offsetWidth;
  const big = isBigNow();
  return {
    move(d) {
      const by = Math.max(0, d);
      win.style.translate = axis === "y" ? `0 ${by}px` : `${by}px 0`;
      if (big) win.style.scale = String(1 - (by / size) * 0.25);
      scrim.style.opacity = String(1 - (by / size) * 0.9);
    },
    end(d, v, ok) {
      if (ok && (v > 0.5 || (d > size * 0.28 && v > -0.2)))
        return closePreview(axis);
      settle(win);
      scrim.style.opacity = "";
    },
  };
}

function turnPage(): Track {
  const el = view!.el;
  const size = body.offsetWidth;
  return {
    move(d) {
      // pulls back when there's nothing on that side
      const by = neighbour(d < 0 ? 1 : -1) ? d : d * 0.25;
      el.style.translate = `${by}px 0`;
    },
    end(d, v, ok) {
      const by = d < 0 ? 1 : -1;
      const go =
        ok &&
        !!neighbour(by) &&
        (Math.abs(d) > size * 0.3 ? v * by < 0.2 : v * by < -0.4);
      if (!go || view?.el !== el) return settle(el);
      const from = el.style.translate;
      const to = `${-by * size}px 0`;
      flying = true;
      el.style.translate = to;
      if (!reduced())
        el.animate([{ translate: from }, { translate: to }], {
          duration: 200,
          easing: DECEL,
        });
      step(by, size * 0.6);
    },
  };
}

drag(win, (axis, dir, target, at) => {
  if (closing || !view || flying) return null;
  const inside = body.contains(target);
  // up close, one finger moves the picture around
  if (inside && view.el.classList.contains("zoomed")) return null;
  if (target.closest("audio")) return null;
  // the lower part of a video belongs to its own controls
  if (
    target instanceof HTMLVideoElement &&
    at.y > target.getBoundingClientRect().bottom - 90
  )
    return null;
  const panel = !phone.matches && !isBigNow();
  if (axis === "y")
    return dir > 0 && !panel && !(inside && canScroll(target, body, "y", 1))
      ? dismiss("y")
      : null;
  if (!inside) return panel && dir > 0 ? dismiss("x") : null;
  return canScroll(target, body, "x", dir) ? null : turnPage();
});

function openEntry(all: Entry[], at: number) {
  outer.push(level!);
  const items = all.map((e, n): PvItem => {
    const name = e.name.slice(e.name.lastIndexOf("/") + 1);
    const src = srcOf(name);
    return {
      key: String(n),
      before: {
        name,
        src,
        size: e.size,
        load: e.load,
        save: async () => {
          try {
            const out = { blob: await e.load(), name, fmt: src.fmt };
            const ok = await save([out], storedDest());
            if (ok) toast(t("downloaded", { what: ok[0].name }));
          } catch {
            toast(t("failed"), true);
          }
        },
      },
    };
  });
  level = { list: () => items, key: String(at), side: "before" };
  void show(1);
}

function goBack() {
  const up = outer.pop();
  if (!up) return;
  level = up;
  void show(-1);
}

dialog.addEventListener("cancel", e => {
  e.preventDefault();
  // the back button on phones lands here too, and should go back just one step
  if (phone.matches && outer.length) goBack();
  else closePreview();
});
// browsers may close it on their own when escape is pressed twice
dialog.addEventListener("close", () => {
  if (level) closePreview();
  closing?.();
});

dialog.addEventListener("keydown", e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const on = e.target as HTMLElement;
  if (on instanceof HTMLMediaElement) return;
  if (e.key === "ArrowLeft") step(-1);
  else if (e.key === "ArrowRight") step(1);
  else if (e.key === " " && !on.closest("button, a")) closePreview();
  else return;
  e.preventDefault();
});
// zoom keys work wherever the focus is
dialog.addEventListener("keydown", e => {
  if (
    view?.cam &&
    "+-=0".includes(e.key) &&
    !view.el.contains(e.target as Node)
  )
    view.el.dispatchEvent(new KeyboardEvent("keydown", { key: e.key }));
});

// ---- opening it from the page

const peeks = new WeakMap<Element, () => void>();

// the eye button, the thumbnail, and space while the pointer is over the row
export function peekable(
  row: HTMLElement,
  thumb: HTMLElement,
  eye: HTMLElement,
  open: () => void
) {
  peeks.set(row, open);
  row.dataset.peek = "";
  thumb.classList.add("peek");
  thumb.addEventListener("click", open);
  eye.addEventListener("click", open);
}

document.addEventListener("keydown", e => {
  if (e.key !== " " || e.repeat || dialog.open) return;
  if (document.activeElement && document.activeElement !== document.body)
    return;
  const row = [...document.querySelectorAll("[data-peek]:hover")].at(-1);
  if (!row) return;
  e.preventDefault();
  peeks.get(row)?.();
});
