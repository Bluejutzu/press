import { unzipSync } from "fflate";

import {
  PressError,
  bytes,
  canvasBlob,
  type Block,
  type Img,
  type Run,
} from "./core";

type Resolve = (src: string) => Uint8Array | null;

const MIMES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
};

function mimeFor(path: string) {
  return MIMES[path.split(".").pop()!.toLowerCase()] || "image/png";
}

function dataUrlBytes(url: string) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  const body = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
  const b = new Uint8Array(body.length);
  for (let i = 0; i < body.length; i++) b[i] = body.charCodeAt(i);
  return { data: b, mime: m[1] || "image/png" };
}

// writers only take png and jpeg, so everything else is redrawn as png
async function toImg(data: Uint8Array, mime: string): Promise<Img | null> {
  try {
    const blob = new Blob([data as BlobPart], { type: mime });
    const url = URL.createObjectURL(blob);
    const el = new Image();
    await new Promise((res, rej) => {
      el.onload = res;
      el.onerror = rej;
      el.src = url;
    });
    URL.revokeObjectURL(url);
    const w = el.naturalWidth || 300;
    const h = el.naturalHeight || 200;
    if (mime === "image/png" || mime === "image/jpeg")
      return { data, mime, w, h };
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d")!.drawImage(el, 0, 0, w, h);
    return {
      data: await bytes(await canvasBlob(c, "image/png")),
      mime: "image/png",
      w,
      h,
    };
  } catch {
    return null;
  }
}

const BLOCKS = new Set([
  "P",
  "DIV",
  "SECTION",
  "ARTICLE",
  "MAIN",
  "HEADER",
  "FOOTER",
  "ASIDE",
  "NAV",
  "FIGURE",
  "FIGCAPTION",
  "BODY",
  "CENTER",
  "DL",
  "DD",
  "DT",
  "FORM",
]);

function clean(runs: Run[]) {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const last = out[out.length - 1];
    if (
      last &&
      last.b === r.b &&
      last.i === r.i &&
      last.code === r.code &&
      last.href === r.href
    )
      last.text += r.text;
    else out.push({ ...r });
  }
  if (out.length) {
    out[0].text = out[0].text.replace(/^\s+/, "");
    const l = out[out.length - 1];
    l.text = l.text.replace(/\s+$/, "");
  }
  return out.filter(r => r.text);
}

