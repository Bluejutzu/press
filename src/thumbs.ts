import type { Src } from "./formats";

const SIZE = 240;
let chain: Promise<unknown> = Promise.resolve();

// one at a time, so dropping fifty photos doesn't freeze the page
function queue<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => {});
  return next;
}

function toUrl(c: HTMLCanvasElement) {
  return new Promise<string | null>(res =>
    c.toBlob(b => res(b ? URL.createObjectURL(b) : null), "image/webp", 0.82)
  );
}

function videoFrame(file: Blob) {
  return new Promise<HTMLCanvasElement | null>(res => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "metadata";
    v.playsInline = true;
    const done = (c: HTMLCanvasElement | null) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      v.removeAttribute("src");
      v.load();
      res(c);
    };
    const timer = setTimeout(() => done(null), 6000);
    v.onloadedmetadata = () => {
      v.currentTime = Math.min(1, (v.duration || 0) * 0.1);
    };
    v.onseeked = () => {
      if (!v.videoWidth) return done(null);
      const k = Math.min(1, SIZE / Math.max(v.videoWidth, v.videoHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(v.videoWidth * k);
      c.height = Math.round(v.videoHeight * k);
      c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
      done(c);
    };
    v.onerror = () => done(null);
    v.src = url;
  });
}

export function thumbFor(file: Blob, src: Src): Promise<string | null> {
  if (src.cat === "image")
    return queue(async () => {
      const { thumbCanvas } = await import("./convert/image");
      return toUrl(await thumbCanvas(file, src.fmt, SIZE));
    }).catch(() => null);
  if (src.fmt === "PDF")
    return queue(async () => {
      const { openPdf, renderPage } = await import("./convert/pdf");
      const doc = await openPdf(new Uint8Array(await file.arrayBuffer()));
      try {
        return toUrl(await renderPage(doc, 1, { width: SIZE }));
      } finally {
        void doc.loadingTask.destroy();
      }
    }).catch(() => null);
  if (src.cat === "video")
    return queue(async () => {
      const c = await videoFrame(file);
      return c ? toUrl(c) : null;
    }).catch(() => null);
  return Promise.resolve(null);
}
