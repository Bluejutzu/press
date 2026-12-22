import { lang } from "../i18n";
import {
  PressError,
  bundle,
  bytes,
  canvasBlob,
  checkAbort,
  out,
  type Block,
  type Ctx,
  type Out,
} from "./core";
import { encode } from "./image";
import { openPdf, pdfBlocks, renderPage } from "./pdf";

export async function readDoc(
  ctx: Pick<Ctx, "file" | "src" | "progress">
): Promise<Block[]> {
  const { file, src } = ctx;
  const r = await import("./read");
  switch (src.fmt) {
    case "PDF": {
      const pdf = await openPdf(await bytes(file));
      const blocks = await pdfBlocks(pdf, n =>
        ctx.progress(0.1 + (0.5 * n) / pdf.numPages)
      );
      await pdf.loadingTask.destroy();
      return blocks;
    }
    case "DOCX":
      return r.fromDocx(await bytes(file));
    case "ODT":
      return r.fromOdt(await bytes(file));
    case "EPUB":
      return r.fromEpub(await bytes(file));
    case "HTML":
      return r.fromHtml(r.parseHtml(await file.text()));
    case "MD":
      return r.fromMd(await file.text());
    case "TXT":
      return r.fromTxt(await file.text());
  }
  throw new PressError("errRead");
}

export async function writeDoc(
  blocks: Block[],
  ctx: Ctx,
  fmt = ctx.fmt
): Promise<BlobPart | Uint8Array> {
  if (!blocks.length) throw new PressError("errEmpty");
  const w = await import("./write");
  switch (fmt) {
    case "PDF":
      return (await import("./pdfwrite")).toPdf(blocks, ctx.base);
    case "DOCX":
      return w.toDocx(blocks, ctx.base);
    case "ODT":
      return w.toOdt(blocks);
    case "EPUB":
      return w.toEpub(blocks, ctx.base, lang);
    case "HTML":
      return w.toHtml(blocks, ctx.base);
    case "MD":
      return w.toMd(blocks);
    case "TXT":
      return "\ufeff" + w.toTxt(blocks);
  }
  throw new PressError("failed");
}

export async function blocksTo(blocks: Block[], ctx: Ctx): Promise<Out> {
  ctx.progress(0.7);
  if (ctx.cat === "image")
    return pagesToImages(await writeDoc(blocks, ctx, "PDF"), ctx);
  return out(await writeDoc(blocks, ctx), ctx);
}

// pages of a pdf as pictures, zipped when there is more than one
async function pagesToImages(
  pdfData: BlobPart | Uint8Array,
  ctx: Ctx
): Promise<Out> {
  const data =
    pdfData instanceof Uint8Array
      ? pdfData
      : await bytes(new Blob([pdfData as BlobPart]));
  const pdf = await openPdf(data);
  const files: { name: string; data: Uint8Array }[] = [];
  const pad = String(pdf.numPages).length;
  for (let n = 1; n <= pdf.numPages; n++) {
    checkAbort(ctx.signal);
    const canvas = await renderPage(pdf, n, { scale: 150 / 72 });
    const blob =
      ctx.fmt === "PNG"
        ? await canvasBlob(canvas, "image/png")
        : await encode(canvas, ctx.fmt);
    files.push({
      name: `${ctx.base}-${String(n).padStart(pad, "0")}.${ctx.fmt.toLowerCase()}`,
      data: await bytes(blob),
    });
    ctx.progress(0.2 + (0.8 * n) / pdf.numPages);
  }
  await pdf.loadingTask.destroy();
  if (files.length === 1) return out(files[0].data, ctx);
  return bundle(files, ctx, "pages");
}

export async function docTo(ctx: Ctx): Promise<Out> {
  ctx.progress(0.05);
  if (ctx.src.fmt === "PDF" && ctx.cat === "image")
    return pagesToImages(await bytes(ctx.file), ctx);
  const blocks = await readDoc(ctx);
  checkAbort(ctx.signal);
  return blocksTo(blocks, ctx);
}