export async function fromHtml(
  root: Element,
  resolve?: Resolve
): Promise<Block[]> {
  const blocks: Block[] = [];
  const pending: Promise<void>[] = [];

  const image = (el: Element) => {
    const src =
      el.getAttribute("src") ||
      el.getAttribute("xlink:href") ||
      el.getAttribute("href") ||
      "";
    let found: { data: Uint8Array; mime: string } | null = null;
    if (src.startsWith("data:")) found = dataUrlBytes(src);
    else if (resolve) {
      const data = resolve(src);
      if (data) found = { data, mime: mimeFor(src) };
    }
    if (!found) return;
    const slot: Block = {
      t: "img",
      img: { data: new Uint8Array(), mime: "image/png", w: 0, h: 0 },
    };
    blocks.push(slot);
    pending.push(
      toImg(found.data, found.mime).then(img => {
        if (img && slot.t === "img") slot.img = img;
      })
    );
  };

  const inline = (node: Node, fmt: Omit<Run, "text">, runs: Run[]) => {
    if (node.nodeType === 3) {
      runs.push({
        ...fmt,
        text: (node.textContent || "").replace(/\s+/g, " "),
      });
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (tag === "BR") return void runs.push({ ...fmt, text: "\n" });
    if (tag === "IMG" || tag === "IMAGE") return;
    if (tag === "SCRIPT" || tag === "STYLE") return;
    const next = { ...fmt };
    if (tag === "B" || tag === "STRONG") next.b = true;
    if (tag === "I" || tag === "EM") next.i = true;
    if (tag === "CODE" || tag === "KBD" || tag === "SAMP") next.code = true;
    if (tag === "A" && el.getAttribute("href"))
      next.href = el.getAttribute("href")!;
    for (const c of el.childNodes) inline(c, next, runs);
  };

  const listItems = (list: Element, depth: number) => {
    const ordered = list.tagName.toUpperCase() === "OL";
    for (const li of list.children) {
      if (li.tagName.toUpperCase() !== "LI") continue;
      const runs: Run[] = [];
      const nested: Element[] = [];
      for (const c of li.childNodes) {
        const tag =
          c.nodeType === 1 ? (c as Element).tagName.toUpperCase() : "";
        if (tag === "UL" || tag === "OL") nested.push(c as Element);
        else if (tag === "P" || tag === "DIV") {
          if (runs.length) runs.push({ text: " " });
          inline(c, {}, runs);
        } else inline(c, {}, runs);
      }
      blocks.push({ t: "li", ordered, depth, runs: clean(runs) });
      for (const n of nested) listItems(n, depth + 1);
    }
  };

  const walk = (el: Element) => {
    let runs: Run[] = [];
    const flushRuns = () => {
      const r = clean(runs);
      if (r.length) blocks.push({ t: "p", runs: r });
      runs = [];
    };
    for (const node of el.childNodes) {
      if (node.nodeType !== 1) {
        if (node.nodeType === 3) inline(node, {}, runs);
        continue;
      }
      const c = node as Element;
      const tag = c.tagName.toUpperCase();
      const h = /^H([1-6])$/.exec(tag);
      if (h) {
        flushRuns();
        const r: Run[] = [];
        inline(c, {}, r);
        const text = clean(r);
        if (text.length)
          blocks.push({ t: "h", level: Math.min(4, +h[1]), runs: text });
      } else if (tag === "UL" || tag === "OL") {
        flushRuns();
        listItems(c, 0);
      } else if (tag === "BLOCKQUOTE") {
        flushRuns();
        const r: Run[] = [];
        inline(c, {}, r);
        const text = clean(r);
        if (text.length) blocks.push({ t: "quote", runs: text });
      } else if (tag === "PRE") {
        flushRuns();
        blocks.push({
          t: "code",
          text: (c.textContent || "").replace(/\n$/, ""),
          lang: /\blanguage-([\w#+-]+)/.exec(
            c.querySelector("code")?.className || ""
          )?.[1],
        });
      } else if (tag === "TABLE") {
        flushRuns();
        const rows = [...c.querySelectorAll("tr")].map(tr =>
          [...tr.children].map(td =>
            (td.textContent || "").replace(/\s+/g, " ").trim()
          )
        );
        if (rows.length)
          blocks.push({ t: "table", rows, head: !!c.querySelector("th") });
      } else if (tag === "HR") {
        flushRuns();
        blocks.push({ t: "hr" });
      } else if (tag === "IMG" || tag === "IMAGE") {
        flushRuns();
        image(c);
      } else if (tag === "SVG") {
        flushRuns();
        const svg = new XMLSerializer().serializeToString(c);
        const data = new TextEncoder().encode(svg);
        const slot: Block = {
          t: "img",
          img: { data, mime: "image/png", w: 0, h: 0 },
        };
        blocks.push(slot);
        pending.push(
          toImg(data, "image/svg+xml").then(
            img => void (img && (slot.img = img))
          )
        );
      } else if (
        BLOCKS.has(tag) ||
        (tag.includes(":") === false &&
          c.querySelector("p,h1,h2,h3,ul,ol,table,img,pre,blockquote"))
      ) {
        flushRuns();
        if (tag === "P" && !c.querySelector("img,table,ul,ol,pre")) {
          inline(c, {}, runs);
          flushRuns();
        } else walk(c);
      } else if (
        tag === "HEAD" ||
        tag === "SCRIPT" ||
        tag === "STYLE" ||
        tag === "TITLE"
      ) {
        continue;
      } else inline(c, {}, runs);
    }
    flushRuns();
  };

  walk(root);
  await Promise.all(pending);
  return blocks.filter(b => b.t !== "img" || b.img.w > 0);
}

export function parseHtml(text: string) {
  return new DOMParser().parseFromString(text, "text/html").body;
}

export function fromTxt(text: string): Block[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map(p => p.replace(/\s+$/, ""))
    .filter(p => p.trim())
    .map(p => ({ t: "p" as const, runs: [{ text: p }] }));
}

export async function fromMd(text: string) {
  const { marked } = await import("marked");
  const html = await marked.parse(text, { gfm: true });
  return fromHtml(parseHtml(html));
}

export async function fromDocx(data: Uint8Array) {
  const mammoth = await import("mammoth");
  const res = await mammoth.convertToHtml({ arrayBuffer: data.slice().buffer });
  return fromHtml(parseHtml(res.value));
}

// odt is a zip with the text in content.xml
export async function fromOdt(data: Uint8Array): Promise<Block[]> {
  const files = unzipSync(data);
  const xml = files["content.xml"];
  if (!xml) throw new PressError("errRead");
  const doc = new DOMParser().parseFromString(
    new TextDecoder().decode(xml),
    "application/xml"
  );
  const bold = new Set<string>();
  const italic = new Set<string>();
  const numbered = new Set<string>();
  for (const s of doc.getElementsByTagName("style:style")) {
    const name = s.getAttribute("style:name") || "";
    const tp = s.getElementsByTagName("style:text-properties")[0];
    if (tp?.getAttribute("fo:font-weight") === "bold") bold.add(name);
    if (tp?.getAttribute("fo:font-style") === "italic") italic.add(name);
  }
  for (const s of doc.getElementsByTagName("text:list-style"))
    if (s.getElementsByTagName("text:list-level-style-number").length)
      numbered.add(s.getAttribute("style:name") || "");

  const blocks: Block[] = [];
  const pending: Promise<void>[] = [];

  const inline = (node: Node, fmt: Omit<Run, "text">, runs: Run[]) => {
    if (node.nodeType === 3)
      return void runs.push({ ...fmt, text: node.textContent || "" });
    if (node.nodeType !== 1) return;
    const el = node as Element;
    switch (el.nodeName) {
      case "text:s":
        return void runs.push({
          ...fmt,
          text: " ".repeat(+(el.getAttribute("text:c") || 1)),
        });
      case "text:tab":
        return void runs.push({ ...fmt, text: "\t" });
      case "text:line-break":
        return void runs.push({ ...fmt, text: "\n" });
      case "draw:frame":
        return;
    }
    const next = { ...fmt };
    const style = el.getAttribute("text:style-name") || "";
    if (bold.has(style)) next.b = true;
    if (italic.has(style)) next.i = true;
    if (el.nodeName === "text:a")
      next.href = el.getAttribute("xlink:href") || undefined;
    for (const c of el.childNodes) inline(c, next, runs);
  };

  const images = (el: Element) => {
    for (const im of el.getElementsByTagName("draw:image")) {
      const href = im.getAttribute("xlink:href") || "";
      const data = files[href];
      if (!data) continue;
      const slot: Block = {
        t: "img",
        img: { data, mime: "image/png", w: 0, h: 0 },
      };
      blocks.push(slot);
      pending.push(
        toImg(data, mimeFor(href)).then(img => void (img && (slot.img = img)))
      );
    }
  };

  const para = (el: Element, make: (runs: Run[]) => Block) => {
    const runs: Run[] = [];
    inline(el, {}, runs);
    const r = clean(runs);
    if (r.length) blocks.push(make(r));
    images(el);
  };

  const list = (el: Element, depth: number, ordered: boolean) => {
    const style = el.getAttribute("text:style-name");
    if (style) ordered = numbered.has(style);
    for (const item of el.children) {
      if (item.nodeName !== "text:list-item") continue;
      for (const c of item.children) {
        if (c.nodeName === "text:list") list(c, depth + 1, ordered);
        else para(c, runs => ({ t: "li", ordered, depth, runs }));
      }
    }
  };

  const walk = (el: Element) => {
    for (const c of el.children) {
      switch (c.nodeName) {
        case "text:h":
          para(c, runs => ({
            t: "h",
            level: Math.min(4, +(c.getAttribute("text:outline-level") || 1)),
            runs: runs.map(r => ({ ...r, b: undefined })),
          }));
          break;
        case "text:p":
          para(c, runs => ({ t: "p", runs }));
          break;
        case "text:list":
          list(c, 0, false);
          break;
        case "table:table": {
          const rows = [...c.getElementsByTagName("table:table-row")].map(r =>
            [...r.children]
              .filter(cell => cell.nodeName === "table:table-cell")
              .map(cell => (cell.textContent || "").trim())
          );
          if (rows.length)
            blocks.push({
              t: "table",
              rows,
              head: !!c.getElementsByTagName("table:table-header-rows").length,
            });
          break;
        }
        case "text:section":
        case "text:soft-page-break":
          walk(c);
          break;
      }
    }
  };

  const body = doc.getElementsByTagName("office:text")[0];
  if (body) walk(body);
  await Promise.all(pending);
  return blocks.filter(b => b.t !== "img" || b.img.w > 0);
}

export async function fromEpub(data: Uint8Array): Promise<Block[]> {
  const files = unzipSync(data);
  const dec = new TextDecoder();
  const read = (p: string) => (files[p] ? dec.decode(files[p]) : "");
  const xml = (s: string) =>
    new DOMParser().parseFromString(s, "application/xml");
  const container = xml(read("META-INF/container.xml"));
  const opfPath = container
    .getElementsByTagName("rootfile")[0]
    ?.getAttribute("full-path");
  if (!opfPath) throw new PressError("errRead");
  const dir = opfPath.includes("/")
    ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1)
    : "";
  const opf = xml(read(opfPath));
  const manifest = new Map<string, string>();
  for (const it of opf.getElementsByTagName("item"))
    manifest.set(it.getAttribute("id") || "", it.getAttribute("href") || "");

  const join = (base: string, rel: string) => {
    const parts = (base + rel).split("/");
    const outp: string[] = [];
    for (const p of parts) {
      if (p === "..") outp.pop();
      else if (p !== ".") outp.push(p);
    }
    return decodeURIComponent(outp.join("/"));
  };

  const blocks: Block[] = [];
  for (const ref of opf.getElementsByTagName("itemref")) {
    const href = manifest.get(ref.getAttribute("idref") || "");
    if (!href) continue;
    const path = join(dir, href);
    const text = read(path);
    if (!text) continue;
    const here = path.includes("/")
      ? path.slice(0, path.lastIndexOf("/") + 1)
      : "";
    const page = new DOMParser().parseFromString(text, "text/html");
    const chapter = await fromHtml(
      page.body,
      src => files[join(here, src.split("#")[0])] || null
    );
    if (chapter.length) {
      if (blocks.length) blocks.push({ t: "page" });
      blocks.push(...chapter);
    }
  }
  return blocks;
}
