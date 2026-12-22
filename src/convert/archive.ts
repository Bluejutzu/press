import { gunzipSync, unzipSync, zipSync } from "fflate";

import type { Src } from "../formats";
import { PressError, bytes, checkAbort, out, type Ctx, type Out } from "./core";

const enc = new TextEncoder();
const dec = new TextDecoder();

function cstr(b: Uint8Array, start: number, len: number) {
  const s = b.subarray(start, start + len);
  const end = s.indexOf(0);
  return dec.decode(end >= 0 ? s.subarray(0, end) : s);
}

function readTar(b: Uint8Array) {
  const files: Record<string, Uint8Array> = {};
  let pos = 0;
  let longName: string | null = null;
  let paxPath: string | null = null;
  while (pos + 512 <= b.length) {
    const head = b.subarray(pos, pos + 512);
    if (head.every(x => x === 0)) break;
    const size = parseInt(cstr(head, 124, 12).trim() || "0", 8);
    const type = String.fromCharCode(head[156] || 48);
    let name = cstr(head, 0, 100);
    if (cstr(head, 257, 6).startsWith("ustar")) {
      const prefix = cstr(head, 345, 155);
      if (prefix) name = prefix + "/" + name;
    }
    const data = b.subarray(pos + 512, pos + 512 + size);
    if (type === "L") longName = cstr(data, 0, data.length);
    else if (type === "x") {
      const m = /\d+ path=([^\n]*)\n/.exec(dec.decode(data));
      if (m) paxPath = m[1];
    } else if (type === "0" || type === "7") {
      files[paxPath ?? longName ?? name] = data.slice();
      longName = paxPath = null;
    } else longName = paxPath = null;
    pos += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

function octal(n: number, len: number) {
  return n.toString(8).padStart(len - 1, "0") + "\0";
}

function writeTar(files: Record<string, Uint8Array>) {
  const parts: Uint8Array[] = [];
  const mtime = Math.floor(Date.now() / 1000);
  for (const [path, data] of Object.entries(files)) {
    const head = new Uint8Array(512);
    let name = enc.encode(path);
    let prefix = new Uint8Array();
    // ustar fits long paths by splitting them at a slash
    if (name.length > 100) {
      const cut = path.lastIndexOf("/", 155);
      if (cut > 0) {
        prefix = enc.encode(path.slice(0, cut));
        name = enc.encode(path.slice(cut + 1));
      }
      name = name.subarray(0, 100);
      prefix = prefix.subarray(0, 155);
    }
    head.set(name, 0);
    head.set(enc.encode(octal(0o644, 8)), 100);
    head.set(enc.encode(octal(0, 8)), 108);
    head.set(enc.encode(octal(0, 8)), 116);
    head.set(enc.encode(octal(data.length, 12)), 124);
    head.set(enc.encode(octal(mtime, 12)), 136);
    head.fill(32, 148, 156);
    head[156] = 48;
    head.set(enc.encode("ustar\0"), 257);
    head.set(enc.encode("00"), 263);
    head.set(prefix, 345);
    const sum = head.reduce((a, x) => a + x, 0);
    head.set(enc.encode(sum.toString(8).padStart(6, "0") + "\0 "), 148);
    parts.push(head, data);
    const padding = (512 - (data.length % 512)) % 512;
    if (padding) parts.push(new Uint8Array(padding));
  }
  parts.push(new Uint8Array(1024));
  const total = parts.reduce((a, p) => a + p.length, 0);
  const outp = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    outp.set(p, pos);
    pos += p.length;
  }
  return outp;
}

async function entries(
  ctx: Pick<Ctx, "file" | "src">
): Promise<Record<string, Uint8Array>> {
  const b = await bytes(ctx.file);
  switch (ctx.src.fmt) {
    case "ZIP": {
      const all = unzipSync(b);
      return Object.fromEntries(
        Object.entries(all).filter(([k]) => !k.endsWith("/"))
      );
    }
    case "TAR":
      return readTar(b);
    case "TGZ":
      return readTar(gunzipSync(b));
    case "GZ": {
      const inner = gunzipSync(b);
      if (cstr(inner, 257, 5) === "ustar") return readTar(inner);
      return { [ctx.file.name.replace(/\.gz$/i, "")]: inner };
    }
  }
  throw new PressError("errRead");
}

// what's inside, unpacking a file only once someone asks for it
export async function listArchive(file: File, src: Src) {
  if (src.fmt !== "ZIP")
    return Object.entries(await entries({ file, src })).map(([name, data]) => ({
      name,
      size: data.length,
      load: async () => new Blob([data as BlobPart]),
    }));
  const b = await bytes(file);
  const found: { name: string; size: number; load(): Promise<Blob> }[] = [];
  unzipSync(b, {
    filter: f => {
      if (!f.name.endsWith("/"))
        found.push({
          name: f.name,
          size: f.originalSize,
          load: async () => {
            const got = unzipSync(b, { filter: g => g.name === f.name });
            return new Blob([got[f.name] as BlobPart]);
          },
        });
      return false;
    },
  });
  return found;
}

// many files into one zip, untouched. Twins get a number so none is lost
export async function packAll(files: File[], ctx: Ctx): Promise<Out> {
  const all: Record<string, Uint8Array> = Object.create(null);
  const taken = new Set<string>();
  for (const [i, f] of files.entries()) {
    const dot = f.name.lastIndexOf(".");
    const stem = dot > 0 ? f.name.slice(0, dot) : f.name;
    const ext = dot > 0 ? f.name.slice(dot) : "";
    let name = f.name;
    // Windows treats A.pdf and a.pdf as the same file
    for (let n = 2; taken.has(name.toLowerCase()); n++)
      name = `${stem} (${n})${ext}`;
    taken.add(name.toLowerCase());
    all[name] = await bytes(f);
    checkAbort(ctx.signal);
    ctx.progress((0.6 * (i + 1)) / files.length);
  }
  return {
    ...out(zipSync(all, { level: 6 }), ctx),
    count: files.length,
    countKind: "files",
  };
}

export async function archiveTo(ctx: Ctx): Promise<Out> {
  ctx.progress(0.1);
  const files =
    ctx.src.cat === "archive"
      ? await entries(ctx)
      : { [ctx.file.name]: await bytes(ctx.file) };
  ctx.progress(0.5);
  if (!Object.keys(files).length) throw new PressError("errEmpty");
  return out(
    ctx.fmt === "TAR" ? writeTar(files) : zipSync(files, { level: 6 }),
    ctx
  );
}
