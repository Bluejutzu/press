import { baseName, convert, isMedia, PressError, type Out } from "./convert";
import {
  can,
  mimeCat,
  split,
  srcOf,
  type Cat,
  type Src,
  type Target,
} from "./formats";
import { mountDock, record, rememberToggle, type Entry } from "./history";
import { lang, onLang, setLang, t, type Key, type Lang } from "./i18n";
import { errInfo, ext, log, trace } from "./log";
import { openMenu } from "./menu";
import { mode, onMode, startTarget } from "./mode";
import {
  closePreview,
  onPreviewToast,
  openPreview,
  peekable,
  refreshPreview,
  type PvItem,
} from "./preview";
import {
  canAsk,
  save,
  storeDest,
  storedDest,
  type Dest,
  type Placed,
} from "./save";
import { modeSwitch, syncMode } from "./switch";
import { thumbFor } from "./thumbs";
import { swipeRow } from "./touch";
import {
  ACCEL,
  ARROW,
  ASK,
  CHECK,
  DECEL,
  FOLDER,
  flip,
  fmtSize,
  glyph,
  h,
  icon,
  layer,
  leave,
  pulse,
  rects,
  reduced,
  s,
  setD,
} from "./ui";

type Item = {
  id: number;
  file: File;
  src: Src;
  target: Target;
  // chosen by hand, so switching modes leaves it alone
  picked?: boolean;
  thumb: string | null;
  el: HTMLElement;
  pill: HTMLButtonElement;
  why: HTMLElement;
  remove: HTMLButtonElement;
  eye: HTMLButtonElement;
};

type Job = {
  id: number;
  file: File;
  // several files going into one zip; `file` then only stands in for them
  pack?: File[];
  src: Src;
  target: Target;
  state: "wait" | "run" | "done" | "fail";
  p: number;
  status: Key | null;
  out?: Out;
  error?: string;
  // the output name without its extension, editable in the row
  stem: string;
  saved?: boolean;
  thumb: string | null;
  outThumb: string | null;
  trace?: string;
  ctrl?: AbortController;
  el: HTMLElement;
  ui: ReturnType<typeof rowParts>;
};

const items: Item[] = [];
const jobs: Job[] = [];
const sel = new Set<number>();
let dest: Dest = storedDest();
let nextId = 0;
let menu: { close(): void; for: number | "all" } | null = null;

// ---------- header ----------

function flagDe() {
  return s(
    "svg",
    { viewBox: "0 0 30 30", width: 22, height: 22, "aria-hidden": "true" },
    s("rect", { width: 30, height: 10, fill: "#141413" }),
    s("rect", { y: 10, width: 30, height: 10, fill: "#DD0000" }),
    s("rect", { y: 20, width: 30, height: 10, fill: "#FFCE00" })
  );
}

function flagEn() {
  return s(
    "svg",
    { viewBox: "15 0 30 30", width: 22, height: 22, "aria-hidden": "true" },
    s("rect", { width: 60, height: 30, fill: "#012169" }),
    s("path", {
      d: "M0,0 L60,30 M60,0 L0,30",
      stroke: "#FFFFFF",
      "stroke-width": 6,
    }),
    s("path", {
      d: "M0,0 L30,15 M60,0 L30,15 M30,15 L0,30 M30,15 L60,30",
      stroke: "#C8102E",
      "stroke-width": 2,
    }),
    s("path", {
      d: "M30,0 v30 M0,15 h60",
      stroke: "#FFFFFF",
      "stroke-width": 10,
    }),
    s("path", {
      d: "M30,0 v30 M0,15 h60",
      stroke: "#C8102E",
      "stroke-width": 6,
    })
  );
}

const langBtns: Record<Lang, HTMLButtonElement> = {
  de: h(
    "button",
    {
      class: "flag press",
      role: "radio",
      "aria-label": "Deutsch",
      lang: "de",
      onclick: () => setLang("de"),
    },
    flagDe()
  ),
  en: h(
    "button",
    {
      class: "flag press",
      role: "radio",
      "aria-label": "English",
      lang: "en",
      onclick: () => setLang("en"),
    },
    flagEn()
  ),
};
const langGroup = h(
  "div",
  { class: "lang", role: "radiogroup" },
  h("span", { class: "lang-thumb", "aria-hidden": "true" }),
  langBtns.de,
  langBtns.en
);

function syncLang() {
  langGroup.dataset.lang = lang;
  langGroup.setAttribute("aria-label", t("language"));
  for (const l of ["de", "en"] as Lang[])
    langBtns[l].setAttribute("aria-checked", String(l === lang));
}

const sunCore = s("circle", {
  cx: 12,
  cy: 12,
  r: 4.5,
  fill: "currentColor",
  mask: "url(#moon-cut)",
});
const moonCut = s("circle", { cx: 30, cy: -4, r: 7, fill: "black" });
const rays = s(
  "g",
  {
    class: "rays",
    stroke: "currentColor",
    "stroke-width": 2,
    "stroke-linecap": "round",
  },
  s("path", {
    d: "M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4",
  })
);
const themeBtn = h(
  "button",
  { class: "icon-btn lg hv press", onclick: () => setTheme(!isDark()) },
  s(
    "svg",
    { width: 20, height: 20, viewBox: "0 0 24 24", "aria-hidden": "true" },
    s(
      "mask",
      { id: "moon-cut" },
      s("rect", { width: 24, height: 24, fill: "white" }),
      moonCut
    ),
    sunCore,
    rays
  )
);

const isDark = () => document.documentElement.dataset.theme === "dark";

function syncTheme() {
  const dark = isDark();
  const set = (el: Element, k: string, v: number) => {
    el.setAttribute(k, String(v));
    (el as SVGElement).style.setProperty(k, `${v}px`);
  };
  set(sunCore, "r", dark ? 8.5 : 4.5);
  set(moonCut, "cx", dark ? 17 : 30);
  set(moonCut, "cy", dark ? 7.5 : -4);
  rays.style.transform = dark ? "rotate(90deg) scale(.4)" : "none";
  rays.style.opacity = dark ? "0" : "1";
  themeBtn.setAttribute("aria-label", t(dark ? "toLight" : "toDark"));
}

function setTheme(dark: boolean) {
  log("pref.theme", { theme: dark ? "dark" : "light" });
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  try {
    localStorage.setItem("press.theme", dark ? "dark" : "light");
  } catch {}
  syncTheme();
}

// ---------- motion toggle ----------

try {
  const m = localStorage.getItem("press.motion");
  if (m === "reduce" || m === "full")
    document.documentElement.dataset.motion = m;
} catch {}

