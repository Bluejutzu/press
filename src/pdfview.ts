import type { PDFPageProxy } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";

import { lang, t } from "./i18n";
import { h, icon, phone, reduced, zoomOf } from "./ui";
import type { Input, View } from "./views";

type Page = {
  n: number;
  el: HTMLElement;
  thumb: HTMLElement;
  w: number;
  h: number;
  // what's drawn right now, so it's only drawn again when something changed
  key: string;
  thumbKey: string;
  canvas?: HTMLCanvasElement;
  spans?: HTMLElement[];
};

type Text = { items: TextItem[]; str: string; starts: number[] };
type Hit = { n: number; from: number; to: number };
type Fit = "auto" | "width" | "page";

// pdf sizes are in points, 72 to the inch, while the screen counts 96
const REAL = 96 / 72;
const MIN = 0.25 * REAL;
const MAX = 5 * REAL;
const PIXELS = 16_000_000;
const PAD = 16;

// stays how it was left for the next file
let sideOpen: boolean | null = null;

const highlights = "highlights" in CSS ? CSS.highlights : null;

export async function pdfView(i: Input): Promise<View> {
  const { openPdf, pdfjs, renderPage } = await import("./convert/pdf");
  const doc = await openPdf(new Uint8Array(await i.blob.arrayBuffer()));
  const { TextLayer } = await pdfjs();
  const count = doc.numPages;
  const outline = (await doc.getOutline().catch(() => null)) ?? [];

  let scale = REAL;
  let sharp = scale;
  let sharpT = 0;
  let fit: Fit | null = "auto";
  let rot = 0;
  let cur = 1;
  let gone = false;

  // ---- the parts

  const button = (
    name: Parameters<typeof icon>[0],
    label: string,
    run: () => void,
    cls = ""
  ) =>
    h(
      "button",
      {
        class: `icon-btn md hv press ${cls}`,
        "aria-label": label,
        onclick: run,
      },
      icon(name, 17, 1.9)
    );

  const pages: Page[] = [];
  const thumbs = h("div", { class: "pv-thumbs" });
  const scroller = h("div", { class: "pv-pages", tabindex: -1 });
  const tree = h("div", { class: "pv-outline", hidden: true });
  const tabs = h("div", { class: "pv-side-tabs", hidden: !outline.length });
  const side = h("aside", { class: "pv-side" }, tabs, thumbs, tree);

  const pageBox = h("input", {
    class: "pv-pagebox mono",
    inputmode: "numeric",
    "aria-label": t("goToPage"),
    value: "1",
  });
  const pct = h("button", {
    class: "pv-pct mono press",
    onclick: () => (fit === "auto" ? zoomTo(REAL) : setFit("auto")),
  });
  const sideBtn = button("sidebar", t("sidebar"), () => {
    sideOpen = !!side.hidden;
    toggleSide(sideOpen);
  });
  const fitBtn = button("fitPage", t("fitPage"), () =>
    setFit(fit === "page" ? "width" : "page")
  );
  const findBtn = button("search", t("find"), () =>
    find.hidden ? openFind() : closeFind()
  );
  const bar = h(
    "div",
    { class: "pv-docbar" },
    h("div", {}, sideBtn),
    h(
      "div",
      {},
      h(
        "label",
        { class: "pv-goto mono" },
        pageBox,
        h("span", {}, `/ ${count.toLocaleString(lang)}`)
      ),
      h("i"),
      button("minus", t("zoomOut"), () => zoomTo(scale / 1.25), "by"),
      pct,
      button("plus", t("zoomIn"), () => zoomTo(scale * 1.25), "by"),
      h("i"),
      fitBtn,
      button("rotate", t("rotate"), rotate)
    ),
    h("div", {}, findBtn, button("print", t("print"), print, "print"))
  );

  const findBox = h("input", {
    type: "text",
    placeholder: t("find"),
    "aria-label": t("find"),
    spellcheck: "false",
  });
  const findCount = h("span", { class: "mono muted", "aria-live": "polite" });
  const find = h(
    "div",
    { class: "pv-find", hidden: true },
    findBox,
    findCount,
    button("up", t("findPrev"), () => stepHit(-1)),
    button("down", t("findNext"), () => stepHit(1)),
    button("x", t("closePeek"), closeFind)
  );
  const el = h(
    "div",
    { class: "pv-doc" },
    bar,
    h("div", { class: "pv-docrow" }, side, scroller, find)
  );

  // ---- pages

  const turned = (p: PDFPageProxy) =>
    p.getViewport({ scale: 1, rotation: p.rotate + rot });

  // more than this many are taken to look like the first until they're drawn
  const sizes = await Promise.all(
    Array.from({ length: Math.min(count, 300) }, async (_, n) => {
      const v = turned(await doc.getPage(n + 1));
      return { w: v.width, h: v.height };
    })
  );

  const resize = (p: Page, w: number, ht: number) => {
    p.w = w;
    p.h = ht;
    for (const e of [p.el, p.thumb]) {
      e.style.setProperty("--w", String(w));
      e.style.setProperty("--h", String(ht));
    }
  };

  for (let n = 1; n <= count; n++) {
    const p: Page = {
      n,
      el: h("div", {
        class: "pv-page",
        "aria-label": t("pageN", { n, m: count }),
        "data-page": n,
      }),
      thumb: h(
        "button",
        {
          class: "pv-thumb",
          "aria-label": t("pageN", { n, m: count }),
          "data-page": n,
          onclick: () => {
            goTo(n);
            if (phone.matches) toggleSide(false);
          },
        },
        h("span", { class: "pv-thumb-pic" }),
        h("span", { class: "mono" }, String(n))
      ),
      w: 0,
      h: 0,
      key: "",
      thumbKey: "",
    };
    const s = sizes[n - 1] ?? sizes[0];
    resize(p, s.w, s.h);
    pages.push(p);
  }
  scroller.append(...pages.map(p => p.el));
  thumbs.append(...pages.map(p => p.thumb));

  const near = new Set<Page>();
  const nearThumbs = new Set<Page>();

  const drop = (p: Page) => {
    p.key = "";
    p.canvas = p.spans = undefined;
    p.el.replaceChildren();
  };
  const watch = (root: HTMLElement, set: Set<Page>, off?: (p: Page) => void) =>
    new IntersectionObserver(
      list => {
        for (const e of list) {
          const p = pages[+(e.target as HTMLElement).dataset.page! - 1];
          if (e.isIntersecting) set.add(p);
          else if (set.delete(p)) off?.(p);
        }
        void pump();
      },
      { root, rootMargin: "60% 0px" }
    );
  const eye = watch(scroller, near, drop);
  const thumbEye = watch(thumbs, nearThumbs);

  const wanted = () => `${sharp}|${rot}`;

  async function drawPage(p: Page) {
    const key = (p.key = wanted());
    const at = rot;
    const width = Math.min(
      p.w * sharp * zoomOf(p.el) * devicePixelRatio,
      Math.sqrt((PIXELS * p.w) / p.h)
    );
    const c = await renderPage(doc, p.n, { width, rotate: rot });
    if (gone || !near.has(p) || at !== rot) return;
    const first = !p.canvas;
    if (p.canvas) p.canvas.replaceWith(c);
    else p.el.prepend(c);
    p.canvas = c;
    if (first && !reduced())
      c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
    if (p.spans) return;

    const page = await doc.getPage(p.n);
    const vp = turned(page);
    if (Math.abs(vp.width - p.w) + Math.abs(vp.height - p.h) > 0.5)
      resize(p, vp.width, vp.height);

    // see-through text on top, so it can be selected and searched
    const layer = h("div", { class: "pv-textlayer" });
    const text = new TextLayer({
      textContentSource: await page.getTextContent(),
      container: layer,
      viewport: vp,
    });
    await text.render();
    // filled while selecting, so the selection doesn't jump in empty spots
    layer.append(h("div", { class: "end" }));
    const links = await page.getAnnotations();
    if (gone || p.key !== key || at !== rot) return;
    p.el.append(layer);
    p.spans = text.textDivs;
    for (const a of links) {
      if (a.subtype !== "Link" || !(a.url || a.dest)) continue;
      const [x1, y1] = vp.convertToViewportPoint(a.rect[0], a.rect[1]);
      const [x2, y2] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
      const link = h("a", {
        class: "pv-link",
        href: a.url || "#",
        target: a.url ? "_blank" : null,
        rel: "noopener noreferrer",
        onclick: (e: Event) => {
          if (a.url) return;
          e.preventDefault();
          void goDest(a.dest);
        },
      });
      link.style.left = `${(Math.min(x1, x2) / vp.width) * 100}%`;
      link.style.top = `${(Math.min(y1, y2) / vp.height) * 100}%`;
      link.style.width = `${(Math.abs(x2 - x1) / vp.width) * 100}%`;
      link.style.height = `${(Math.abs(y2 - y1) / vp.height) * 100}%`;
      p.el.append(link);
    }
    paintHits();
  }

  async function drawThumb(p: Page) {
    p.thumbKey = String(rot);
    const pic = p.thumb.firstElementChild as HTMLElement;
    const c = await renderPage(doc, p.n, {
      width: Math.max(60, pic.clientWidth * zoomOf(pic) * devicePixelRatio),
      rotate: rot,
    });
    if (!gone && p.thumbKey === String(rot)) pic.replaceChildren(c);
  }

  // one at a time: the page being read first, small pictures when nothing else waits
  let busy = false;
  async function pump() {
    if (busy) return;
    busy = true;
    while (!gone) {
      const [p] = [...near]
        .filter(p => p.key !== wanted())
        .sort((a, b) => Math.abs(a.n - cur) - Math.abs(b.n - cur));
      const small = !p && [...nearThumbs].find(p => p.thumbKey !== String(rot));
      if (!p && !small) break;
      try {
        await (p ? drawPage(p) : drawThumb(small || pages[0]));
      } catch {
        // a broken page stays white, the others still work
      }
    }
    busy = false;
  }

  // ---- moving around

  function toggleSide(open: boolean) {
    side.hidden = !open;
    sideBtn.setAttribute("aria-pressed", String(open));
    if (open) showThumb();
  }

  function showThumb() {
    const { thumb } = pages[cur - 1];
    const top = thumb.offsetTop - 12;
    const bottom = thumb.offsetTop + thumb.offsetHeight + 12;
    if (top < thumbs.scrollTop) thumbs.scrollTop = top;
    else if (bottom > thumbs.scrollTop + thumbs.clientHeight)
      thumbs.scrollTop = bottom - thumbs.clientHeight;
  }

  // the last page that starts above this height
  function pageAt(y: number) {
    let lo = 0;
    let hi = pages.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (pages[mid].el.offsetTop <= y) lo = mid;
      else hi = mid - 1;
    }
    return pages[lo];
  }

  function setCur(n: number) {
    if (n === cur && pages[n - 1].thumb.hasAttribute("aria-current")) return;
    pages[cur - 1].thumb.removeAttribute("aria-current");
    cur = n;
    pages[n - 1].thumb.setAttribute("aria-current", "true");
    if (document.activeElement !== pageBox) pageBox.value = String(n);
    if (!side.hidden) showThumb();
  }

  scroller.addEventListener("scroll", () =>
    setCur(pageAt(scroller.scrollTop + scroller.clientHeight * 0.4).n)
  );

  // `y` is how far down the page, before zooming
  function goTo(n: number, y = 0) {
    const p = pages[Math.min(count, Math.max(1, n)) - 1];
    const top = Math.max(0, p.el.offsetTop - 12 + y * scale);
    const close =
      Math.abs(top - scroller.scrollTop) < scroller.clientHeight * 1.5;
    scroller.scrollTo({
      top,
      behavior: close && !reduced() ? "smooth" : "auto",
    });
  }

  async function goDest(dest: string | unknown[] | null) {
    try {
      const d =
        typeof dest === "string" ? await doc.getDestination(dest) : dest;
      if (!d) return;
      const n =
        typeof d[0] === "number"
          ? d[0] + 1
          : (await doc.getPageIndex(d[0] as { num: number; gen: number })) + 1;
      const kind = (d[1] as { name?: string } | undefined)?.name;
      const top = kind === "XYZ" ? d[3] : kind === "FitH" ? d[2] : null;
      const vp = turned(await doc.getPage(n));
      // on a turned page the spot is off to the side, so the top has to do
      const y =
        typeof top === "number" && vp.rotation % 360 === 0
          ? vp.convertToViewportPoint(0, top)[1]
          : 0;
      if (!gone) goTo(n, Math.max(0, y - 12));
    } catch {
      // links to nowhere are common in old files
    }
  }

  pageBox.addEventListener("focus", () => pageBox.select());
  pageBox.addEventListener("blur", () => (pageBox.value = String(cur)));
  pageBox.addEventListener("keydown", e => {
    if (e.key !== "Enter") return;
    const n = parseInt(pageBox.value, 10);
    if (n) goTo(n);
    scroller.focus({ preventScroll: true });
  });

  type Branch = (typeof outline)[number];
  const branch = (list: Branch[], depth: number): HTMLElement[] =>
    list.flatMap(o => [
      h(
        "button",
        {
          class: "hv",
          style: `--depth:${depth}`,
          onclick: () => {
            if (o.url) window.open(o.url, "_blank", "noopener");
            else void goDest(o.dest);
            if (phone.matches) toggleSide(false);
          },
        },
        o.title
      ),
      ...branch(o.items ?? [], depth + 1),
    ]);
  tree.append(...branch(outline, 0));
  const sideTab = (at: number) => {
    thumbs.hidden = at !== 0;
    tree.hidden = at !== 1;
    [...tabs.children].forEach((b, n) =>
      b.setAttribute("aria-pressed", String(n === at))
    );
    if (!at) showThumb();
  };
  tabs.append(
    ...[t("v_pdf"), t("outline")].map((label, n) =>
      h("button", { class: "hv press", onclick: () => sideTab(n) }, label)
    )
  );

  // ---- zoom

  const fitted = (f: Fit) => {
    const p = pages[cur - 1];
    // the widest page decides, so nothing sticks out sideways
    const most = pages.reduce((m, p) => Math.max(m, p.w), 0);
    const wide = Math.max(80, scroller.clientWidth - PAD * 2) / most;
    if (f === "width") return wide;
    if (f === "auto") return Math.min(wide, 860 / p.w);
    return Math.min(wide, Math.max(80, scroller.clientHeight - 24) / p.h);
  };

  // keeps the spot at x, y where it is, the middle of the window by default
  function apply(
    to: number,
    x = scroller.clientWidth / 2,
    y = scroller.clientHeight / 2
  ) {
    const p = pageAt(scroller.scrollTop + y);
    const fx = (scroller.scrollLeft + x - p.el.offsetLeft) / (p.w * scale);
    const fy = (scroller.scrollTop + y - p.el.offsetTop) / (p.h * scale);
    scale = Math.min(MAX, Math.max(MIN, to));
    scroller.style.setProperty("--total-scale-factor", String(scale));
    scroller.scrollLeft = p.el.offsetLeft + fx * p.w * scale - x;
    scroller.scrollTop = p.el.offsetTop + fy * p.h * scale - y;
    pct.textContent = `${Math.round((scale / REAL) * 100)}%`;
    pct.dataset.tip = t(fit === "auto" ? "realSize" : "zoomFit");
    fitBtn.setAttribute(
      "aria-label",
      t(fit === "page" ? "fitWidth" : "fitPage")
    );
    fitBtn.replaceChildren(
      icon(fit === "page" ? "fitWidth" : "fitPage", 17, 1.9)
    );
    // up close, a swipe scrolls instead of going to the next file
    el.classList.toggle("zoomed", scale > fitted("width") * 1.01);
    // the old picture is stretched until zooming stops
    clearTimeout(sharpT);
    sharpT = window.setTimeout(() => {
      sharp = scale;
      void pump();
    }, 160);
  }

  function zoomTo(to: number, x?: number, y?: number) {
    fit = null;
    apply(to, x, y);
  }

  function setFit(f: Fit) {
    fit = f;
    const n = cur;
    apply(fitted(f));
    if (f === "page") goTo(n);
  }

  function rotate() {
    const n = cur;
    rot = (rot + 90) % 360;
    for (const p of pages) {
      drop(p);
      resize(p, p.h, p.w);
    }
    if (fit) apply(fitted(fit));
    scroller.scrollTop = pages[n - 1].el.offsetTop - 12;
    void pump();
  }

  const spot = (e: { clientX: number; clientY: number }) => {
    const r = scroller.getBoundingClientRect();
    const z = zoomOf(scroller);
    return [(e.clientX - r.left) / z, (e.clientY - r.top) / z] as const;
  };

  scroller.addEventListener(
    "wheel",
    e => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const d = Math.max(-20, Math.min(20, e.deltaY));
      zoomTo(scale * Math.exp(-d * 0.01), ...spot(e));
    },
    { passive: false }
  );

  let gap = 0;
  const pinch = (e: TouchEvent) => {
    const [a, b] = e.touches;
    return {
      gap: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
      mid: spot({
        clientX: (a.clientX + b.clientX) / 2,
        clientY: (a.clientY + b.clientY) / 2,
      }),
    };
  };
  scroller.addEventListener(
    "touchstart",
    e => {
      if (e.touches.length === 2) gap = pinch(e).gap;
    },
    { passive: true }
  );
  scroller.addEventListener(
    "touchmove",
    e => {
      if (e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const now = pinch(e);
      zoomTo((scale * now.gap) / gap, ...now.mid);
      gap = now.gap;
    },
    { passive: false }
  );

  scroller.addEventListener("pointerdown", e =>
    (e.target as Element).closest(".pv-textlayer")?.classList.add("selecting")
  );
  const letGo = () =>
    scroller
      .querySelectorAll(".selecting")
      .forEach(l => l.classList.remove("selecting"));

  // ---- search

  const texts = new Map<number, Promise<Text>>();
  const textOf = (n: number) => {
    let got = texts.get(n);
    if (!got) {
      got = (async () => {
        const page = await doc.getPage(n);
        const { items } = await page.getTextContent();
        const out: Text = { items: [], str: "", starts: [] };
        for (const it of items) {
          if (!("str" in it)) continue;
          out.items.push(it);
          out.starts.push(out.str.length);
          out.str += it.str + (it.hasEOL ? "\n" : "");
        }
        return out;
      })();
      texts.set(n, got);
    }
    return got;
  };
  const itemAt = (x: Text, at: number) => {
    let k = x.starts.findIndex(s => s > at);
    if (k < 0) k = x.starts.length;
    return k - 1;
  };

  let hits: Hit[] = [];
  let hitAt = -1;
  let asked = 0;
  let findT = 0;

  function openFind() {
    find.hidden = false;
    findBtn.setAttribute("aria-pressed", "true");
    findBox.focus();
    findBox.select();
    if (findBox.value) void search();
  }

  function closeFind() {
    find.hidden = true;
    findBtn.setAttribute("aria-pressed", "false");
    asked++;
    hits = [];
    hitAt = -1;
    paintHits();
    scroller.focus({ preventScroll: true });
  }

  const showCount = () =>
    (findCount.textContent = findBox.value.trim()
      ? `${hitAt + 1}/${hits.length}`
      : "");

  async function search() {
    const mine = ++asked;
    const from = cur;
    const q = findBox.value.trim();
    hits = [];
    hitAt = -1;
    showCount();
    paintHits();
    if (!q) return;
    // a line break in the file counts as a space
    const re = new RegExp(
      q.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&").replace(/\s+/g, "\\s+"),
      "giu"
    );
    for (let n = 1; n <= count; n++) {
      const text = await textOf(n).catch(() => null);
      if (mine !== asked || gone) return;
      if (!text) continue;
      for (const m of text.str.matchAll(re))
        hits.push({ n, from: m.index, to: m.index + m[0].length });
      if (hitAt < 0 && n >= from) {
        const at = hits.findIndex(x => x.n >= from);
        if (at >= 0) goHit(at);
      }
      showCount();
    }
    if (hitAt < 0 && hits.length) goHit(0);
    paintHits();
  }

  function goHit(at: number) {
    hitAt = at;
    showCount();
    paintHits();
    const hit = hits[at];
    const mine = asked;
    void (async () => {
      const text = await textOf(hit.n);
      const page = await doc.getPage(hit.n);
      if (mine !== asked || gone || hits[hitAt] !== hit) return;
      const { transform } = text.items[itemAt(text, hit.from)];
      const [x, y] = turned(page).convertToViewportPoint(
        transform[4],
        transform[5]
      );
      const p = pages[hit.n - 1];
      const top = p.el.offsetTop + y * scale;
      const left = p.el.offsetLeft + x * scale;
      const { scrollTop, scrollLeft, clientHeight, clientWidth } = scroller;
      if (top < scrollTop + 80 || top > scrollTop + clientHeight - 40)
        scroller.scrollTop = top - clientHeight * 0.35;
      if (left < scrollLeft || left > scrollLeft + clientWidth - 80)
        scroller.scrollLeft = left - clientWidth * 0.3;
    })();
  }

  function stepHit(by: number) {
    if (hits.length) goHit((hitAt + by + hits.length) % hits.length);
  }

  let paints = 0;
  function paintHits() {
    if (!highlights) return;
    const mine = ++paints;
    void (async () => {
      const all: Range[] = [];
      const now: Range[] = [];
      for (const p of hits.length ? near : []) {
        const { spans } = p;
        if (!spans) continue;
        const text = await textOf(p.n);
        const spotIn = (at: number) => {
          const k = itemAt(text, at);
          const node = spans[k]?.firstChild;
          return node instanceof globalThis.Text
            ? ([node, Math.min(at - text.starts[k], node.length)] as const)
            : null;
        };
        hits.forEach((hit, n) => {
          if (hit.n !== p.n) return;
          const a = spotIn(hit.from);
          const b = spotIn(hit.to - 1);
          if (!a || !b) return;
          const r = new Range();
          r.setStart(...a);
          r.setEnd(b[0], Math.min(b[1] + 1, b[0].length));
          (n === hitAt ? now : all).push(r);
        });
      }
      if (mine !== paints || gone) return;
      highlights.set("pv-hit", new Highlight(...all));
      highlights.set("pv-hit-now", new Highlight(...now));
    })();
  }

  findBox.addEventListener("input", () => {
    clearTimeout(findT);
    findT = window.setTimeout(() => void search(), 180);
  });
  find.addEventListener("keydown", e => {
    if (e.key === "Escape") closeFind();
    else if (e.key === "Enter" && e.target === findBox)
      stepHit(e.shiftKey ? -1 : 1);
    else return;
    // otherwise escape would close the whole preview
    e.preventDefault();
    e.stopPropagation();
  });

  // ---- print

  let frame: HTMLIFrameElement | null = null;
  let frameUrl = "";
  const dropFrame = () => {
    frame?.remove();
    if (frameUrl) URL.revokeObjectURL(frameUrl);
    frame = null;
    frameUrl = "";
  };
  function print() {
    dropFrame();
    frameUrl = URL.createObjectURL(
      new Blob([i.blob], { type: "application/pdf" })
    );
    const f = (frame = h("iframe", { class: "pv-print", src: frameUrl }));
    f.onload = () => {
      f.contentWindow?.focus();
      f.contentWindow?.print();
    };
    document.body.append(f);
  }

  const size = new ResizeObserver(() => {
    if (fit) apply(fitted(fit), undefined, 0);
  });

  return {
    el,
    focus: scroller,
    facts: [
      t(count === 1 ? "page1" : "pages", { n: count.toLocaleString(lang) }),
    ],
    tab: true,
    copy: {
      label: t("copyText"),
      run: async () => {
        const all: string[] = [];
        for (let n = 1; n <= count; n++) all.push((await textOf(n)).str);
        await navigator.clipboard.writeText(all.join("\n\n"));
      },
    },
    key(k, mod) {
      if (mod && k === "f") openFind();
      else if (mod && k === "p") print();
      else if (k === "+" || k === "=") zoomTo(scale * 1.25);
      else if (k === "-") zoomTo(scale / 1.25);
      else if (k === "0") setFit("auto");
      else if (mod) return false;
      else if (k === "r") rotate();
      else if (
        (k === "ArrowLeft" || k === "ArrowRight") &&
        scroller.scrollWidth > scroller.clientWidth + 1
      )
        scroller.scrollBy({ left: k === "ArrowLeft" ? -80 : 80 });
      else return false;
      return true;
    },
    start() {
      sideTab(0);
      toggleSide(!phone.matches && (sideOpen ?? count > 1));
      apply(fitted("auto"));
      scroller.scrollTop = 0;
      clearTimeout(sharpT);
      sharp = scale;
      setCur(1);
      for (const p of pages) {
        eye.observe(p.el);
        thumbEye.observe(p.thumb);
      }
      size.observe(scroller);
      document.addEventListener("pointerup", letGo);
    },
    dispose() {
      gone = true;
      clearTimeout(sharpT);
      clearTimeout(findT);
      eye.disconnect();
      thumbEye.disconnect();
      size.disconnect();
      document.removeEventListener("pointerup", letGo);
      highlights?.delete("pv-hit");
      highlights?.delete("pv-hit-now");
      dropFrame();
      void doc.loadingTask.destroy();
    },
  };
}
