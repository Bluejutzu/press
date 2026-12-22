import type { Cat } from "./formats";
import { lang, onLang, t } from "./i18n";
import { errInfo, log } from "./log";
import { LoadError, openPreview, peekable, type PvItem } from "./preview";
import type { Placed } from "./save";
import { DECEL, fmtSize, glyph, h, icon, leave, reduced, zoomOf } from "./ui";

// ---- past conversions: what was saved and where, kept in this browser only

export type Entry = {
  id?: number;
  at: number;
  name: string;
  fmt: string;
  cat: Cat;
  size: number;
  from: string;
  where: Placed["where"];
  dir?: string;
  handle?: FileSystemFileHandle;
  thumb?: Blob;
  // our own copy of a plain download, since the browser never says where those went
  copy?: Blob;
  // why a download has no copy
  noCopy?: "big" | "room";
};

const MAX = 200;
// decimal megabytes, same as the sizes shown everywhere else
export const COPY_MAX = 25_000_000;
const COPY_TOTAL = 300_000_000;

let dbp: Promise<IDBDatabase> | null = null;

function db() {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open("press", 1);
    r.onupgradeneeded = () =>
      r.result.createObjectStore("history", {
        keyPath: "id",
        autoIncrement: true,
      });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

async function req<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>
) {
  const store = (await db())
    .transaction("history", mode)
    .objectStore("history");
  return new Promise<T>((res, rej) => {
    const r = fn(store);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

const all = () =>
  req<Entry[]>("readonly", s => s.getAll()).then(l =>
    l.sort((a, b) => b.at - a.at)
  );

// ---- opting in

const KEY = "press.remember";

export function remembering() {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function setRemembering(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {}
}

export async function record(entries: Entry[]) {
  if (!remembering() || !entries.length) return;
  try {
    for (const e of entries) {
      if (e.copy && e.copy.size > COPY_MAX) {
        e.copy = undefined;
        e.noCopy = "big";
      }
      await req("readwrite", s => s.add(e));
    }
    const list = await all();
    for (const old of list.slice(MAX))
      await req("readwrite", s => s.delete(old.id!));
    // over the total, the oldest copies go first; the entries themselves stay
    let used = 0;
    let dropped = 0;
    for (const e of list.slice(0, MAX)) {
      if (!e.copy) continue;
      if (used + e.copy.size <= COPY_TOTAL) {
        used += e.copy.size;
        continue;
      }
      e.copy = undefined;
      e.noCopy = "room";
      dropped++;
      await req("readwrite", s => s.put(e));
    }
    log("history.add", {
      count: entries.length,
      where: [...new Set(entries.map(e => e.where))],
      handles: entries.filter(e => e.handle).length,
      copies: entries.filter(e => e.copy).length,
      copyBytes: used,
      dropped,
    });
    await refresh(true);
  } catch (e) {
    log("history.add.fail", errInfo(e), "warn");
  }
}

// ---- the toggle in the composer's toolbar

export function rememberToggle() {
  const name = h("span", { class: "remember-name" });
  const brain = h(
    "span",
    { class: "remember-brain", "aria-hidden": "true" },
    icon("brain", 19, 1.7)
  );
  const btn = h(
    "button",
    { class: "remember press", role: "switch" },
    brain,
    name
  );
  const sync = () => {
    const on = remembering();
    btn.setAttribute("aria-checked", String(on));
    name.textContent = t("remember");
    btn.dataset.tip = t("rememberHint");
  };
  btn.addEventListener("click", () => {
    setRemembering(!remembering());
    log("pref.remember", { on: remembering() });
    sync();
    void refresh(remembering());
  });
  onLang(sync);
  sync();
  return btn;
}

// ---- the dock: a notch at the bottom edge that opens on hover

// how long before it opens, and how far and how long the pointer may wander before it closes
const OPEN_DELAY = 80;
const MARGIN_X = 90;
const MARGIN_TOP = 110;
const STRAY_MS = 700;
const FAR = 320;
const WIDTH = 600;

const title = h("span", { class: "dock-title" });
const count = h("span", { class: "mono muted" });
const clear = h("button", { class: "ghost sm hv press" });
const usageFill = h("i");
const usageText = h("span", { class: "mono" });
const usage = h(
  "span",
  { class: "dock-usage", hidden: true },
  h("span", { class: "usage-bar", "aria-hidden": "true" }, usageFill),
  usageText
);
const list = h("div", { class: "dock-list" });
const body = h(
  "div",
  { class: "dock-body" },
  h(
    "div",
    { class: "dock-head" },
    icon("clock", 16, 2),
    title,
    count,
    h("span", { class: "grow" }),
    usage,
    clear
  ),
  list
);
const peekCount = h("span", { class: "mono" });
const peek = h(
  "div",
  { class: "dock-peek", "aria-hidden": "true" },
  h("i"),
  peekCount,
  h("i")
);
const shape = h(
  "div",
  { class: "dock-shape" },
  h("i", { class: "fillet l" }),
  h("i", { class: "fillet r" }),
  h("div", { class: "dock-clip" }, peek, body)
);
const hot = h("div", { class: "dock-hot" });
const dock = h("aside", { class: "dock", hidden: true }, hot, shape);

let entries: Entry[] = [];
const urls: string[] = [];
let isOpen = false;
let busy = false;
let openT = 0;
let closeT = 0;
let sureT = 0;

let onAgain: (f: File) => void = () => {};

function when(at: number) {
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
  const s = (at - Date.now()) / 1000;
  if (s > -60) return rtf.format(0, "second");
  if (s > -3600) return rtf.format(Math.round(s / 60), "minute");
  if (s > -86400) return rtf.format(Math.round(s / 3600), "hour");
  return rtf.format(Math.round(s / 86400), "day");
}

const place = (e: Entry) =>
  e.where === "downloads"
    ? t("inDownloads")
    : e.where === "folder"
      ? t("inFolder", { dir: e.dir || "" })
      : t("inPicked");

// asks for read access when needed; a click counts as the go-ahead the browser wants
async function getFile(e: Entry) {
  if (!e.handle && e.copy)
    return new File([e.copy], e.name, { type: e.copy.type });
  const hd = e.handle!;
  const opts = { mode: "read" } as const;
  const p = hd as FileSystemFileHandle & {
    queryPermission?: (o: typeof opts) => Promise<PermissionState>;
    requestPermission?: (o: typeof opts) => Promise<PermissionState>;
  };
  if (p.queryPermission && (await p.queryPermission(opts)) !== "granted") {
    busy = true;
    try {
      if ((await p.requestPermission?.(opts)) !== "granted")
        throw new DOMException("", "NotAllowedError");
    } finally {
      busy = false;
    }
  }
  return hd.getFile();
}

function problem(err: unknown) {
  const n = (err as DOMException)?.name;
  if (n === "NotFoundError" || n === "NotReadableError")
    return t("histMissing");
  if (n === "NotAllowedError" || n === "SecurityError")
    return t("histNoAccess");
  return t("histFailed");
}

// everything in the list that can still be opened, for stepping through in the preview
function reachable(now: Entry, file: File): PvItem[] {
  return entries
    .filter(e => e.handle || e.copy)
    .map(e => ({
      key: String(e.id),
      after: {
        name: e.name,
        src: { cat: e.cat, fmt: e.fmt },
        size: e.size,
        from: e.from,
        load: () =>
          e === now
            ? Promise.resolve(file)
            : getFile(e).catch(err => {
                throw new LoadError(problem(err));
              }),
      },
    }));
}

function row(e: Entry, i: number) {
  const thumb = h("div", { class: `th sm c-${e.cat}` });
  if (e.thumb) {
    const url = URL.createObjectURL(e.thumb);
    urls.push(url);
    thumb.classList.add("pic");
    thumb.append(h("img", { src: url, alt: "" }));
  } else
    thumb.append(
      glyph(e.cat, { size: 40, viewBox: "-4 -4 32 32", width: 1.6 }).el
    );
  thumb.append(h("span", { class: "badge mono" }, e.fmt));

  const meta = h("span", { class: "row-meta" });
  const status = h("span", { class: "dock-status", hidden: true });
  const setMeta = () =>
    (meta.textContent = `${place(e)} · ${fmtSize(e.size)} · ${when(e.at)}`);
  setMeta();

  const fail = (err: unknown) => {
    log(
      "history.missing",
      { fmt: e.fmt, where: e.where, ...errInfo(err, [e.name, e.from]) },
      "warn"
    );
    status.textContent = problem(err);
    status.hidden = false;
    el.classList.add("bad");
    if (!reduced())
      status.animate(
        [
          { opacity: 0, transform: "translateY(4px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 260, easing: DECEL }
      );
  };

  const act = (what: string, fn: (f: File) => void) => async () => {
    try {
      fn(await getFile(e));
      log("history." + what, { fmt: e.fmt, where: e.where });
      status.hidden = true;
      el.classList.remove("bad");
    } catch (err) {
      fail(err);
    }
  };

  const btns: HTMLElement[] = [];
  let peek: { eye: HTMLElement; open(): void } | null = null;
  if (e.handle || e.copy) {
    const eye = h(
      "button",
      {
        class: "icon-btn md hv press",
        "aria-label": t("peek", { name: e.name }),
        "data-tip": t("peekTip"),
      },
      icon("eye", 17, 1.8)
    );
    btns.push(eye);
    // only opens once the file is really there, so a missing one says so in the list
    peek = {
      eye,
      open: act("open", f => {
        const from = thumb.getBoundingClientRect();
        setOpen(false);
        openPreview(() => reachable(e, f), String(e.id), from);
      }),
    };
    btns.push(
      h(
        "button",
        {
          class: "icon-btn md hv press",
          "aria-label": t("histAgain", { name: e.name }),

          onclick: act("again", f => {
            setOpen(false);
            onAgain(f);
          }),
        },
        icon("retry", 16, 2)
      )
    );
  } else {
    status.textContent = t(
      e.noCopy === "big"
        ? "histTooBig"
        : e.noCopy === "room"
          ? "histNoRoom"
          : "histGone"
    );
    status.hidden = false;
    status.classList.add("soft");
  }
  btns.push(
    h(
      "button",
      {
        class: "icon-btn md hv press",
        "aria-label": t("histForget", { name: e.name }),

        onclick: async () => {
          await req("readwrite", s => s.delete(e.id!));
          log("history.forget", { fmt: e.fmt });
          entries = entries.filter(x => x !== e);
          syncCount();
          await leave(el, "rowout", 200);
          if (!entries.length) render();
          fit();
        },
      },
      icon("x", 15)
    )
  );

  const el = h(
    "div",
    { class: "dock-row", style: `--i:${Math.min(i, 8)}` },
    thumb,
    h(
      "div",
      { class: "row-text" },
      h(
        "span",
        { class: "row-name", "data-tip": `${e.name} ← ${e.from}` },
        e.name
      ),
      h("span", { class: "dock-sub" }, meta, status)
    ),
    h("div", { class: "dock-actions" }, ...btns)
  );

  if (peek) peekable(el, thumb, peek.eye, peek.open);

  // quietly check files Press can already see, so missing ones say so up front
  if (e.handle)
    void (async () => {
      const p = e.handle as FileSystemFileHandle & {
        queryPermission?: (o: { mode: "read" }) => Promise<PermissionState>;
      };
      if (
        (await p.queryPermission?.({ mode: "read" }).catch(() => "denied")) !==
        "granted"
      )
        return;
      await e.handle!.getFile().catch(fail);
    })();
  return el;
}

function syncCount() {
  count.textContent = entries.length ? String(entries.length) : "";
  peekCount.textContent = entries.length ? String(entries.length) : "";
  const used = entries.reduce(
    (n, e) => n + (e.copy?.size || 0) + (e.thumb?.size || 0),
    0
  );
  usage.hidden = !used;
  usageText.textContent = t("storageUsed", {
    used: fmtSize(used),
    max: `${COPY_TOTAL / 1e6} MB`,
  });
  usage.dataset.tip = t("storageTip", { max: `${COPY_MAX / 1e6} MB` });
  usageFill.style.transform = `scaleX(${Math.min(1, used / COPY_TOTAL).toFixed(3)})`;
}

function render() {
  for (const u of urls.splice(0)) URL.revokeObjectURL(u);
  title.textContent = t("history");
  clear.textContent = t("clearAll");
  clear.hidden = !entries.length;
  syncCount();
  list.replaceChildren(
    ...(entries.length
      ? entries.map(row)
      : [
          h(
            "div",
            { class: "dock-empty" },
            icon("clock", 22, 1.6),
            h("span", {}, t("historyEmpty"))
          ),
        ])
  );
}

// open height follows the content, up to most of the window
function fit() {
  const z = zoomOf(dock.parentElement as HTMLElement) || 1;
  const max = (window.innerHeight * 0.62) / z;
  dock.style.setProperty(
    "--dock-w",
    `${Math.min(WIDTH, window.innerWidth / z - 24)}px`
  );
  // measure at the new width and without the old height cap
  body.style.maxHeight = "none";
  const need = body.scrollHeight + 2;
  body.style.maxHeight = "";
  dock.style.setProperty("--dock-h", `${Math.min(max, need)}px`);
}

async function refresh(show: boolean) {
  const was = !dock.hidden;
  dock.hidden = !show;
  if (!show) return setOpen(false);
  entries = await all().catch(() => []);
  render();
  if (!was && !reduced())
    shape.animate(
      [
        { transform: "translate(-50%, 100%)" },
        { transform: "translate(-50%, 0)" },
      ],
      { duration: 500, easing: DECEL }
    );
  if (isOpen) fit();
}

function setOpen(on: boolean) {
  clearTimeout(openT);
  clearTimeout(closeT);
  closeT = 0;
  if (on === isOpen) return;
  isOpen = on;
  log(on ? "dock.open" : "dock.close", on ? { entries: entries.length } : {});
  if (on) {
    render();
    fit();
  }
  dock.classList.toggle("open", on);
}

clear.addEventListener("click", async () => {
  if (!clear.classList.contains("sure")) {
    clear.classList.add("sure");
    clear.textContent = t("clearSure");
    clearTimeout(sureT);
    sureT = window.setTimeout(() => {
      clear.classList.remove("sure");
      clear.textContent = t("clearAll");
    }, 3000);
    return;
  }
  clearTimeout(sureT);
  clear.classList.remove("sure");
  await req("readwrite", s => s.clear());
  log("history.clear", { count: entries.length });
  entries = [];
  render();
  fit();
});

// hovering only means something with a mouse; touch opens it with a tap
for (const el of [hot, shape]) {
  el.addEventListener("pointerenter", e => {
    if (isOpen || e.buttons || e.pointerType !== "mouse") return;
    clearTimeout(openT);
    openT = window.setTimeout(() => setOpen(true), OPEN_DELAY);
  });
  el.addEventListener("pointerleave", e => {
    if (
      !isOpen &&
      !hot.contains(e.relatedTarget as Node) &&
      !shape.contains(e.relatedTarget as Node)
    )
      clearTimeout(openT);
  });
  el.addEventListener("pointerdown", () => setOpen(true));
}

document.addEventListener("pointermove", e => {
  if (dock.hidden || e.pointerType !== "mouse") return;
  const r = shape.getBoundingClientRect();
  const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
  const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
  if (!isOpen) {
    // swells a little as the pointer gets close, so it's clear something is there
    const d = Math.hypot(dx, dy);
    dock.style.setProperty("--near", d < 140 ? (1 - d / 140).toFixed(2) : "0");
    return;
  }
  if (busy || (dx <= MARGIN_X && dy <= MARGIN_TOP)) {
    clearTimeout(closeT);
    closeT = 0;
    return;
  }
  // a slip outside gets a moment to come back, heading somewhere else closes sooner
  if (!closeT)
    closeT = window.setTimeout(
      () => setOpen(false),
      Math.hypot(dx, dy) > FAR ? 220 : STRAY_MS
    );
});
document.documentElement.addEventListener("pointerleave", e => {
  if (e.pointerType !== "mouse") return;
  clearTimeout(openT);
  dock.style.setProperty("--near", "0");
  if (isOpen && !busy && !closeT)
    closeT = window.setTimeout(() => setOpen(false), STRAY_MS);
});
// touch screens have no hover: a tap outside closes it
document.addEventListener("pointerdown", e => {
  if (isOpen && !busy && !dock.contains(e.target as Node)) setOpen(false);
});
dock.addEventListener("focusin", () => setOpen(true));
dock.addEventListener("focusout", e => {
  if (!dock.contains(e.relatedTarget as Node) && !busy) setOpen(false);
});
dock.addEventListener("keydown", e => {
  if (e.key === "Escape") setOpen(false);
});
window.addEventListener("resize", () => isOpen && fit());
onLang(() => !dock.hidden && render());

export function mountDock(again: (f: File) => void) {
  onAgain = again;
  document.body.append(dock);
  void refresh(remembering());
}
