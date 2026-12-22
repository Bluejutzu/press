import { zipSync } from "fflate";

import { MIME, type Cat, type Src } from "../formats";
import type { Key } from "../i18n";

export type Out = {
  blob: Blob;
  name: string;
  fmt: string;
  // set when several outputs were bundled into one zip
  count?: number;
  countKind?: "pages" | "sheets" | "files";
};

export type Ctx = {
  file: File;
  src: Src;
  cat: Cat;
  fmt: string;
  base: string;
  signal: AbortSignal;
  trace?: string;
  progress(p: number): void;
  status(key: Key | null): void;
};

export class PressError extends Error {
  constructor(public key: Key) {
    super(key);
  }
}

export type Run = {
  text: string;
  b?: boolean;
  i?: boolean;
  code?: boolean;
  href?: string;
};

export type Img = {
  data: Uint8Array;
  mime: "image/png" | "image/jpeg";
  w: number;
  h: number;
};

export type Block =
  | { t: "h"; level: number; runs: Run[] }
  | { t: "p"; runs: Run[] }
  | { t: "li"; ordered: boolean; depth: number; runs: Run[] }
  | { t: "quote"; runs: Run[] }
  | { t: "code"; text: string; lang?: string }
  | { t: "img"; img: Img }
  | { t: "table"; rows: string[][]; head: boolean }
  | { t: "hr" }
  | { t: "page" };

export function extOf(fmt: string) {
  return fmt.toLowerCase();
}

export function out(data: BlobPart | Uint8Array, ctx: Ctx, fmt = ctx.fmt): Out {
  const blob =
    data instanceof Blob && data.type
      ? data
      : new Blob([data as BlobPart], {
          type: MIME[fmt] || "application/octet-stream",
        });
  return { blob, name: `${ctx.base}.${extOf(fmt)}`, fmt };
}

// several files become one zip, named after the source
export function bundle(
  files: { name: string; data: Uint8Array }[],
  ctx: Ctx,
  kind: "pages" | "sheets"
): Out {
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) entries[f.name] = f.data;
  const zip = zipSync(entries, { level: 0 });
  return {
    blob: new Blob([zip as BlobPart], { type: "application/zip" }),
    name: `${ctx.base}.zip`,
    fmt: ctx.fmt,
    count: files.length,
    countKind: kind,
  };
}

// numbers list items, starting over when a list ends or switches between bullets and numbers
export function listCounter() {
  const n: number[] = [];
  const kind: boolean[] = [];
  return (b: Block) => {
    if (b.t !== "li") {
      n.length = kind.length = 0;
      return 0;
    }
    n.length = kind.length = b.depth + 1;
    if (kind[b.depth] !== b.ordered) n[b.depth] = 0;
    kind[b.depth] = b.ordered;
    return (n[b.depth] = (n[b.depth] || 0) + 1);
  };
}

export function runsText(runs: Run[]) {
  return runs.map(r => r.text).join("");
}

export function bytes(b: Blob) {
  return b.arrayBuffer().then(a => new Uint8Array(a));
}

export function canvasBlob(c: HTMLCanvasElement, type: string, q?: number) {
  return new Promise<Blob>((res, rej) =>
    c.toBlob(b => (b ? res(b) : rej(new PressError("failed"))), type, q)
  );
}

export function checkAbort(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
}
