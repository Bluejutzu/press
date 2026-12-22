import type { PDFDocumentProxy } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";

import type { Block } from "./core";

let lib: Promise<typeof import("pdfjs-dist")> | null = null;

export function pdfjs() {
  return (lib ??= (async () => {
    const [m, worker] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]);
    m.GlobalWorkerOptions.workerSrc = worker.default;
    return m;
  })());
}

export async function openPdf(data: Uint8Array) {
  const m = await pdfjs();
  return m.getDocument({
    data: data.slice(),
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
    iccUrl: "/pdfjs/iccs/",
  }).promise;
}

export async function renderPage(
  doc: PDFDocumentProxy,
  n: number,
  opts: {
    scale?: number;
    width?: number;
    white?: boolean;
    rotate?: number;
  } = {}
) {
  const page = await doc.getPage(n);
  const rotation = page.rotate + (opts.rotate ?? 0);
  const base = page.getViewport({ scale: 1, rotation });
  const scale = opts.width ? opts.width / base.width : (opts.scale ?? 2);
  const vp = page.getViewport({ scale, rotation });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const g = canvas.getContext("2d")!;
  if (opts.white !== false) {
    g.fillStyle = "#FFFFFF";
    g.fillRect(0, 0, canvas.width, canvas.height);
  }
  await page.render({ canvas, canvasContext: g, viewport: vp }).promise;
  page.cleanup();
  return canvas;
}

type Line = { text: string; size: number; y: number; x: number };

const BULLET = /^\s*([•◦▪‣∙·\-–—*]|\d{1,3}[.)])\s+/;

// pdf has no paragraphs, only positioned text, so rebuild them from spacing and size
export async function pdfBlocks(
  doc: PDFDocumentProxy,
  onPage?: (i: number) => void
) {
  const pages: Line[][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const tc = await page.getTextContent();
    const lines: Line[] = [];
    let cur: Line | null = null;
    let lastEnd = 0;
    for (const raw of tc.items) {
      if (!("str" in raw)) continue;
      const it = raw as TextItem;
      const size = Math.hypot(it.transform[2], it.transform[3]) || it.height;
      const x = it.transform[4];
      const y = it.transform[5];
      if (!cur || Math.abs(cur.y - y) > size * 0.6) {
        if (cur && cur.text.trim()) lines.push(cur);
        cur = { text: it.str, size, y, x };
      } else {
        const gap = x - lastEnd;
        const space =
          gap > size * 0.2 &&
          !cur.text.endsWith(" ") &&
          !it.str.startsWith(" ");
        cur.text += (space ? " " : "") + it.str;
        cur.size = Math.max(cur.size, size);
      }
      lastEnd = x + it.width;
      if (it.hasEOL) {
        if (cur.text.trim()) lines.push(cur);
        cur = null;
      }
    }
    if (cur && cur.text.trim()) lines.push(cur);
    pages.push(lines);
    page.cleanup();
    onPage?.(n);
  }

  const all = pages.flat();
  const weights = new Map<number, number>();
  for (const l of all) {
    const k = Math.round(l.size * 2) / 2;
    weights.set(k, (weights.get(k) || 0) + l.text.length);
  }
  const body = [...weights].sort((a, b) => b[1] - a[1])[0]?.[0] || 10;

  const blocks: Block[] = [];
  pages.forEach((lines, pi) => {
    if (pi > 0 && blocks.length) blocks.push({ t: "page" });
    let para: { text: string; size: number; list: boolean } | null = null;
    let prev: Line | null = null;
    const flush = () => {
      if (!para) return;
      const text = para.text.replace(/\s+/g, " ").trim();
      if (text) {
        const ratio = para.size / body;
        if (ratio >= 1.25 && text.length < 160)
          blocks.push({
            t: "h",
            level: ratio >= 1.8 ? 1 : ratio >= 1.45 ? 2 : 3,
            runs: [{ text }],
          });
        else if (para.list) {
          const ordered = /^\d/.test(text);
          blocks.push({
            t: "li",
            ordered,
            depth: 0,
            runs: [{ text: text.replace(BULLET, "") }],
          });
        } else blocks.push({ t: "p", runs: [{ text }] });
      }
      para = null;
    };
    for (const l of lines) {
      const isList = BULLET.test(l.text);
      const gap = prev ? prev.y - l.y : 0;
      const sizeJump = prev && Math.abs(l.size - prev.size) > prev.size * 0.15;
      const breakHere =
        !para ||
        isList ||
        sizeJump ||
        gap > prev!.size * 1.75 ||
        gap < -prev!.size;
      if (breakHere) {
        flush();
        para = { text: l.text, size: l.size, list: isList };
      } else {
        const p = para!;
        if (/[a-zäöüß]-$/i.test(p.text) && /^[a-zäöüß]/.test(l.text))
          p.text = p.text.slice(0, -1) + l.text;
        else p.text += " " + l.text;
      }
      prev = l;
    }
    flush();
  });
  return blocks;
}
