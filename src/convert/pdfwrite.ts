import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";

import boldUrl from "../assets/Geist-Bold.ttf?url";
import boldItalicUrl from "../assets/Geist-BoldItalic.ttf?url";
import italicUrl from "../assets/Geist-Italic.ttf?url";
import regularUrl from "../assets/Geist-Regular.ttf?url";
import monoUrl from "../assets/GeistMono-Regular.ttf?url";
import { listCounter, type Block, type Run } from "./core";

const W = 595.28;
const H = 841.89;
const MX = 56;
const TOP = 64;
const BOTTOM = 64;
const CW = W - MX * 2;
const INK = rgb(0.08, 0.08, 0.075);
const SOFT = rgb(0.37, 0.36, 0.35);
const LINE = rgb(0.82, 0.81, 0.78);
const FILL = rgb(0.96, 0.957, 0.933);

let fontBytes: Promise<ArrayBuffer[]> | null = null;

function loadFonts() {
  return (fontBytes ??= Promise.all(
    [regularUrl, boldUrl, italicUrl, boldItalicUrl, monoUrl].map(u =>
      fetch(u).then(r => r.arrayBuffer())
    )
  ));
}

type Fonts = { r: PDFFont; b: PDFFont; i: PDFFont; bi: PDFFont; mono: PDFFont };
type Word = {
  text: string;
  font: PDFFont;
  w: number;
  space: boolean;
  br: boolean;
};

function clean(s: string) {
  return s
    .replace(/\t/g, "    ")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u00ad]/g, "");
}

