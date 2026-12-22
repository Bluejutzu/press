import { codeBlock, colorize, langOf } from "./code";
import type { Block, Run } from "./convert/core";
import { srcOf, type Cat, type Src } from "./formats";
import { lang, t } from "./i18n";
import { DECEL, fmtSize, glyph, h, icon, reduced, zoomOf } from "./ui";

// ---- everything the preview can draw. Each view takes a file and hands back
// an element, a few facts about the file, and what to clean up afterwards

export type ViewId =
  | "image"
  | "pdf"
  | "media"
  | "code"
  | "text"
  | "read"
  | "table"
  | "list"
  | "none";

export type Entry = { name: string; size: number; load(): Promise<Blob> };

export type Input = { name: string; src: Src; blob: Blob };

// where an image was looked at, relative to its size, so it survives swapping the file
export type Cam = { rel: number; x: number; y: number; ratio: number };

export type View = {
  el: HTMLElement;
  facts: string[];
  // a caveat about what's shown
  note?: string;
  copy?: { label: string; run(): Promise<void> };
  wraps?: boolean;
  // the browser can show the file by itself, so a tab of its own works too.
  // never for svg and html: opened like that, a page could run its scripts
  tab?: boolean;
  cam?: () => Cam;
  // runs once the element is on the page
  start?(): void;
  dispose?(): void;
};

const BIG: ViewId[] = ["image", "pdf", "media"];
export const isBig = (v: ViewId) => BIG.includes(v);

const num = (n: number) => n.toLocaleString(lang);

// ---- picking

async function looksLikeText(blob: Blob) {
  const b = new Uint8Array(await blob.slice(0, 8192).arrayBuffer());
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff))
    return true;
  let odd = 0;
  for (const c of b) {
    if (c === 0) return false;
    if (c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 12 && c !== 27)
      odd++;
  }
  return odd <= b.length * 0.02;
}

export async function viewsFor(i: Input): Promise<ViewId[]> {
  const { cat, fmt } = i.src;
  if (fmt === "SVG") return ["image", "code"];
  if (cat === "image") return ["image"];
  if (cat === "audio" || cat === "video") return ["media"];
  if (fmt === "PDF") return ["pdf"];
  if (fmt === "MD") return ["read", "code"];
  if (fmt === "HTML") return ["code", "read"];
  if (fmt === "TXT") return ["text"];
  if (cat === "doc") return ["read"];
  if (fmt === "CSV" || fmt === "TSV") return ["table", "text"];
  if (cat === "sheet") return ["table"];
  if (cat === "data") return ["code"];
  if (fmt === "ZIP" || fmt === "TAR" || fmt === "TGZ" || fmt === "GZ")
    return ["list"];
  if (cat === "other" && (await looksLikeText(i.blob)))
    return [langOf(i.name) ? "code" : "text"];
  return ["none"];
}

export function build(
  id: ViewId,
  i: Input,
  hooks: { cam?: Cam; openEntry(all: Entry[], at: number): void }
): Promise<View> | View {
  switch (id) {
    case "image":
      return imageView(i, hooks.cam);
    case "pdf":
      return pdfView(i);
    case "media":
      return mediaView(i);
    case "code":
    case "text":
      return textView(i, id === "code");
    case "read":
      return readView(i);
    case "table":
      return tableView(i);
    case "list":
      return listView(i, hooks.openEntry);
    case "none":
      return noneView(i.src, t("noPreview", { fmt: i.src.fmt }));
  }
}

export function noneView(src: Src, text: string): View {
  const g = glyph(src.cat, {
    size: 72,
    viewBox: "-1 -1 26 26",
    width: 1.2,
    fill: 0.12,
  });
  g.el.classList.add(`c-${src.cat}`);
  return {
    el: h("div", { class: "pv-none" }, g.el, h("p", {}, text)),
    facts: [],
  };
}

// ---- images