const motionLines = s("path", {
  class: "motion-lines",
  d: "M3 8h5M2 12h6M3 16h5",
});
const motionDot = s("circle", { class: "motion-dot", cx: 15, cy: 12, r: 4.5 });
const motionBtn = h(
  "button",
  {
    class: "icon-btn lg hv press motion-btn",
    onclick: () => {
      const reduce = !reduced();
      document.documentElement.dataset.motion = reduce ? "reduce" : "full";
      try {
        localStorage.setItem("press.motion", reduce ? "reduce" : "full");
      } catch {}
      log("pref.motion", { reduce });
      syncMotion();
    },
  },
  s(
    "svg",
    {
      width: 22,
      height: 22,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 2,
      "stroke-linecap": "round",
      "aria-hidden": "true",
    },
    motionLines,
    motionDot
  )
);

function syncMotion() {
  const r = reduced();
  motionBtn.classList.toggle("still", r);
  motionBtn.setAttribute("aria-pressed", String(r));
  motionBtn.setAttribute("aria-label", t(r ? "motionOn" : "motionOff"));
}

const tagline = h("small");
const header = h(
  "header",
  { class: "top" },
  h(
    "div",
    { class: "brand" },
    s(
      "svg",
      {
        width: 22,
        height: 22,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": 2,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
      },
      s("path", { d: "M5 9h13l-3.5-3.5M19 15H6l3.5 3.5" })
    ),
    h("span", {}, "Press ", tagline)
  ),
  modeSwitch,
  h("div", { class: "top-end" }, langGroup, motionBtn, themeBtn)
);

// ---------- composer ----------

const title = h("h1", { class: "title" });
const pickInput = h("input", {
  id: "pick",
  class: "vh",
  type: "file",
  multiple: true,
}) as HTMLInputElement;
const pickLabel = h("label", { for: "pick", class: "link hv" });
const emptyText = h("span");
const localText = h("span");
const fanTf = [
  "rotate(-14deg) translateY(2px)",
  "translateY(-8px)",
  "rotate(14deg) translateY(2px)",
];
const fanCats = (): Cat[] =>
  mode === "office" ? ["doc", "sheet", "archive"] : ["doc", "image", "audio"];
const fanGlyphs = fanCats().map((c, i) => {
  const g = glyph(c, { size: 32, viewBox: "-1 -1 26 26", width: 1.4, fill: 0 });
  g.el.style.transform = fanTf[i];
  return g;
});
const restFan = h(
  "div",
  { class: "fan rest", "aria-hidden": "true" },
  ...fanGlyphs.map(g => g.el)
);
const empty = h(
  "div",
  { class: "empty" },
  restFan,
  h("div", { class: "empty-line" }, emptyText, pickInput, pickLabel),
  h("div", { class: "empty-local" }, icon("lock", 13, 2), localText)
);
const grid = h("div", { class: "grid" });

const addInput = h("input", {
  id: "pick2",
  class: "vh",
  type: "file",
  multiple: true,
}) as HTMLInputElement;
const addLabel = h(
  "label",
  { for: "pick2", class: "icon-btn lg bordered hv press" },
  icon("plus", 18, 2)
);
const setAllText = h("span");
const setAllChev = h("span", { class: "chev" }, icon("down", 14, 2.2));
const setAll = h(
  "button",
  {
    class: "ghost hv press",
    "aria-haspopup": "menu",
    "aria-expanded": "false",
    hidden: true,
  },
  setAllText,
  setAllChev
);
const zipAllText = h("span");
const zipAll = h(
  "button",
  {
    class: "ghost zip-all hv press",
    hidden: true,
    onclick: () => zipTogether(),
  },
  icon("pack", 17, 1.8),
  zipAllText
);
const hint = h("span", { class: "hint" });
const sendPath = s("path", { class: "morph" });
setD(sendPath, ARROW);
const sendBtn = h(
  "button",
  { class: "send press", disabled: true },
  s(
    "svg",
    {
      width: 20,
      height: 20,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 2.2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    sendPath
  )
);
const toolbar = h(
  "div",
  { class: "toolbar" },
  addInput,
  addLabel,
  setAll,
  zipAll,
  rememberToggle(),
  hint,
  sendBtn
);
const inner = h("div", { class: "box-inner" }, empty, toolbar);
const box = h("div", { class: "box" }, inner);
const comp = h("div", { class: "comp" }, box);

new ResizeObserver(() => {
  box.style.height = `${inner.offsetHeight}px`;
}).observe(inner);

let hintNow = "";
let sentUntil = 0;

const ready = (it: Item) => can(it.src, ...split(it.target)) === true;

function syncHint() {
  let text = "";
  const list = items.filter(ready);
  if (!items.length) text = Date.now() < sentUntil ? t("hintSent") : "";
  else if (!list.length) text = "";
  else if (list.length === 1) text = t("hintOne");
  else {
    const kinds = new Set(list.map(i => split(i.target)[1]));
    text =
      kinds.size === 1
        ? t("hintAllTo", { n: list.length, fmt: [...kinds][0] })
        : t("hintMixed", { n: list.length, k: kinds.size });
  }
  if (text !== hintNow) {
    hint.textContent = text;
    if (text) pulse(hint);
    hintNow = text;
  }
}

// the three file icons pop in one after another
function fanIn() {
  if (reduced()) return;
  [...restFan.children].forEach((g, i) =>
    (g as SVGElement).animate(
      [
        { opacity: 0, transform: "translateY(16px) scale(.6)" },
        { opacity: 1, transform: fanTf[i] },
      ],
      {
        duration: 560,
        delay: 140 + i * 90,
        easing: "cubic-bezier(.34,1.45,.5,1)",
        fill: "backwards",
      }
    )
  );
}

// each letter gets its own span so they can slide in one by one
function setTitle(text: string) {
  if (title.getAttribute("aria-label") === text) return;
  title.setAttribute("aria-label", text);
  let i = 0;
  title.replaceChildren(
    ...text.split(" ").flatMap((w, n) => {
      const word = h(
        "span",
        { class: "word", "aria-hidden": "true" },
        ...[...w].map(c => h("span", { class: "ch", style: `--i:${i++}` }, c))
      );
      return n ? [" ", word] : [word];
    })
  );
}

function reveal(el: HTMLElement, show: boolean) {
  if (show === !el.hidden) return;
  el.hidden = !show;
  if (show && !reduced())
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
}

function syncComposer() {
  const has = items.length > 0;
  if (has && !grid.isConnected) {
    empty.remove();
    inner.prepend(grid);
  } else if (!has && grid.isConnected) {
    grid.remove();
    inner.prepend(empty);
    if (!reduced())
      empty.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 350 });
    fanIn();
  }
  const multi = items.length > 1;
  reveal(setAll, multi);
  reveal(zipAll, multi && mode === "office");
  zipAll.dataset.tip = t("zipAllTip", { n: items.length });
  const go = items.some(ready);
  sendBtn.disabled = !go;
  sendBtn.classList.toggle("on", go || sendPath.dataset.sent === "1");
  syncHint();
}

