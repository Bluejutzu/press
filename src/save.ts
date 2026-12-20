import type { Out } from "./convert";
import { MIME } from "./formats";

export type Dest = "downloads" | "ask";

type Picker = {
  showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle>;
  showDirectoryPicker?: (o: unknown) => Promise<FileSystemDirectoryHandle>;
};

const w = window as unknown as Picker;
export const canAsk =
  typeof w.showSaveFilePicker === "function" &&
  typeof w.showDirectoryPicker === "function";

export function storedDest(): Dest {
  try {
    if (canAsk && localStorage.getItem("press.dest") === "ask") return "ask";
  } catch {}
  return "downloads";
}

export function storeDest(d: Dest) {
  try {
    localStorage.setItem("press.dest", d);
  } catch {}
}

function download(o: Out) {
  const url = URL.createObjectURL(o.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = o.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function write(handle: FileSystemFileHandle, o: Out) {
  const stream = await handle.createWritable();
  await stream.write(o.blob);
  await stream.close();
}

async function freeName(dir: FileSystemDirectoryHandle, name: string) {
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let i = 0; ; i++) {
    const n = i ? `${stem} (${i})${ext}` : name;
    try {
      await dir.getFileHandle(n);
    } catch {
      return n;
    }
  }
}

// where each file ended up; the handle lets history find it again later
export type Placed = {
  out: Out;
  where: "downloads" | "file" | "folder";
  name: string;
  handle?: FileSystemFileHandle;
  dir?: string;
};

// false when the person closed the picker
export async function save(outs: Out[], dest: Dest): Promise<Placed[] | false> {
  if (!outs.length) return false;
  if (dest === "downloads" || !canAsk) {
    for (let i = 0; i < outs.length; i++) {
      download(outs[i]);
      if (i < outs.length - 1) await new Promise(r => setTimeout(r, 250));
    }
    return outs.map(out => ({ out, where: "downloads", name: out.name }));
  }
  try {
    if (outs.length === 1) {
      const o = outs[0];
      const ext = o.name.slice(o.name.lastIndexOf("."));
      const type = o.blob.type || MIME[o.fmt] || "application/octet-stream";
      const handle = await w.showSaveFilePicker!({
        suggestedName: o.name,
        id: "press",
        types: [
          {
            description: ext.slice(1).toUpperCase(),
            accept: { [type]: [ext] },
          },
        ],
      });
      await write(handle, o);
      return [{ out: o, where: "file", name: handle.name, handle }];
    }
    const dir = await w.showDirectoryPicker!({
      id: "press",
      mode: "readwrite",
    });
    const placed: Placed[] = [];
    for (const o of outs) {
      const handle = await dir.getFileHandle(await freeName(dir, o.name), {
        create: true,
      });
      await write(handle, o);
      placed.push({
        out: o,
        where: "folder",
        name: handle.name,
        handle,
        dir: dir.name,
      });
    }
    return placed;
  } catch (e) {
    if ((e as DOMException).name === "AbortError") return false;
    throw e;
  }
}