const NATIVE = new Set(["PNG", "JPG", "WEBP", "AVIF", "GIF", "ICO", "BMP"]);

async function loadImage(url: string) {
  const img = h("img", { alt: "", draggable: "false" });
  img.src = url;
  await img.decode();
  return img;
}

async function toPng(source: CanvasImageSource, w: number, ht: number) {
  const { canvasBlob } = await import("./convert/core");
  const c = h("canvas");
  c.width = w;
  c.height = ht;
  c.getContext("2d")!.drawImage(source, 0, 0, w, ht);
  return canvasBlob(c, "image/png");
}

async function imageView(i: Input, start?: Cam): Promise<View> {
  let pic: HTMLImageElement | HTMLCanvasElement;
  let w = 0;
  let ht = 0;
  let url = "";
  const svg = i.src.fmt === "SVG";
  if (NATIVE.has(i.src.fmt) || svg) {
    // svg only draws when the browser is told that's what it is
    const typed =
      i.src.fmt === "SVG"
        ? new Blob([i.blob], { type: "image/svg+xml" })
        : i.blob;
    url = URL.createObjectURL(typed);
    try {
      pic = await loadImage(url);
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
    w = pic.naturalWidth || 512;
    ht = pic.naturalHeight || 512;
  } else {
    pic = await (await import("./convert/image")).decode(i.blob, i.src.fmt);
    w = pic.width;
    ht = pic.height;
  }
  pic.classList.add("pv-pic");
  pic.style.width = `${w}px`;
  pic.style.height = `${ht}px`;

  const pct = h("button", {
    class: "pv-pct mono press",
    "data-tip": t("zoomFit"),
    onclick: () => go(fit(), 0, 0, true),
  });
  const zoomBtn = (name: "minus" | "plus", label: string, by: number) =>
    h(
      "button",
      {
        class: "icon-btn md hv press",
        "aria-label": label,
        onclick: () => go(k * by, x * by, y * by, true),
      },
      icon(name, 16, 2)
    );
  const el = h(
    "div",
    { class: "pv-image" },
    pic,
    h(
      "div",
      { class: "pv-zoom" },
      zoomBtn("minus", t("zoomOut"), 1 / 1.5),
      pct,
      zoomBtn("plus", t("zoomIn"), 1.5)
    )
  );

  let k = 1;
  let x = 0;
  let y = 0;
  let fitted = true;

  const fit = () => {
    // vectors fill the window, tiny icons may grow a little, everything else at most its real size
    const max = svg ? Infinity : Math.max(w, ht) <= 64 ? 4 : 1;
    return Math.min(
      max,
      Math.max(40, el.clientWidth - 32) / w,
      Math.max(40, el.clientHeight - 32) / ht
    );
  };
  const go = (nk: number, nx: number, ny: number, smooth = false) => {
    const f = fit();
    k = Math.min(Math.max(nk, f), Math.max(8, f * 8));
    fitted = k <= f * 1.001;
    // the picture can't be dragged out of sight
    const mx = Math.max(0, (w * k - el.clientWidth) / 2 + 16);
    const my = Math.max(0, (ht * k - el.clientHeight) / 2 + 16);
    x = fitted ? 0 : Math.max(-mx, Math.min(mx, nx));
    y = fitted ? 0 : Math.max(-my, Math.min(my, ny));
    pic.classList.toggle("smooth", smooth);
    pic.classList.toggle("crisp", k >= 3);
    pic.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${k})`;
    // the checks behind it stay the same size at any zoom
    pic.style.setProperty("--check", `${20 / k}px`);
    el.classList.toggle("zoomed", !fitted);
    pct.textContent = `${Math.round(k * 100)}%`;
  };
  // keeps the spot under the pointer where it is
  const zoomAt = (nk: number, px: number, py: number, smooth = false) => {
    const f = fit();
    const to = Math.min(Math.max(nk, f), Math.max(8, f * 8));
    go(to, px - (px - x) * (to / k), py - (py - y) * (to / k), smooth);
  };
  const spot = (e: { clientX: number; clientY: number }) => {
    const r = el.getBoundingClientRect();
    const z = zoomOf(el);
    return [
      (e.clientX - r.left - r.width / 2) / z,
      (e.clientY - r.top - r.height / 2) / z,
    ] as const;
  };

  el.addEventListener(
    "wheel",
    e => {
      e.preventDefault();
      const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(k * Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0016)), ...spot(e));
    },
    { passive: false }
  );
  const flick = (e: { clientX: number; clientY: number }) => {
    if (fitted) zoomAt(Math.max(1, fit() * 2.5), ...spot(e), true);
    else go(fit(), 0, 0, true);
  };
  // not every phone reports a double tap as a double click, so taps are counted here
  let tap = { t: -1000, x: 0, y: 0 };
  let tapped = -1000;
  el.addEventListener("dblclick", e => {
    if ((e.target as Element).closest(".pv-zoom")) return;
    if (performance.now() - tapped > 700) flick(e);
  });

  // one finger or the mouse drags, two fingers pinch
  const down = new Map<number, readonly [number, number]>();
  let speed = [0, 0];
  let moved = 0;
  let lastT = 0;
  el.addEventListener("pointerdown", e => {
    if ((e.target as Element).closest(".pv-zoom") || e.button) return;
    el.setPointerCapture(e.pointerId);
    down.set(e.pointerId, spot(e));
    if (down.size === 1) moved = 0;
    else moved = 99;
    speed = [0, 0];
    lastT = performance.now();
    el.classList.add("held");
  });
  el.addEventListener("pointermove", e => {
    const was = down.get(e.pointerId);
    if (!was) return;
    const now = spot(e);
    const other = [...down].find(([id]) => id !== e.pointerId)?.[1];
    down.set(e.pointerId, now);
    if (!other) {
      const mx = now[0] - was[0];
      const my = now[1] - was[1];
      const dt = Math.max(1, performance.now() - lastT);
      lastT += dt;
      moved += Math.hypot(mx, my);
      speed = [
        speed[0] * 0.6 + (mx / dt) * 0.4,
        speed[1] * 0.6 + (my / dt) * 0.4,
      ];
      return go(k, x + mx, y + my);
    }
    const gap = (p: readonly [number, number]) =>
      Math.hypot(p[0] - other[0], p[1] - other[1]) || 1;
    const mid = [(now[0] + other[0]) / 2, (now[1] + other[1]) / 2] as const;
    x += (now[0] - was[0]) / 2;
    y += (now[1] - was[1]) / 2;
    zoomAt((k * gap(now)) / gap(was), ...mid);
  });
  const lift = (e: PointerEvent) => {
    if (!down.delete(e.pointerId) || down.size) return;
    el.classList.remove("held");
    if (e.pointerType !== "touch" || e.type === "pointercancel") return;
    const t = performance.now();
    if (moved < 10) {
      if (
        t - tap.t < 320 &&
        Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 40
      ) {
        tapped = t;
        tap.t = -1000;
        flick(e);
      } else tap = { t, x: e.clientX, y: e.clientY };
    } else if (!fitted && t - lastT < 60)
      // keeps gliding a little after a flick
      go(k, x + speed[0] * 170, y + speed[1] * 170, !reduced());
  };
  el.addEventListener("pointerup", lift);
  el.addEventListener("pointercancel", lift);
  el.addEventListener("keydown", e => {
    if (e.key === "+" || e.key === "=") go(k * 1.5, x * 1.5, y * 1.5, true);
    else if (e.key === "-") go(k / 1.5, x / 1.5, y / 1.5, true);
    else if (e.key === "0") go(fit(), 0, 0, true);
  });

  const watch = new ResizeObserver(() => (fitted ? go(0, 0, 0) : go(k, x, y)));
  const same = start && Math.abs(start.ratio / (w / ht) - 1) < 0.02;
  return {
    el,
    // a vector has no real size
    facts: svg ? [] : [`${num(w)} × ${num(ht)}`],
    tab: NATIVE.has(i.src.fmt),
    copy: {
      label: t("copyImage"),
      // browsers only take png on the clipboard, and want the promise right away
      run: () =>
        navigator.clipboard.write([
          new ClipboardItem({ "image/png": toPng(pic, w, ht) }),
        ]),
    },
    cam: () => ({
      rel: k / fit(),
      x: x / (w * k),
      y: y / (ht * k),
      ratio: w / ht,
    }),
    start() {
      if (same && start.rel > 1.001) {
        const nk = fit() * start.rel;
        go(nk, start.x * w * nk, start.y * ht * nk);
      } else go(0, 0, 0);
      watch.observe(el);
    },
    dispose() {
      watch.disconnect();
      if (url) URL.revokeObjectURL(url);
    },
  };
}

// ---- pdf

async function pdfView(i: Input): Promise<View> {
  const { openPdf, renderPage } = await import("./convert/pdf");
  const doc = await openPdf(new Uint8Array(await i.blob.arrayBuffer()));
  const first = (await doc.getPage(1)).getViewport({ scale: 1 });
  const el = h("div", { class: "pv-pages" });
  const near = new Set<number>();
  let gone = false;
  let chain: Promise<unknown> = Promise.resolve();

  const draw = async (n: number, page: HTMLElement) => {
    if (gone || !near.has(n) || page.firstChild) return;
    const width = Math.min(
      2400,
      page.clientWidth * zoomOf(page) * devicePixelRatio
    );
    const c = await renderPage(doc, n, { width });
    if (gone || !near.has(n)) return;
    page.style.aspectRatio = `${c.width} / ${c.height}`;
    page.replaceChildren(c);
    if (!reduced())
      c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
  };
  // only pages close to the window are drawn, so long files stay light
  const eye = new IntersectionObserver(
    list => {
      for (const e of list) {
        const page = e.target as HTMLElement;
        const n = +page.dataset.page!;
        if (e.isIntersecting) {
          near.add(n);
          chain = chain.then(() => draw(n, page)).catch(() => {});
        } else {
          near.delete(n);
          page.replaceChildren();
        }
      }
    },
    { root: el, rootMargin: "100% 0px" }
  );
  for (let n = 1; n <= doc.numPages; n++) {
    const page = h("div", {
      class: "pv-page",
      role: "img",
      "aria-label": t("pageN", { n, m: doc.numPages }),
      "data-page": n,
    });
    page.style.aspectRatio = `${first.width} / ${first.height}`;
    el.append(page);
  }
  return {
    el,
    facts: [
      t(doc.numPages === 1 ? "page1" : "pages", { n: num(doc.numPages) }),
    ],
    tab: true,
    start: () => el.childNodes.forEach(p => eye.observe(p as Element)),
    dispose() {
      gone = true;
      eye.disconnect();
      void doc.loadingTask.destroy();
    },
  };
}

// ---- audio and video

function clock(s: number) {
  const p = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return s >= 3600
    ? `${Math.floor(s / 3600)}:${p((s % 3600) / 60)}:${p(s % 60)}`
    : `${Math.floor(s / 60)}:${p(s % 60)}`;
}

async function mediaView(i: Input): Promise<View> {
  const video = i.src.cat === "video";
  const url = URL.createObjectURL(i.blob);
  const m = h(video ? "video" : "audio", {
    controls: true,
    preload: "metadata",
    playsinline: true,
  }) as HTMLMediaElement;
  const ok = await new Promise<boolean>(res => {
    const timer = setTimeout(() => res(false), 8000);
    const end = (v: boolean) => {
      clearTimeout(timer);
      res(v);
    };
    m.onloadedmetadata = () => end(true);
    m.onerror = () => end(false);
    m.src = url;
  });
  const dispose = () => {
    m.pause();
    m.removeAttribute("src");
    m.load();
    URL.revokeObjectURL(url);
  };
  if (!ok) {
    dispose();
    return noneView(i.src, t("noPlay", { fmt: i.src.fmt }));
  }
  const facts: string[] = [];
  if (Number.isFinite(m.duration)) facts.push(clock(m.duration));
  if (m instanceof HTMLVideoElement && m.videoWidth)
    facts.unshift(`${num(m.videoWidth)} × ${num(m.videoHeight)}`);
  if (video)
    return {
      el: h("div", { class: "pv-video" }, m),
      facts,
      tab: true,
      dispose,
    };
  const none = noneView(i.src, "");
  none.el.lastChild!.replaceWith(m);
  return { el: none.el, facts, tab: true, dispose };
}

// ---- text and code

const TEXT_MAX = 500_000;

// old office exports are often windows-1252 rather than utf-8
async function readText(blob: Blob, max = Infinity) {
  const cut = blob.size > max;
  const buf = await (cut ? blob.slice(0, max) : blob).arrayBuffer();
  const b = new Uint8Array(buf);
  const utf16 =
    b[0] === 0xff && b[1] === 0xfe
      ? "utf-16le"
      : b[0] === 0xfe && b[1] === 0xff
        ? "utf-16be"
        : "";
  let text: string;
  if (utf16) text = new TextDecoder(utf16).decode(buf);
  else
    try {
      // stream: a character sliced in half at the end isn't an error
      text = new TextDecoder("utf-8", { fatal: true }).decode(buf, {
        stream: cut,
      });
    } catch {
      text = new TextDecoder("windows-1252").decode(buf);
    }
  return { text: text.replace(/\r\n?/g, "\n"), cut };
}

const words = (s: string) =>
  s.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length || 0;

const wordFact = (n: number) => t(n === 1 ? "word1" : "words", { n: num(n) });

async function textView(i: Input, code: boolean): Promise<View> {
  const { text, cut } = await readText(i.blob, TEXT_MAX);
  const { pre, count } = codeBlock(text, code);
  const l = langOf(i.name) ?? langOf(`.${i.src.fmt}`);
  return {
    el: h("div", { class: `pv-text${code ? "" : " plain"}` }, pre),
    facts: cut
      ? []
      : [
          t(count === 1 ? "line1" : "lines", { n: num(count) }),
          ...(code ? [] : [wordFact(words(text))]),
        ],
    note: cut ? t("cutText", { size: fmtSize(TEXT_MAX) }) : undefined,
    wraps: true,
    copy: {
      label: t("copyText"),
      run: async () =>
        navigator.clipboard.writeText(
          cut ? (await readText(i.blob)).text : text
        ),
    },
    start() {
      // colours wait until the panel has finished sliding in
      if (code && l)
        setTimeout(
          () => void colorize(pre, text, l).catch(() => {}),
          reduced() ? 0 : 320
        );
    },
  };
}

// ---- documents, as simple flowing text

function runNodes(runs: Run[]) {
  return runs.map(r => {
    let n: Node = document.createTextNode(r.text);
    if (r.code) n = h("code", {}, n);
    if (r.b) n = h("strong", {}, n);
    if (r.i) n = h("em", {}, n);
    // the file decides the address, so only let normal ones through
    if (r.href && /^(https?:|mailto:)/i.test(r.href))
      n = h(
        "a",
        { href: r.href, target: "_blank", rel: "noopener noreferrer" },
        n
      );
    return n;
  });
}

async function readView(i: Input): Promise<View> {
  const [{ readDoc }, { listCounter, runsText }] = await Promise.all([
    import("./convert/doc"),
    import("./convert/core"),
  ]);
  const blocks = await readDoc({
    file: new File([i.blob], i.name),
    src: i.src,
    progress: () => {},
  });
  const urls: string[] = [];
  const codes: (() => void)[] = [];
  const count = listCounter();
  let n = 0;
  const draw = (b: Block): HTMLElement => {
    const nr = count(b);
    switch (b.t) {
      case "h":
        n += words(runsText(b.runs));
        return h(`h${Math.min(4, b.level)}` as "h1", {}, ...runNodes(b.runs));
      case "p":
        n += words(runsText(b.runs));
        return h("p", {}, ...runNodes(b.runs));
      case "li":
        n += words(runsText(b.runs));
        return h(
          "div",
          { class: "li", style: `--depth:${b.depth}` },
          h("span", { class: "li-mark" }, b.ordered ? `${nr}.` : "•"),
          h("span", {}, ...runNodes(b.runs))
        );
      case "quote":
        n += words(runsText(b.runs));
        return h("blockquote", {}, ...runNodes(b.runs));
      case "code": {
        const { pre } = codeBlock(b.text, false);
        const l = b.lang && langOf(`.${b.lang}`);
        if (l) codes.push(() => void colorize(pre, b.text, l).catch(() => {}));
        return pre;
      }
      case "img": {
        const url = URL.createObjectURL(
          new Blob([b.img.data as BlobPart], { type: b.img.mime })
        );
        urls.push(url);
        return h("img", { src: url, alt: "", width: b.img.w, height: b.img.h });
      }
      case "table":
        return h("div", { class: "pv-table" }, tableEl(b.rows, b.head));
      case "hr":
        return h("hr");
      case "page":
        return h("hr", { class: "pagebreak" });
    }
  };
  const article = h("article", { class: "pv-read" }, ...blocks.map(draw));
  if (!blocks.length)
    article.append(h("p", { class: "muted" }, t("emptyFile")));
  return {
    el: h("div", { class: "pv-text plain" }, article),
    facts: [wordFact(n)],
    note: i.src.fmt === "MD" ? undefined : t("readNote"),
    copy: {
      label: t("copyText"),
      run: () => navigator.clipboard.writeText(article.innerText),
    },
    start: () => codes.forEach(fn => fn()),
    dispose: () => urls.forEach(u => URL.revokeObjectURL(u)),
  };
}

// ---- spreadsheets

const ROW_MAX = 1000;
const COL_MAX = 80;
const NUMERIC = /^[-+]?[\d.,'\s]*\d[\d.,'\s]*\s*[%€$£]?$/;

function tableEl(rows: string[][], head: boolean) {
  // a heading lines up with the numbers below it
  const under = rows[1] ?? [];
  return h(
    "table",
    {},
    h(
      "tbody",
      {},
      ...rows.map((r, i) => {
        const top = head && !i;
        return h(
          "tr",
          {},
          ...r.map((c, n) =>
            h(
              top ? "th" : "td",
              { class: NUMERIC.test(top ? under[n] || "" : c) ? "num" : null },
              c
            )
          )
        );
      })
    )
  );
}

async function tableView(i: Input): Promise<View> {
  const { grid, readBook, xlsx } = await import("./convert/sheet");
  const X = await xlsx();
  const book = await readBook(
    { file: new File([i.blob], i.name), src: i.src },
    // csv can't say how long it is without being read, so small ones are read whole
    i.src.fmt === "CSV" || i.src.fmt === "TSV"
      ? i.blob.size < 5_000_000
        ? 0
        : ROW_MAX + 1
      : ROW_MAX + 1
  );
  const area = h("div", { class: "pv-table full" });
  const tabs = h("div", { class: "pv-sheets", role: "tablist" });
  const el = h("div", { class: "pv-book" }, area, tabs);
  const sheets = book.SheetNames.map(name => {
    const all = grid(X, book, name);
    // only there when the sheet is longer than what was read
    const full = book.Sheets[name]["!fullref"] as string | undefined;
    const total = full ? X.utils.decode_range(full).e.r + 1 : all.length;
    return {
      name,
      rows: all.slice(0, ROW_MAX).map(r => r.slice(0, COL_MAX)),
      cut: total > ROW_MAX || (all[0]?.length || 0) > COL_MAX,
      total,
      guess: !full && total > ROW_MAX && i.blob.size >= 5_000_000,
      cols: all[0]?.length || 0,
    };
  });
  const show = (at: number) => {
    const s = sheets[at];
    area.replaceChildren(
      s?.rows.length
        ? tableEl(s.rows, true)
        : h("p", { class: "muted" }, t("emptyFile"))
    );
    area.scrollTo(0, 0);
    [...tabs.children].forEach((b, n) =>
      b.setAttribute("aria-selected", String(n === at))
    );
    if (el.isConnected && !reduced())
      area.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 220,
        easing: DECEL,
      });
  };
  tabs.append(
    ...sheets.map((s, n) =>
      h(
        "button",
        { class: "hv press", role: "tab", onclick: () => show(n) },
        s.name
      )
    )
  );
  tabs.hidden = sheets.length < 2;
  show(0);
  const one = sheets[0];
  return {
    el,
    facts:
      sheets.length > 1
        ? [t("sheets", { n: sheets.length })]
        : one
          ? [
              // unknown when a huge csv was only read in part
              ...(one.guess
                ? []
                : [
                    t(one.total === 1 ? "row1" : "rows", { n: num(one.total) }),
                  ]),
              t(one.cols === 1 ? "col1" : "cols", { n: num(one.cols) }),
            ]
          : [],
    note: sheets.some(s => s.cut)
      ? sheets.some(s => s.cols > COL_MAX)
        ? t("cutCols", { r: num(ROW_MAX), c: COL_MAX })
        : t("cutRows", { n: num(ROW_MAX) })
      : undefined,
    copy: {
      // tab separated, which is what Excel expects when pasting
      label: t("copyTable"),
      run: () => {
        const at = [...tabs.children].findIndex(
          b => b.getAttribute("aria-selected") === "true"
        );
        return navigator.clipboard.writeText(
          sheets[at].rows
            .map(r => r.map(c => c.replace(/[\t\n]+/g, " ")).join("\t"))
            .join("\n")
        );
      },
    },
  };
}

// ---- archives: what's inside, and each file opens in the same preview

const LIST_MAX = 1000;

async function listView(
  i: Input,
  openEntry: (all: Entry[], at: number) => void
): Promise<View> {
  const { listArchive } = await import("./convert/archive");
  const all = await listArchive(new File([i.blob], i.name), i.src);
  all.sort((a, b) =>
    a.name.localeCompare(b.name, lang, { numeric: true, sensitivity: "base" })
  );
  const shown = all.slice(0, LIST_MAX);
  const row = (e: Entry, at: number) => {
    const cut = e.name.lastIndexOf("/") + 1;
    const cat: Cat = srcOf(e.name.slice(cut)).cat;
    return h(
      "button",
      { class: "pv-entry hv", onclick: () => openEntry(shown, at) },
      h(
        "span",
        { class: `c-${cat}` },
        glyph(cat, { size: 24, viewBox: "0 0 24 24", width: 1.6 }).el
      ),
      h(
        "span",
        { class: "pv-entry-name" },
        cut ? h("span", { class: "muted" }, e.name.slice(0, cut)) : null,
        e.name.slice(cut)
      ),
      h("span", { class: "mono muted" }, fmtSize(e.size))
    );
  };
  const el = h("div", { class: "pv-list" }, ...shown.map(row));
  if (!all.length) el.append(h("p", { class: "muted" }, t("emptyFile")));
  const total = all.reduce((n, e) => n + e.size, 0);
  return {
    el,
    facts: [
      t(all.length === 1 ? "inside1" : "inside", { n: num(all.length) }),
      t("unpacked", { size: fmtSize(total) }),
    ],
    note:
      all.length > LIST_MAX ? t("cutList", { n: num(LIST_MAX) }) : undefined,
  };
}
