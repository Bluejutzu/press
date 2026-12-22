import { split, type Src, type Target } from "../formats";
import type { Key } from "../i18n";
import { PressError, type Ctx, type Out } from "./core";

export { PressError, type Out };

export function baseName(name: string) {
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  return base.replace(/\.tar$/i, "") || "file";
}

export async function convert(
  file: File,
  src: Src,
  target: Target,
  hooks: {
    progress(p: number): void;
    status(k: Key | null): void;
    signal: AbortSignal;
    trace?: string;
  },
  pack?: File[]
): Promise<Out> {
  const [cat, fmt] = split(target);
  const ctx: Ctx = { file, src, cat, fmt, base: baseName(file.name), ...hooks };
  if (pack) return (await import("./archive")).packAll(pack, ctx);
  if (cat === "archive") return (await import("./archive")).archiveTo(ctx);
  switch (src.cat) {
    case "image":
      if (cat === "image") return (await import("./image")).imageToImage(ctx);
      if (cat === "doc") return (await import("./image")).imageToPdf(ctx);
      if (cat === "video") return (await import("./media")).mediaTo(ctx);
      break;
    case "audio":
    case "video":
      return (await import("./media")).mediaTo(ctx);
    case "doc":
      return (await import("./doc")).docTo(ctx);
    case "sheet":
      return (await import("./sheet")).sheetTo(ctx);
    case "data":
      return (await import("./data")).dataTo(ctx);
  }
  throw new PressError("failed");
}

export const isMedia = (src: Src, target: Target) => {
  const [cat] = split(target);
  if (cat === "archive") return false;
  return (
    src.cat === "audio" ||
    src.cat === "video" ||
    (src.cat === "image" && cat === "video")
  );
};