export async function toPdf(blocks: Block[], title: string) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const [r, b, i, bi, mono] = await loadFonts();
  const f: Fonts = {
    r: await doc.embedFont(r, { subset: true }),
    b: await doc.embedFont(b, { subset: true }),
    i: await doc.embedFont(i, { subset: true }),
    bi: await doc.embedFont(bi, { subset: true }),
    mono: await doc.embedFont(mono, { subset: true }),
  };
  doc.setTitle(title);

  let page: PDFPage = doc.addPage([W, H]);
  let y = H - TOP;
  let fresh = true;

  const newPage = () => {
    page = doc.addPage([W, H]);
    y = H - TOP;
    fresh = true;
  };
  const room = (h: number) => {
    if (y - h < BOTTOM && !fresh) newPage();
  };

  const fontFor = (run: Run, bold: boolean, italic: boolean) => {
    if (run.code) return f.mono;
    const B = bold || run.b;
    const I = italic || run.i;
    return B && I ? f.bi : B ? f.b : I ? f.i : f.r;
  };

  const words = (runs: Run[], size: number, bold = false, italic = false) => {
    const out: Word[] = [];
    for (const run of runs) {
      const font = fontFor(run, bold, italic);
      const parts = clean(run.text).split(/(\n| +)/);
      for (const p of parts) {
        if (!p) continue;
        if (p === "\n")
          out.push({ text: "", font, w: 0, space: false, br: true });
        else if (/^ +$/.test(p))
          out.push({
            text: " ",
            font,
            w: font.widthOfTextAtSize(" ", size),
            space: true,
            br: false,
          });
        else
          out.push({
            text: p,
            font,
            w: font.widthOfTextAtSize(p, size),
            space: false,
            br: false,
          });
      }
    }
    return out;
  };

  // greedy line breaking; words wider than the line get cut by characters
  const lines = (ws: Word[], size: number, max: number) => {
    const out: Word[][] = [];
    let line: Word[] = [];
    let w = 0;
    const push = () => {
      while (line.length && line[line.length - 1].space) line.pop();
      out.push(line);
      line = [];
      w = 0;
    };
    for (const word of ws) {
      if (word.br) {
        push();
        continue;
      }
      if (word.space) {
        if (line.length) {
          line.push(word);
          w += word.w;
        }
        continue;
      }
      if (w + word.w <= max || !line.length) {
        if (word.w > max) {
          let chunk = "";
          for (const ch of word.text) {
            const cw = word.font.widthOfTextAtSize(chunk + ch, size);
            if (cw > max - w && chunk) {
              line.push({
                ...word,
                text: chunk,
                w: word.font.widthOfTextAtSize(chunk, size),
              });
              push();
              chunk = ch;
            } else chunk += ch;
          }
          const cw = word.font.widthOfTextAtSize(chunk, size);
          line.push({ ...word, text: chunk, w: cw });
          w += cw;
        } else {
          line.push(word);
          w += word.w;
        }
      } else {
        push();
        line.push(word);
        w = word.w;
      }
    }
    if (line.length) push();
    return out;
  };

  const draw = (
    ls: Word[][],
    x: number,
    size: number,
    lh: number,
    color = INK
  ) => {
    for (const l of ls) {
      room(lh);
      fresh = false;
      let cx = x;
      for (const word of l) {
        if (!word.space)
          page.drawText(word.text, {
            x: cx,
            y: y - size,
            size,
            font: word.font,
            color,
          });
        cx += word.w;
      }
      y -= lh;
    }
  };

  const gap = (h: number) => {
    if (!fresh) y -= h;
  };

  const count = listCounter();
  for (const blk of blocks) {
    const n = count(blk);
    switch (blk.t) {
      case "h": {
        const size = [22, 17, 14, 12][blk.level - 1] || 12;
        const lh = size * 1.3;
        gap(size * 0.9);
        room(lh * 2.5);
        draw(lines(words(blk.runs, size, true), size, CW), MX, size, lh);
        y -= size * 0.35;
        break;
      }
      case "p": {
        draw(lines(words(blk.runs, 10.5), 10.5, CW), MX, 10.5, 15.5);
        y -= 7;
        break;
      }
      case "quote": {
        const top = y;
        const ls = lines(words(blk.runs, 10.5, false, true), 10.5, CW - 16);
        const startPage = page;
        draw(ls, MX + 16, 10.5, 15.5, SOFT);
        if (page === startPage)
          page.drawRectangle({
            x: MX + 2,
            y: y + 3,
            width: 2.5,
            height: top - y - 3,
            color: LINE,
          });
        y -= 7;
        break;
      }
      case "li": {
        const indent = MX + 18 + blk.depth * 18;
        const mark = blk.ordered ? `${n}.` : ["•", "–", "·"][blk.depth % 3];
        const ls = lines(words(blk.runs, 10.5), 10.5, W - MX - indent);
        room(15.5);
        const mw = f.r.widthOfTextAtSize(mark, 10.5);
        page.drawText(mark, {
          x: indent - 8 - mw,
          y: y - 10.5,
          size: 10.5,
          font: f.r,
          color: INK,
        });
        draw(ls.length ? ls : [[]], indent, 10.5, 15.5);
        y -= 3;
        break;
      }
      case "code": {
        const ls = blk.text
          .split("\n")
          .flatMap(t =>
            lines(words([{ text: t || " ", code: true }], 9), 9, CW - 20)
          );
        gap(2);
        for (const l of ls) {
          room(13);
          page.drawRectangle({
            x: MX,
            y: y - 13,
            width: CW,
            height: 13,
            color: FILL,
          });
          fresh = false;
          let cx = MX + 10;
          for (const word of l) {
            if (!word.space)
              page.drawText(word.text, {
                x: cx,
                y: y - 9.8,
                size: 9,
                font: f.mono,
                color: INK,
              });
            cx += word.w;
          }
          y -= 13;
        }
        y -= 9;
        break;
      }
      case "img": {
        const img =
          blk.img.mime === "image/png"
            ? await doc.embedPng(blk.img.data)
            : await doc.embedJpg(blk.img.data);
        const maxH = H - TOP - BOTTOM;
        const k =
          Math.min(1, CW / (blk.img.w * 0.75), maxH / (blk.img.h * 0.75)) *
          0.75;
        const w = blk.img.w * k;
        const h = blk.img.h * k;
        gap(4);
        room(h);
        page.drawImage(img, { x: MX, y: y - h, width: w, height: h });
        fresh = false;
        y -= h + 10;
        break;
      }
      case "table": {
        const size = 9;
        const lh = 12.5;
        const pad = 5;
        const n = Math.max(...blk.rows.map(r => r.length));
        const natural = Array.from({ length: n }, (_, c) =>
          Math.min(
            220,
            Math.max(
              28,
              ...blk.rows.map(
                r => f.r.widthOfTextAtSize(clean(r[c] || ""), size) + pad * 2
              )
            )
          )
        );
        const sum = natural.reduce((a, v) => a + v, 0);
        const widths = natural.map(
          v => (v / sum) * Math.min(CW, Math.max(sum, CW * 0.5))
        );
        const drawRow = (row: string[], head: boolean) => {
          const cells = widths.map((cw, c) =>
            lines(
              words([{ text: row[c] || "", b: head }], size),
              size,
              cw - pad * 2
            )
          );
          const rh = Math.max(1, ...cells.map(c => c.length)) * lh + pad * 2;
          return { cells, rh };
        };
        const paint = (row: ReturnType<typeof drawRow>, head: boolean) => {
          let cx = MX;
          row.cells.forEach((cell, c) => {
            page.drawRectangle({
              x: cx,
              y: y - row.rh,
              width: widths[c],
              height: row.rh,
              borderColor: LINE,
              borderWidth: 0.6,
              color: head ? FILL : undefined,
            });
            cell.forEach((l, li) => {
              let tx = cx + pad;
              for (const word of l) {
                if (!word.space)
                  page.drawText(word.text, {
                    x: tx,
                    y: y - pad - size - li * lh + 1,
                    size,
                    font: word.font,
                    color: INK,
                  });
                tx += word.w;
              }
            });
            cx += widths[c];
          });
          fresh = false;
          y -= row.rh;
        };
        gap(4);
        const header = blk.head ? drawRow(blk.rows[0], true) : null;
        blk.rows.forEach((r, ri) => {
          const head = blk.head && ri === 0;
          const row = head ? header! : drawRow(r, false);
          if (y - row.rh < BOTTOM && !fresh) {
            newPage();
            if (header && !head) paint(header, true);
          }
          paint(row, head);
        });
        y -= 12;
        break;
      }
      case "hr":
        gap(6);
        room(10);
        page.drawLine({
          start: { x: MX, y: y - 4 },
          end: { x: W - MX, y: y - 4 },
          thickness: 0.6,
          color: LINE,
        });
        fresh = false;
        y -= 14;
        break;
      case "page":
        if (!fresh) newPage();
        break;
    }
  }
  return doc.save();
}