function setThumb(th: HTMLElement, url: string | null) {
  if (!url) return;
  const img = h("img", { src: url, alt: "" });
  th.querySelector("img")?.remove();
  th.querySelector("svg")?.remove();
  th.prepend(img);
  th.classList.add("pic");
  if (!reduced())
    img.animate(
      [
        { opacity: 0, transform: "scale(.9)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 300, easing: DECEL }
    );
}

function syncPill(it: Item) {
  const [cat, fmt] = split(it.target);
  const r = can(it.src, cat, fmt);
  it.pill.hidden = r !== true;
  it.why.hidden = r === true;
  it.why.textContent = r === true ? "" : r;
  const label = it.pill.firstElementChild as HTMLElement;
  if (label.textContent !== fmt) {
    label.textContent = fmt;
    if (label.textContent) pulse(it.pill);
  }
  it.pill.className = `pill hv press mono c-${cat}`;
  it.pill.setAttribute(
    "aria-label",
    t("pickLabel", { name: it.file.name, fmt })
  );
  it.eye.setAttribute("aria-label", t("peek", { name: it.file.name }));
  it.eye.dataset.tip = t("peekTip");
  it.remove.setAttribute("aria-label", t("remove", { name: it.file.name }));
}

function eyeBtn() {
  return h(
    "button",
    { class: "icon-btn md hv press eye" },
    icon("eye", 17, 1.8)
  ) as HTMLButtonElement;
}

// ---------- previews ----------

const original = (f: File, src: Src): PvItem["before"] => ({
  name: f.name,
  src,
  size: f.size,
  changed: f.lastModified,
  load: async () => f,
});

function peekItem(id: number) {
  openPreview(
    () =>
      items.map(i => ({ key: String(i.id), before: original(i.file, i.src) })),
    String(id),
    items.find(i => i.id === id)?.el.querySelector(".th")
  );
}

function jobPreview(j: Job): PvItem {
  const [cat, fmt] = split(j.target);
  const o = j.state === "done" ? j.out : undefined;
  return {
    key: String(j.id),
    // the stand-in for files zipped together isn't a file anyone could open
    before: j.pack ? undefined : original(j.file, j.src),
    after: o && {
      name: outName(j),
      src: o.count ? { cat: "archive", fmt: "ZIP" } : { cat, fmt },
      size: o.blob.size,
      load: async () => o.blob,
      save: () => saveJobs([j]),
    },
  };
}

function peekJob(j: Job) {
  openPreview(
    () => jobs.map(jobPreview).filter(p => p.before || p.after),
    String(j.id),
    j.ui.th
  );
}

function addFiles(files: File[], via = "pick") {
  if (!files.length) return;
  const formats: Record<string, number> = {};
  for (const f of files)
    formats[ext(f.name) || "?"] = (formats[ext(f.name) || "?"] || 0) + 1;
  log("files.add", {
    via,
    count: files.length,
    formats,
    bytes: files.reduce((n, f) => n + f.size, 0),
  });
  syncComposer();
  const start = items.length;
  for (const file of files) {
    const id = ++nextId;
    const src = srcOf(file.name);
    const g = glyph(src.cat, { size: 44, viewBox: "-4 -4 32 32", width: 1.6 });
    const th = h("div", { class: `th c-${src.cat}` }, g.el);
    const remove = h(
      "button",
      { class: "icon-btn hv press", onclick: () => removeItem(id) },
      icon("x", 14)
    ) as HTMLButtonElement;
    const why = h("span", { class: "chip-why" });
    const eye = eyeBtn();
    const pill = h(
      "button",
      { class: "pill", "aria-haspopup": "menu", "aria-expanded": "false" },
      h("span"),
      h("span", { class: "chev" }, icon("down", 12, 2.4))
    ) as HTMLButtonElement;
    pill.addEventListener("click", () => toggleMenu(id, pill));
    const el = h(
      "div",
      { class: "chip", "data-fid": id },
      h(
        "div",
        { class: "chip-top" },
        th,
        h(
          "div",
          { class: "chip-text" },
          h(
            "div",
            { class: "chip-name", "data-tip": file.name, "data-tip-clip": "" },
            file.name
          ),
          h("div", { class: "chip-size mono" }, fmtSize(file.size))
        ),
        remove
      ),
      h(
        "div",
        { class: "chip-bottom" },
        h("span", { class: "chip-ext mono" }, src.fmt),
        h("span", { class: "chip-arrow" }, icon("arrow", 13, 2)),
        pill,
        why,
        eye
      )
    );
    peekable(el, th, eye, () => peekItem(id));
    swipeRow(el, () => ({
      left: {
        icon: "trash",
        label: t("swipeRemove"),
        kind: "bad",
        leaves: true,
        run: () => void removeItem(id, true),
      },
    }));
    const it: Item = {
      id,
      file,
      src,
      target: startTarget(src),
      thumb: null,
      el,
      pill,
      why,
      remove,
      eye,
    };
    items.push(it);
    syncPill(it);
    if (!reduced())
      el.style.animation = `chipin .5s ${DECEL} ${(items.length - 1 - start) * 60}ms both`;
    grid.append(el);
    thumbFor(file, src).then(url => {
      it.thumb = url;
      if (el.isConnected) setThumb(th, url);
    });
  }
  syncComposer();
}

// a swipe is easily done by accident, so for a while it can be taken back.
// `drop` runs once that time is over
function undoable(name: string, restore: () => void, drop: () => void) {
  const timer = window.setTimeout(drop, 7500);
  toast(t("removed", { name }), false, {
    label: t("undo"),
    icon: "trash",
    run: () => {
      clearTimeout(timer);
      restore();
    },
  });
}

// back to how it was before leave() and the swipe
function revive(el: HTMLElement) {
  el.style.animation = el.style.pointerEvents = el.style.translate = "";
  if (!reduced())
    el.animate(
      [
        { opacity: 0, translate: "-40px 0" },
        { opacity: 1, translate: "0 0" },
      ],
      { duration: 360, easing: DECEL }
    );
}

async function removeItem(id: number, undo = false) {
  const it = items.find(i => i.id === id);
  if (!it) return;
  const at = items.indexOf(it);
  log("files.remove", { fmt: it.src.fmt });
  if (menu?.for === id || menu?.for === "all") menu.close();
  items.splice(items.indexOf(it), 1);
  await leave(it.el, "chipout", 180);
  const prev = rects(grid, "data-fid");
  const drop = () => it.thumb && URL.revokeObjectURL(it.thumb);
  if (undo)
    undoable(
      it.file.name,
      () => {
        const was = rects(grid, "data-fid");
        items.splice(at, 0, it);
        syncComposer();
        grid.insertBefore(it.el, grid.children[at] ?? null);
        syncPill(it);
        flip(grid, "data-fid", was);
        revive(it.el);
      },
      drop
    );
  else drop();
  syncComposer();
  flip(grid, "data-fid", prev);
}

function toggleMenu(forId: number | "all", anchor: HTMLButtonElement) {
  if (menu) {
    const same = menu.for === forId;
    menu.close();
    if (same) return;
  }
  const list = forId === "all" ? items : items.filter(i => i.id === forId);
  if (!list.length) return;
  anchor.setAttribute("aria-expanded", "true");
  anchor.classList.add("open");
  const m = openMenu({
    anchor,
    host: comp,
    all: forId === "all",
    items: list.map(i => ({ src: i.src, target: i.target, name: i.file.name })),
    onPick: target => {
      const [c, f] = split(target);
      const ok = list.filter(i => can(i.src, c, f) === true);
      for (const i of ok) {
        i.target = target;
        i.picked = true;
      }
      log("target.set", {
        to: target,
        files: list.length,
        applied: ok.length,
        from: [...new Set(list.map(i => i.src.fmt))],
      });
      list.forEach(syncPill);
      syncHint();
    },
    onClose: () => {
      anchor.setAttribute("aria-expanded", "false");
      anchor.classList.remove("open");
      if (menu === handle) menu = null;
    },
  });
  const handle = { close: m.close, for: forId };
  menu = handle;
}

setAll.addEventListener("click", () =>
  toggleMenu("all", setAll as HTMLButtonElement)
);

function send() {
  const go = items.filter(ready);
  if (!go.length) return;
  log("convert.queue", { count: go.length, skipped: items.length - go.length });
  enqueue(go, go.map(makeJob));
}

function zipTogether() {
  if (items.length < 2) return;
  const all = [...items];
  const files = all.map(i => i.file);
  log("convert.pack", { count: files.length });
  // local date, sorted by year first so the archives line up in a folder
  const d = new Date();
  const date = [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map(n => String(n).padStart(2, "0"))
    .join("-");
  const job = makeJob({
    // the row grows out of the first file
    id: all[0].id,
    file: new File(files, `${t("zipName", { date })}.zip`),
    pack: files,
    src: { cat: "archive", fmt: "ZIP" },
    target: "archive:ZIP",
    thumb: null,
  });
  enqueue(all, [job]);
  for (const it of all) if (it.thumb) URL.revokeObjectURL(it.thumb);
}

function enqueue(go: Item[], fresh: Job[]) {
  menu?.close();
  const from = rects(grid, "data-fid");
  const prevRows = rects(rowsEl, "data-jid");
  for (const it of go) items.splice(items.indexOf(it), 1);
  jobs.unshift(...fresh);
  const first = rowsEl.firstElementChild;
  for (const j of fresh) rowsEl.insertBefore(j.el, first);
  for (const it of go) it.el.remove();
  sentUntil = Date.now() + 2500;
  setTimeout(syncHint, 2600);
  sendPath.dataset.sent = "1";
  setD(sendPath, CHECK);
  setTimeout(() => {
    sendPath.dataset.sent = "";
    setD(sendPath, ARROW);
    syncComposer();
  }, 700);
  syncComposer();
  syncTray();
  flip(grid, "data-fid", from);
  flip(rowsEl, "data-jid", prevRows, from);
  pump();
}

sendBtn.addEventListener("click", send);

// ---------- converted list ----------

const trayTitle = h("span", { class: "tray-title" });
const trayCount = h("span", { class: "mono muted" });
const destPath = s("path", { class: "morph" });
const destLead = h("span", { class: "muted" });
const destLabel = h("span");
const destBtn = h(
  "button",
  {
    class: "ghost sm hv press",
    "aria-haspopup": "menu",
    "aria-expanded": "false",
  },
  s(
    "svg",
    {
      width: 15,
      height: 15,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.8,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    destPath
  ),
  destLead,
  destLabel,
  h("span", { class: "chev" }, icon("down", 12, 2.4))
);
const destWrap = h("div", { class: "dest" }, destBtn);
const saveAllBtn = h("button", { class: "ghost sm accent hv press" });
const headNormal = h(
  "div",
  { class: "head-state" },
  trayTitle,
  trayCount,
  h("span", { class: "grow" }),
  destWrap,
  saveAllBtn
);

const clearSel = h("button", { class: "icon-btn hv press" }, icon("x", 14));
const selLabel = h("span", { class: "sel-label" });
const removeSel = h("button", { class: "ghost sm hv press" });
const saveSelText = h("span");
const saveSel = h(
  "button",
  { class: "solid sm press" },
  icon("save", 14),
  saveSelText
);
const headSel = h(
  "div",
  { class: "head-state", hidden: true },
  clearSel,
  selLabel,
  h("span", { class: "grow" }),
  removeSel,
  saveSel
);

const rowsEl = h("div", { class: "rows" });
const tray = h(
  "section",
  { class: "tray", hidden: true },
  h("div", { class: "tray-head" }, headNormal, headSel),
  rowsEl
);

function rowParts(j: { id: number; file: File; src: Src }) {
  const cbPath = s("path", {
    d: "M5 12.5l4.5 4.5L19 7",
    "stroke-dasharray": 22,
    "stroke-dashoffset": 22,
  });
  const cb = h(
    "button",
    { class: "cb", role: "checkbox", "aria-checked": "false" },
    s(
      "svg",
      {
        width: 14,
        height: 14,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "#FFFFFF",
        "stroke-width": 3,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
      },
      cbPath
    )
  );
  const g = glyph(j.src.cat, { size: 40, viewBox: "-4 -4 32 32", width: 1.6 });
  const badge = h("span", { class: "badge mono", hidden: true });
  const th = h("div", { class: `th sm c-${j.src.cat}` }, g.el, badge);
  const name = h("button", { class: "row-name", type: "button" });
  const meta = h("span", { class: "row-meta mono" });
  const pct = h("span", { class: "pct mono" });
  const saveBtn = h(
    "button",
    { class: "icon-btn md accent hv press", hidden: true },
    icon("save", 16)
  );
  const retryBtn = h(
    "button",
    { class: "icon-btn md hv press", hidden: true },
    icon("retry", 16, 2)
  );
  // when a conversion fails, try another format straight from the same file
  const fmtBtn = h(
    "button",
    {
      class: "pill hv press",
      "aria-haspopup": "menu",
      "aria-expanded": "false",
      hidden: true,
    },
    h("span"),
    h("span", { class: "chev" }, icon("down", 12, 2.4))
  ) as HTMLButtonElement;
  const eye = eyeBtn();
  const line = h("div", { class: "row-line", "aria-hidden": "true" });
  return {
    cb,
    cbPath,
    g,
    th,
    badge,
    name,
    meta,
    pct,
    saveBtn,
    fmtBtn,
    retryBtn,
    eye,
    line,
  };
}

function makeJob(
  it: Pick<Item, "id" | "file" | "src" | "target" | "thumb"> & {
    pack?: File[];
  }
): Job {
  const ui = rowParts(it);
  const el = h(
    "div",
    { class: "row", "data-jid": it.id },
    ui.cb,
    ui.th,
    h("div", { class: "row-text" }, ui.name, ui.meta),
    ui.pct,
    ui.eye,
    ui.saveBtn,
    ui.fmtBtn,
    ui.retryBtn,
    ui.line
  );
  const j: Job = {
    id: it.id,
    file: it.file,
    pack: it.pack,
    src: it.src,
    target: it.target,
    state: "wait",
    p: 0,
    status: null,
    stem: defaultStem(it),
    thumb: it.thumb,
    outThumb: null,
    el,
    ui,
  };
  ui.name.addEventListener("click", () => rename(j));
  swipeRow(el, () => ({
    left: {
      icon: "trash",
      label: t("swipeRemove"),
      kind: "bad",
      leaves: true,
      run: () => void removeJobs([j.id], true),
    },
    right:
      j.state === "done"
        ? {
            icon: "save",
            label: t("swipeSave"),
            kind: "good",
            run: () => void saveJobs([j]),
          }
        : undefined,
  }));
  peekable(el, ui.th, ui.eye, () => peekJob(j));
  nameFit.observe(ui.name.parentElement!);
  if (it.thumb) setThumb(ui.th, it.thumb);
  ui.cb.addEventListener("click", () => {
    if (sel.has(j.id)) sel.delete(j.id);
    else sel.add(j.id);
    syncRow(j);
    syncHead();
  });
  ui.saveBtn.addEventListener("click", () => saveJobs([j]));
  const again = () => {
    j.state = "wait";
    j.p = 0;
    j.error = undefined;
    syncRow(j);
    pump();
  };
  ui.retryBtn.addEventListener("click", () => {
    log("convert.retry", { trace: j.trace, to: j.target });
    again();
  });
  ui.fmtBtn.addEventListener("click", () => {
    if (menu) {
      const same = menu.for === -j.id;
      menu.close();
      if (same) return;
    }
    const anchor = ui.fmtBtn;
    anchor.setAttribute("aria-expanded", "true");
    anchor.classList.add("open");
    const m = openMenu({
      anchor,
      host: tray,
      all: false,
      items: [{ src: j.src, target: j.target, name: j.file.name }],
      onPick: target => {
        log("convert.switch", { trace: j.trace, from: j.target, to: target });
        j.target = target;
        again();
      },
      onClose: () => {
        anchor.setAttribute("aria-expanded", "false");
        anchor.classList.remove("open");
        if (menu === handle) menu = null;
      },
    });
    const handle = { close: m.close, for: -j.id };
    menu = handle;
  });
  syncRow(j);
  return j;
}

// ---------- output names ----------

const BAD_NAME = /[\\/:*?"<>|\u0000-\u001f]/g;
const SUFFIX = "_converted";

const defaultStem = (j: { file: File; pack?: File[] }) =>
  j.pack
    ? baseName(j.file.name)
    : baseName(j.file.name).replace(/_converted$/, "") + SUFFIX;

function extFor(j: Job) {
  const n = j.out?.name;
  if (n && n.lastIndexOf(".") > 0) return n.slice(n.lastIndexOf("."));
  return `.${split(j.target)[1].toLowerCase()}`;
}

const outName = (j: Job) => j.stem + extFor(j);

const measure = document.createElement("canvas").getContext("2d")!;

// long names lose their middle, so the start and the "_converted.ext" end stay readable
function fitName(j: Job) {
  const el = j.ui.name;
  const full = outName(j);
  // minus the button's side padding
  const w = (el.parentElement?.clientWidth || 0) - 14;
  const cs = getComputedStyle(el);
  measure.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const fits = (s: string) => measure.measureText(s).width <= w;
  let text = full;
  if (w > 0 && !fits(full)) {
    const ext = extFor(j).length;
    const suffix = j.stem.endsWith(SUFFIX) ? SUFFIX.length : 0;
    // keep a few letters before "_converted"; on tight rows give up the suffix before the start
    for (const keep of [ext + suffix + 5, ext + suffix, ext + 3]) {
      const end = full.slice(-Math.min(keep, full.length - 2));
      let lo = 0;
      let hi = full.length - end.length;
      while (lo < hi) {
        const m = (lo + hi + 1) >> 1;
        if (fits(full.slice(0, m) + "…" + end)) lo = m;
        else hi = m - 1;
      }
      text = full.slice(0, Math.max(lo, 1)) + "…" + end;
      if (lo >= 6) break;
    }
  }
  el.textContent = text;
  el.dataset.tip = text === full ? t("renameHint") : full;
  el.setAttribute("aria-label", t("renameLabel", { name: full }));
}

const nameFit = new ResizeObserver(ents => {
  for (const e of ents) {
    const j = jobs.find(j => j.ui.name.parentElement === e.target);
    if (j) fitName(j);
  }
});

function rename(j: Job) {
  const input = h("input", {
    class: "row-input",
    value: j.stem,
    spellcheck: "false",
    autocomplete: "off",
    "aria-label": t("renameLabel", { name: outName(j) }),
  }) as HTMLInputElement;
  const wrap = h(
    "div",
    { class: "row-edit" },
    input,
    h("span", { class: "row-ext mono" }, extFor(j))
  );
  j.ui.name.replaceWith(wrap);
  input.focus();
  input.select();
  let closed = false;
  const finish = (keep: boolean) => {
    if (closed) return;
    closed = true;
    if (keep) {
      const v = input.value.replace(BAD_NAME, "").trim();
      const next = v || defaultStem(j);
      if (next !== j.stem) log("rename", { custom: next !== defaultStem(j) });
      j.stem = next;
    }
    wrap.replaceWith(j.ui.name);
    syncRow(j);
    j.ui.name.focus({ preventScroll: true });
  };
  input.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
}

const COUNT = { pages: "pages", sheets: "sheets", files: "nFiles" } as const;

function outMeta(j: Job) {
  const o = j.out!;
  const [, fmt] = split(j.target);
  const parts = [
    o.count ? `ZIP · ${t(COUNT[o.countKind || "pages"], { n: o.count })}` : fmt,
    fmtSize(o.blob.size),
  ];
  return parts.join(" · ");
}

function syncRow(j: Job) {
  const { ui } = j;
  const [cat, fmt] = split(j.target);
  const done = j.state === "done";
  const on = sel.has(j.id);
  fitName(j);
  const from = j.pack ? t("nFiles", { n: j.pack.length }) : j.src.fmt;
  let meta = `${from} → ${fmt} · ${fmtSize(j.file.size)}`;
  if (j.state === "wait") meta += ` · ${t("waiting")}`;
  if (j.state === "run" && j.status) meta = t(j.status);
  if (done) meta = outMeta(j) + (j.saved ? ` · ${t("savedShort")}` : "");
  if (j.state === "fail") meta = j.error || t("failed");
  ui.meta.textContent = meta;
  ui.meta.classList.toggle("err", j.state === "fail");
  ui.pct.hidden = j.state !== "run";
  ui.pct.textContent = `${Math.round(j.p * 100)}%`;
  ui.saveBtn.hidden = !done;
  ui.retryBtn.hidden = j.state !== "fail";
  ui.fmtBtn.hidden = j.state !== "fail" || !!j.pack;
  ui.fmtBtn.className = `pill hv press mono c-${cat}${ui.fmtBtn.classList.contains("open") ? " open" : ""}`;
  (ui.fmtBtn.firstElementChild as HTMLElement).textContent = fmt;
  ui.fmtBtn.setAttribute(
    "aria-label",
    t("pickLabel", { name: j.file.name, fmt })
  );
  ui.saveBtn.setAttribute("aria-label", t("save", { name: outName(j) }));
  ui.retryBtn.setAttribute("aria-label", t("retry"));
  // files zipped together only have something to show once they are packed
  ui.eye.hidden = !!j.pack && !done;
  ui.eye.setAttribute("aria-label", t("peek", { name: outName(j) }));
  ui.eye.dataset.tip = t("peekTip");
  ui.cb.setAttribute("aria-checked", String(on));
  ui.cb.setAttribute("aria-label", t("select", { name: outName(j) }));
  ui.cb.classList.toggle("on", on);
  ui.cbPath.style.strokeDashoffset = on ? "0" : "22";
  j.el.classList.toggle("selected", on);
  ui.line.style.transform = `scaleX(${j.state === "run" ? j.p.toFixed(3) : done ? 1 : 0})`;
  ui.line.classList.toggle("on", j.state === "run");
  const showCat = done ? cat : j.src.cat;
  ui.th.className = `th sm c-${showCat}${ui.th.classList.contains("pic") ? " pic" : ""}`;
  ui.g.set(showCat);
  const hasPic = ui.th.classList.contains("pic");
  ui.badge.hidden = !hasPic;
  ui.badge.textContent = done ? (j.out!.count ? "ZIP" : fmt) : j.src.fmt;
}

let traySeen = false;

function syncTray() {
  const has = jobs.length > 0;
  if (has && tray.hidden) {
    tray.hidden = false;
    if (!reduced())
      tray.animate(
        [
          { opacity: 0, transform: "translateY(8px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 400, easing: DECEL }
      );
    traySeen = true;
  } else if (!has && !tray.hidden && traySeen) {
    traySeen = false;
    if (reduced()) tray.hidden = true;
    else
      tray.animate(
        [{ opacity: 1 }, { opacity: 0, transform: "translateY(8px)" }],
        { duration: 200, easing: ACCEL }
      ).onfinish = () => {
        if (!jobs.length) tray.hidden = true;
      };
  }
  syncHead();
}

let selShown = false;

function swapHead(showSel: boolean) {
  if (showSel === selShown) return;
  selShown = showSel;
  const [show, hide] = showSel ? [headSel, headNormal] : [headNormal, headSel];
  hide.hidden = true;
  show.hidden = false;
  if (!reduced())
    show.animate(
      [
        { opacity: 0, transform: "translateY(8px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 300, easing: DECEL }
    );
}

function syncHead() {
  for (const id of sel) if (!jobs.some(j => j.id === id)) sel.delete(id);
  const done = jobs.filter(j => j.state === "done");
  const selJobs = jobs.filter(j => sel.has(j.id));
  const selDone = selJobs.filter(j => j.state === "done");
  trayTitle.textContent = t("converted");
  trayCount.textContent = String(jobs.length);
  saveAllBtn.textContent = t("saveAll");
  saveAllBtn.disabled = !done.length;
  const ask = dest === "ask";
  destLead.textContent = t("saveTo");
  destLabel.textContent = t(ask ? "ask" : "downloads");
  setD(destPath, ask ? ASK : FOLDER);
  const label = t("selected", { n: selJobs.length });
  if (selJobs.length && selLabel.textContent !== label) {
    selLabel.textContent = label;
    pulse(selLabel);
  }
  removeSel.textContent = t("removeSel");
  clearSel.setAttribute("aria-label", t("clearSel"));
  saveSelText.textContent =
    selDone.length === selJobs.length
      ? t("saveN", { n: selDone.length })
      : t("saveNReady", { n: selDone.length });
  saveSel.disabled = !selDone.length;
  swapHead(selJobs.length > 0);
}

async function saveJobs(list: Job[], to: Dest = dest) {
  const done = list.filter(j => j.state === "done");
  for (const j of done) j.out!.name = outName(j);
  const outs = done.map(j => j.out!);
  if (!outs.length) return;
  const start = performance.now();
  try {
    const ok = await save(outs, to);
    if (!ok) {
      log("save.cancel", { dest: to, count: outs.length });
      // folder pickers refuse Downloads ("system files"), so offer the plain download instead
      if (outs.length > 1)
        toast(t("folderBlocked"), false, {
          label: t("downloadInstead"),
          run: () => saveJobs(list, "downloads"),
        });
      return;
    }
    log("save", {
      dest: to,
      count: outs.length,
      where: [...new Set(ok.map(p => p.where))],
      bytes: outs.reduce((n, o) => n + o.blob.size, 0),
      ms: Math.round(performance.now() - start),
    });
    for (const j of done) {
      j.saved = true;
      syncRow(j);
    }
    const what =
      outs.length === 1 ? ok[0].name : t("nFiles", { n: outs.length });
    toast(
      t(ok.some(p => p.where !== "downloads") ? "savedTo" : "downloaded", {
        what,
      })
    );
    void remember(list, ok);
  } catch (e) {
    log(
      "save.fail",
      {
        dest: to,
        count: outs.length,
        ...errInfo(
          e,
          outs.map(o => o.name)
        ),
      },
      "error"
    );
    toast(t("failed"), true);
  }
}

// converted but never saved would be lost on reload, so the browser asks first
window.addEventListener("beforeunload", e => {
  if (jobs.some(j => j.state === "run" || (j.state === "done" && !j.saved)))
    e.preventDefault();
});
async function remember(list: Job[], placed: Placed[]) {
  const entries: Entry[] = [];
  for (const p of placed) {
    const j = list.find(j => j.out === p.out);
    if (!j) continue;
    const [cat, fmt] = split(j.target);
    const thumb = j.outThumb || j.thumb;
    entries.push({
      at: Date.now(),
      name: p.name,
      fmt: p.out.count ? "ZIP" : fmt,
      cat: p.out.count ? "archive" : cat,
      size: p.out.blob.size,
      from: j.file.name,
      where: p.where,
      dir: p.dir,
      handle: p.handle,
      copy: p.where === "downloads" ? p.out.blob : undefined,
      thumb: thumb
        ? await fetch(thumb)
            .then(r => r.blob())
            .catch(() => undefined)
        : undefined,
    });
  }
  await record(entries);
}

async function removeJobs(ids: number[], undo = false) {
  const gone = jobs.filter(j => ids.includes(j.id));
  const at = jobs.indexOf(gone[0]);
  log("rows.remove", {
    count: gone.length,
    running: gone.filter(j => j.state === "run").length,
  });
  for (const j of gone) {
    j.ctrl?.abort();
    sel.delete(j.id);
    jobs.splice(jobs.indexOf(j), 1);
  }
  syncHead();
  await Promise.all(gone.map(j => leave(j.el, "rowout", 200)));
  const drop = () => {
    for (const j of gone) {
      if (j.thumb) URL.revokeObjectURL(j.thumb);
      if (j.outThumb) URL.revokeObjectURL(j.outThumb);
    }
  };
  // only ever one row at a time, from a swipe
  if (undo && gone[0])
    undoable(
      outName(gone[0]),
      () => {
        const j = gone[0];
        const was = rects(rowsEl, "data-jid");
        jobs.splice(at, 0, j);
        rowsEl.insertBefore(j.el, rowsEl.children[at] ?? null);
        // it was stopped halfway, so it starts over
        if (j.state === "run") {
          j.state = "wait";
          j.p = 0;
        }
        syncRow(j);
        syncTray();
        flip(rowsEl, "data-jid", was);
        revive(j.el);
        pump();
      },
      drop
    );
  else drop();
  const prev = rects(rowsEl, "data-jid");
  syncTray();
  flip(rowsEl, "data-jid", prev);
  pump();
}

saveAllBtn.addEventListener("click", () => saveJobs(jobs));
clearSel.addEventListener("click", () => {
  sel.clear();
  jobs.forEach(syncRow);
  syncHead();
});
removeSel.addEventListener("click", () => removeJobs([...sel]));
saveSel.addEventListener("click", async () => {
  const list = jobs.filter(j => sel.has(j.id));
  await saveJobs(list);
  sel.clear();
  jobs.forEach(syncRow);
  syncHead();
});

// save-to dropdown
let destMenu: HTMLElement | null = null;

function closeDest() {
  const m = destMenu;
  if (!m) return;
  destMenu = null;
  destBtn.setAttribute("aria-expanded", "false");
  destBtn.classList.remove("open");
  document.removeEventListener("pointerdown", destOutside, true);
  void leave(m, "popout", 130);
}

function destOutside(e: PointerEvent) {
  if (!destWrap.contains(e.target as Node)) closeDest();
}

destBtn.addEventListener("click", () => {
  if (destMenu) return closeDest();
  const option = (id: Dest, name: Key, desc: Key, disabled = false) =>
    h(
      "button",
      {
        class: "opt hv",
        role: "menuitemradio",
        "aria-checked": String(dest === id),
        disabled,
        onclick: () => {
          dest = id;
          storeDest(id);
          syncHead();
          closeDest();
        },
      },
      h(
        "span",
        { class: "opt-text" },
        h("span", { class: "opt-name" }, t(name)),
        h("span", { class: "opt-desc" }, t(desc))
      ),
      dest === id
        ? h("span", { class: "fmt-check" }, icon("check", 15, 2.4))
        : null
    );
  destMenu = h(
    "div",
    { class: "menu dest-menu", role: "menu" },
    option("downloads", "downloads", "downloadsDesc"),
    option("ask", "ask", canAsk ? "askDesc" : "askNo", !canAsk)
  );
  destMenu.style.animation = `pop .28s ${DECEL}`;
  destWrap.append(destMenu);
  destBtn.setAttribute("aria-expanded", "true");
  destBtn.classList.add("open");
  document.addEventListener("pointerdown", destOutside, true);
});

destWrap.addEventListener("keydown", e => {
  if (e.key === "Escape" && destMenu) {
    closeDest();
    destBtn.focus();
  }
});

// ---------- queue ----------

const MAX = 2;

function pump() {
  const running = jobs.filter(j => j.state === "run");
  // jobs are newest first, so walk from the end to start the oldest
  for (let i = jobs.length - 1; i >= 0 && running.length < MAX; i--) {
    const j = jobs[i];
    if (j.state !== "wait") continue;
    if (isMedia(j.src, j.target) && running.some(r => isMedia(r.src, r.target)))
      continue;
    running.push(j);
    void run(j);
  }
}

async function outThumb(j: Job) {
  const o = j.out!;
  if (o.count) return;
  const [cat, fmt] = split(j.target);
  const src: Src | null =
    cat === "image"
      ? { cat, fmt }
      : cat === "video"
        ? { cat, fmt }
        : fmt === "PDF"
          ? { cat: "doc", fmt }
          : null;
  if (!src) return;
  const url = await thumbFor(o.blob, src);
  if (!url) return;
  if (!jobs.includes(j)) return URL.revokeObjectURL(url);
  j.outThumb = url;
  setThumb(j.ui.th, url);
  syncRow(j);
}

async function run(j: Job) {
  j.state = "run";
  j.p = 0;
  j.ctrl = new AbortController();
  j.trace = trace();
  const start = performance.now();
  const ms = () => Math.round(performance.now() - start);
  log("convert.start", {
    trace: j.trace,
    from: j.src.fmt,
    to: j.target,
    bytes: j.file.size,
  });
  syncRow(j);
  try {
    j.out = await convert(
      j.file,
      j.src,
      j.target,
      {
        signal: j.ctrl.signal,
        trace: j.trace,
        progress: p => {
          j.p = Math.max(j.p, Math.min(1, p));
          j.ui.pct.textContent = `${Math.round(j.p * 100)}%`;
          j.ui.line.style.transform = `scaleX(${j.p.toFixed(3)})`;
        },
        status: k => {
          if (k) log("convert.step", { trace: j.trace, step: k, ms: ms() });
          j.status = k;
          syncRow(j);
        },
      },
      j.pack
    );
    log("convert.done", {
      trace: j.trace,
      ms: ms(),
      bytes: j.out.blob.size,
      ratio: +(j.out.blob.size / Math.max(1, j.file.size)).toFixed(3),
      ...(j.out.count ? { parts: j.out.count, kind: j.out.countKind } : {}),
    });
    if (!jobs.includes(j)) return;
    j.state = "done";
    j.p = 1;
    j.status = null;
    syncRow(j);
    refreshPreview();
    if (!reduced())
      j.ui.saveBtn.animate(
        [
          { opacity: 0, transform: "scale(.9)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 350, easing: DECEL }
      );
    void outThumb(j);
  } catch (e) {
    if (!jobs.includes(j) || (e as DOMException).name === "AbortError") {
      log("convert.abort", { trace: j.trace, ms: ms() });
      return;
    }
    log(
      "convert.fail",
      {
        trace: j.trace,
        ms: ms(),
        from: j.src.fmt,
        to: j.target,
        ...errInfo(e, [j.file.name]),
      },
      "error"
    );
    j.state = "fail";
    j.status = null;
    j.error = e instanceof PressError ? t(e.key) : t("failed");
    syncRow(j);
  } finally {
    syncHead();
    pump();
  }
}

// ---------- drop overlay ----------

let depth = 0;
let overlay: HTMLElement | null = null;

const hasFiles = (e: DragEvent) =>
  !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

function showOverlay(e: DragEvent) {
  closePreview();
  const list = [...(e.dataTransfer?.items || [])];
  const cats = [...new Set(list.map(i => mimeCat(i.type)))].slice(0, 3);
  while (cats.length < 3)
    cats.push(
      [...fanCats(), "video" as Cat, "image" as Cat].find(
        c => !cats.includes(c)
      )!
    );
  const fan = h(
    "div",
    { class: "fan", "aria-hidden": "true" },
    ...cats.map((c, i) => {
      const g = glyph(c, {
        size: 56,
        viewBox: "-1 -1 26 26",
        width: 1.3,
        fill: 0.12,
      });
      g.el.classList.add(`c-${c}`);
      g.el.style.transform = fanTf[i];
      if (!reduced())
        g.el.style.animation = `fan .45s ${DECEL} ${i * 50}ms both`;
      return g.el;
    })
  );
  overlay = h(
    "div",
    { class: "drop" },
    h(
      "div",
      { class: "drop-inner" },
      fan,
      h(
        "div",
        { class: "drop-text" },
        list.length > 1 ? t("dropN", { n: list.length }) : t("dropOne")
      )
    )
  );
  if (!reduced()) overlay.style.animation = "fade .15s";
  document.body.append(overlay);
  box.classList.add("dragging");
}

function hideOverlay(dropped: boolean) {
  depth = 0;
  box.classList.remove("dragging");
  const o = overlay;
  overlay = null;
  if (!o) return;
  if (reduced()) return o.remove();
  if (dropped)
    o.querySelectorAll<SVGElement>(".fan svg").forEach((g, i) => {
      g.style.animation = `drop .3s ${ACCEL} ${i * 30}ms forwards`;
    });
  o.style.animation = `fadeout .2s ${ACCEL} ${dropped ? ".1s" : "0s"} forwards`;
  setTimeout(() => o.remove(), dropped ? 320 : 200);
}

window.addEventListener("dragenter", e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth++;
  if (!overlay) showOverlay(e);
});
window.addEventListener("dragover", e => {
  if (hasFiles(e)) e.preventDefault();
});
window.addEventListener("dragleave", () => {
  depth = Math.max(0, depth - 1);
  if (!depth) hideOverlay(false);
});
window.addEventListener("drop", e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  hideOverlay(true);
  const files = [...(e.dataTransfer?.files || [])];
  setTimeout(() => addFiles(files, "drop"), reduced() ? 0 : 160);
});

window.addEventListener("paste", e => {
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  // pasted screenshots all arrive as "image.png", so give them a time stamp
  const named = files.map(f =>
    f.name === "image.png"
      ? new File(
          [f],
          `paste-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`,
          { type: f.type }
        )
      : f
  );
  closePreview();
  addFiles(named, "paste");
});

for (const input of [pickInput, addInput])
  input.addEventListener("change", () => {
    addFiles([...(input.files || [])]);
    input.value = "";
  });

// ---------- toast ----------

let toastEl: HTMLElement | null = null;
let toastT = 0;

function toast(
  msg: string,
  bad = false,
  action?: { label: string; icon?: "trash"; run: () => void }
) {
  clearTimeout(toastT);
  toastEl?.remove();
  const el = h(
    "div",
    {
      class: `toast${bad ? " bad" : ""}${action ? " act" : ""}`,
      role: "status",
    },
    icon(bad ? "x" : action ? action.icon || "save" : "check", 16, 2.4),
    h("span", {}, msg)
  );
  if (action)
    el.append(
      h(
        "button",
        {
          class: "toast-btn press",
          onclick: () => {
            el.remove();
            action.run();
          },
        },
        action.label
      )
    );
  if (!reduced()) el.style.animation = `rise .4s ${DECEL}`;
  layer().append(el);
  toastEl = el;
  toastT = window.setTimeout(
    () => {
      if (toastEl === el) toastEl = null;
      void leave(el, "sink", 200);
    },
    action ? 7000 : 2800
  );
}

// ---------- text ----------

function syncText() {
  document.title = "Press";
  tagline.textContent = t("tagline");
  setTitle(t("title"));
  syncMotion();
  emptyText.textContent = t("dropOr");
  pickLabel.textContent = t("choose");
  localText.textContent = t("local");
  addLabel.setAttribute("aria-label", t("addFiles"));

  setAllText.textContent = t("setAll");
  zipAllText.textContent = t("zipAll");
  zipAll.setAttribute("aria-label", t("zipAll"));
  zipAll.dataset.tip = t("zipAllTip", { n: items.length });
  syncMode();
  sendBtn.setAttribute("aria-label", t("convert"));
  syncLang();
  syncTheme();
  items.forEach(syncPill);
  hintNow = "";
  syncHint();
  jobs.forEach(syncRow);
  syncHead();
}

onLang(() => {
  log("pref.lang", { lang });
  menu?.close();
  closeDest();
  syncText();
  for (const el of [title, empty, toolbar, tray.querySelector(".tray-head")])
    pulse(el);
});

onMode(() => {
  menu?.close();
  syncMode();
  fanCats().forEach((c, i) => fanGlyphs[i].set(c));
  for (const it of items) {
    if (it.picked) continue;
    it.target = startTarget(it.src);
    syncPill(it);
  }
  syncComposer();
});

export function mount(root: HTMLElement) {
  root.append(header, h("main", { class: "main" }, title, comp, tray));
  onPreviewToast(toast);
  mountDock(file => addFiles([file], "history"));
  syncText();
  syncComposer();
  fanIn();
}
