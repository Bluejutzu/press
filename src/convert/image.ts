import { PressError, bytes, canvasBlob, out, type Ctx, type Out } from "./core";

type Utif = typeof import("utif2");

async function utif(): Promise<Utif> {
  const m = (await import("utif2")) as Utif & { default?: Utif };
  return m.default ?? m;
}

function canvasOf(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function ctx2d(c: HTMLCanvasElement) {
  return c.getContext("2d", { willReadFrequently: true })!;
}

function loadImg(url: string) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => res(img);
    img.onerror = () => rej(new PressError("errRead"));
    img.src = url;
  });
}

async function svgCanvas(file: Blob) {
  const text = await file.text();
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = doc.documentElement;
  let w = parseFloat(root.getAttribute("width") || "");
  let h = parseFloat(root.getAttribute("height") || "");
  const vb = (root.getAttribute("viewBox") || "").split(/[\s,]+/).map(Number);
  if ((!w || !h) && vb.length === 4 && vb[2] && vb[3]) {
    w = vb[2];
    h = vb[3];
  }
  if (!w || !h) throw new PressError("errSvg");
  // vectors have no real size, so draw them big enough to look sharp
  const k = Math.max(1, 2048 / Math.max(w, h));
  root.setAttribute("width", String(w * k));
  root.setAttribute("height", String(h * k));
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(root)], {
      type: "image/svg+xml",
    })
  );
  try {
    const img = await loadImg(url);
    const c = canvasOf(w * k, h * k);
    ctx2d(c).drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// every image format ends up on a canvas so it can be written out again
export async function decode(file: Blob, fmt: string) {
  if (fmt === "SVG") return svgCanvas(file);
  if (fmt === "HEIC") {
    const { heicTo } = await import("heic-to");
    const bmp = await heicTo({ blob: file, type: "bitmap" });
    const c = canvasOf(bmp.width, bmp.height);
    ctx2d(c).drawImage(bmp, 0, 0);
    bmp.close();
    return c;
  }
  if (fmt === "TIFF") {
    const U = await utif();
    const buf = await file.arrayBuffer();
    const ifds = U.decode(buf);
    if (!ifds.length) throw new PressError("errRead");
    U.decodeImage(buf, ifds[0]);
    const rgba = U.toRGBA8(ifds[0]);
    const c = canvasOf(ifds[0].width, ifds[0].height);
    ctx2d(c).putImageData(
      new ImageData(new Uint8ClampedArray(rgba), c.width, c.height),
      0,
      0
    );
    return c;
  }
  try {
    const bmp = await createImageBitmap(file);
    const c = canvasOf(bmp.width, bmp.height);
    ctx2d(c).drawImage(bmp, 0, 0);
    bmp.close();
    return c;
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImg(url);
      const c = canvasOf(img.naturalWidth, img.naturalHeight);
      ctx2d(c).drawImage(img, 0, 0);
      return c;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function flatten(src: HTMLCanvasElement) {
  const c = canvasOf(src.width, src.height);
  const g = ctx2d(c);
  g.fillStyle = "#FFFFFF";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0);
  return c;
}

function fit(src: HTMLCanvasElement, max: number) {
  const k = Math.min(1, max / Math.max(src.width, src.height));
  if (k === 1) return src;
  const c = canvasOf(src.width * k, src.height * k);
  const g = ctx2d(c);
  g.imageSmoothingQuality = "high";
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

async function gif(c: HTMLCanvasElement) {
  const { GIFEncoder, quantize, applyPalette } = await import("gifenc");
  const flat = flatten(fit(c, 4096));
  const { data, width, height } = ctx2d(flat).getImageData(
    0,
    0,
    flat.width,
    flat.height
  );
  const palette = quantize(data, 256);
  const index = applyPalette(data, palette);
  const enc = GIFEncoder();
  enc.writeFrame(index, width, height, { palette });
  enc.finish();
  return enc.bytes();
}

async function ico(c: HTMLCanvasElement) {
  const max = Math.max(c.width, c.height);
  const sizes = [16, 24, 32, 48, 64, 128, 256].filter(
    s => s <= Math.max(16, max)
  );
  const pngs: Uint8Array[] = [];
  for (const s of sizes) {
    const sq = canvasOf(s, s);
    const g = ctx2d(sq);
    const k = s / max;
    g.imageSmoothingQuality = "high";
    g.drawImage(
      c,
      (s - c.width * k) / 2,
      (s - c.height * k) / 2,
      c.width * k,
      c.height * k
    );
    pngs.push(await bytes(await canvasBlob(sq, "image/png")));
  }
  const head = 6 + 16 * sizes.length;
  const total = head + pngs.reduce((a, p) => a + p.length, 0);
  const buf = new Uint8Array(total);
  const v = new DataView(buf.buffer);
  v.setUint16(2, 1, true);
  v.setUint16(4, sizes.length, true);
  let offset = head;
  sizes.forEach((s, i) => {
    const e = 6 + i * 16;
    buf[e] = s >= 256 ? 0 : s;
    buf[e + 1] = s >= 256 ? 0 : s;
    v.setUint16(e + 4, 1, true);
    v.setUint16(e + 6, 32, true);
    v.setUint32(e + 8, pngs[i].length, true);
    v.setUint32(e + 12, offset, true);
    buf.set(pngs[i], offset);
    offset += pngs[i].length;
  });
  return buf;
}

function bmp(c: HTMLCanvasElement) {
  const {
    data,
    width: w,
    height: h,
  } = ctx2d(flatten(c)).getImageData(0, 0, c.width, c.height);
  const row = Math.ceil((w * 3) / 4) * 4;
  const size = 54 + row * h;
  const buf = new Uint8Array(size);
  const v = new DataView(buf.buffer);
  buf[0] = 0x42;
  buf[1] = 0x4d;
  v.setUint32(2, size, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, w, true);
  v.setInt32(22, h, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  v.setUint32(34, row * h, true);
  for (let y = 0; y < h; y++) {
    const dst = 54 + (h - 1 - y) * row;
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const d = dst + x * 3;
      buf[d] = data[s + 2];
      buf[d + 1] = data[s + 1];
      buf[d + 2] = data[s];
    }
  }
  return buf;
}

export async function encode(c: HTMLCanvasElement, fmt: string): Promise<Blob> {
  switch (fmt) {
    case "PNG":
      return canvasBlob(c, "image/png");
    case "JPG":
      return canvasBlob(flatten(c), "image/jpeg", 0.92);
    case "WEBP":
      return canvasBlob(c, "image/webp", 0.9);
    case "AVIF":
      return canvasBlob(c, "image/avif", 0.8);
    case "GIF":
      return new Blob([(await gif(c)) as BlobPart], { type: "image/gif" });
    case "ICO":
      return new Blob([(await ico(c)) as BlobPart], { type: "image/x-icon" });
    case "BMP":
      return new Blob([bmp(c) as BlobPart], { type: "image/bmp" });
    case "TIFF": {
      const U = await utif();
      const { data } = ctx2d(c).getImageData(0, 0, c.width, c.height);
      return new Blob(
        [U.encodeImage(new Uint8Array(data.buffer), c.width, c.height)],
        {
          type: "image/tiff",
        }
      );
    }
  }
  throw new PressError("failed");
}

export async function imageToImage(ctx: Ctx): Promise<Out> {
  ctx.progress(0.1);
  const c = await decode(ctx.file, ctx.src.fmt);
  ctx.progress(0.6);
  return out(await encode(c, ctx.fmt), ctx);
}

const PHOTO = new Set(["JPG", "HEIC", "WEBP", "AVIF", "TIFF", "BMP"]);

export async function imageToPdf(ctx: Ctx): Promise<Out> {
  const { PDFDocument } = await import("pdf-lib");
  ctx.progress(0.1);
  const doc = await PDFDocument.create();
  let img;
  if (ctx.src.fmt === "JPG") img = await doc.embedJpg(await bytes(ctx.file));
  else if (ctx.src.fmt === "PNG")
    img = await doc.embedPng(await bytes(ctx.file));
  else {
    const c = await decode(ctx.file, ctx.src.fmt);
    img = PHOTO.has(ctx.src.fmt)
      ? await doc.embedJpg(await bytes(await encode(c, "JPG")))
      : await doc.embedPng(await bytes(await encode(c, "PNG")));
  }
  ctx.progress(0.6);
  // A4, turned to match the picture, with a small margin
  const land = img.width > img.height;
  const [pw, ph] = land ? [841.89, 595.28] : [595.28, 841.89];
  const m = 24;
  const k = Math.min((pw - m * 2) / img.width, (ph - m * 2) / img.height);
  const page = doc.addPage([pw, ph]);
  page.drawImage(img, {
    x: (pw - img.width * k) / 2,
    y: (ph - img.height * k) / 2,
    width: img.width * k,
    height: img.height * k,
  });
  doc.setTitle(ctx.base);
  return out(await doc.save(), ctx);
}

// small preview for the chips and rows
export async function thumbCanvas(file: Blob, fmt: string, max = 240) {
  return fit(await decode(file, fmt), max);
}
