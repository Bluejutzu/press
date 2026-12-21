import coreURL from "@ffmpeg/core?url";
import wasmURL from "@ffmpeg/core/wasm?url";
import { FFFSType, FFmpeg } from "@ffmpeg/ffmpeg";

import { errInfo, log, scrub } from "../log";
import { PressError, out, type Ctx, type Out } from "./core";
import { decode, encode } from "./image";

let inst: FFmpeg | null = null;
let loading: Promise<FFmpeg> | null = null;
let n = 0;

function ffmpeg() {
  if (inst) return Promise.resolve(inst);
  return (loading ??= (async () => {
    const f = new FFmpeg();
    const start = performance.now();
    try {
      await f.load({ coreURL, wasmURL });
    } catch (e) {
      loading = null;
      log("ffmpeg.load.fail", errInfo(e), "error");
      throw e;
    }
    log("ffmpeg.load", { ms: Math.round(performance.now() - start) });
    inst = f;
    return f;
  })());
}

const EVEN = "scale=trunc(iw/2)*2:trunc(ih/2)*2";
const H264 = [
  "-c:v",
  "libx264",
  "-preset",
  "veryfast",
  "-crf",
  "23",
  "-pix_fmt",
  "yuv420p",
  "-vf",
  EVEN,
];

const AUDIO: Record<string, string[]> = {
  MP3: ["-c:a", "libmp3lame", "-q:a", "2"],
  WAV: ["-c:a", "pcm_s16le"],
  FLAC: ["-c:a", "flac"],
  M4A: ["-c:a", "aac", "-b:a", "192k"],
  OGG: ["-c:a", "libvorbis", "-q:a", "5"],
  OPUS: ["-c:a", "libopus", "-b:a", "128k"],
};

const VIDEO: Record<string, string[]> = {
  MP4: [...H264, "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart"],
  MOV: [...H264, "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart"],
  MKV: [...H264, "-c:a", "aac", "-b:a", "160k"],
  WEBM: [
    "-c:v",
    "libvpx",
    "-crf",
    "10",
    "-b:v",
    "2M",
    "-deadline",
    "realtime",
    "-cpu-used",
    "8",
    "-vf",
    EVEN,
    "-c:a",
    "libopus",
    "-b:a",
    "128k",
  ],
};

const GIF = [
  "-t",
  "20",
  "-vf",
  "fps=12,scale='min(720,iw)':-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
  "-loop",
  "0",
];

// same codecs in a new box is near instant, so try that before re-encoding
const REMUX = new Set(["MP4", "MOV", "MKV"]);

function plan(ctx: Ctx): { ext: string; tries: string[][] } {
  const { src, cat, fmt } = ctx;
  if (cat === "audio")
    return { ext: fmt.toLowerCase(), tries: [["-vn", ...AUDIO[fmt]]] };
  if (cat === "image") {
    if (fmt === "GIF") return { ext: "gif", tries: [GIF] };
    return { ext: "png", tries: [["-vf", "thumbnail", "-frames:v", "1"]] };
  }
  const tries: string[][] = [];
  if (REMUX.has(src.fmt) && REMUX.has(fmt))
    tries.push([
      "-map",
      "0:v?",
      "-map",
      "0:a?",
      "-c",
      "copy",
      ...(fmt === "MKV" ? [] : ["-movflags", "+faststart"]),
    ]);
  tries.push(VIDEO[fmt]);
  return { ext: fmt.toLowerCase(), tries };
}

export async function mediaTo(ctx: Ctx): Promise<Out> {
  ctx.status("loadingTools");
  const ff = await ffmpeg();
  ctx.status(null);
  const id = ++n;
  const dir = `/in${id}`;
  const { ext, tries } = plan(ctx);
  const outPath = `/out${id}.${ext}`;
  const logs: string[] = [];
  // the container ffmpeg detected, e.g. "mov,mp4,m4a" or "png_pipe"
  let input = "";
  const onLog = ({ message }: { message: string }) => {
    input ||= /Input #0, ([^,]+(?:,[^,\s]+)*), from/.exec(message)?.[1] || "";
    logs.push(message);
    if (logs.length > 40) logs.shift();
  };
  const onProgress = ({ progress }: { progress: number }) => {
    if (progress >= 0 && progress <= 1) ctx.progress(progress);
  };
  const abort = () => {
    ff.terminate();
    inst = null;
    loading = null;
  };
  ctx.signal.addEventListener("abort", abort);
  ff.on("log", onLog);
  ff.on("progress", onProgress);
  await ff.createDir(dir);
  await ff.mount(FFFSType.WORKERFS, { files: [ctx.file] }, dir);
  try {
    let ok = false;
    for (const [i, args] of tries.entries()) {
      const start = performance.now();
      const code = await ff.exec([
        "-hide_banner",
        "-y",
        "-i",
        `${dir}/${ctx.file.name}`,
        ...args,
        outPath,
      ]);
      log("ffmpeg.exec", {
        trace: ctx.trace,
        attempt: i + 1,
        of: tries.length,
        mode: args.includes("copy") ? "copy" : "encode",
        code,
        ms: Math.round(performance.now() - start),
      });
      if (code === 0) {
        ok = true;
        break;
      }
      ctx.progress(0);
    }
    if (!ok) {
      log(
        "ffmpeg.fail",
        {
          trace: ctx.trace,
          input,
          tail: logs.slice(-12).map(l => scrub(l, [ctx.file.name])),
        },
        "warn"
      );
      const silent =
        ctx.cat === "audio" &&
        logs.some(l =>
          /does not contain any stream|matches no streams/i.test(l)
        );
      // a picture renamed to .mp4 opens as an image, so "no sound" would be misleading
      const fake =
        ctx.src.cat !== "image" && /(^|,)(image2|\w+_pipe)(,|$)/.test(input);
      throw new PressError(
        fake
          ? ctx.src.cat === "video"
            ? "errNotVideo"
            : "errNotAudio"
          : silent
            ? "errNoAudio"
            : "errMedia"
      );
    }
    const data = (await ff.readFile(outPath)) as Uint8Array;
    await ff.deleteFile(outPath).catch(() => {});
    if (ctx.cat === "image" && ctx.fmt !== "GIF" && ctx.fmt !== "PNG") {
      const c = await decode(
        new Blob([data as BlobPart], { type: "image/png" }),
        "PNG"
      );
      return out(await encode(c, ctx.fmt), ctx);
    }
    return out(data, ctx);
  } catch (e) {
    if (ctx.signal.aborted) throw new DOMException("Aborted", "AbortError");
    throw e;
  } finally {
    ctx.signal.removeEventListener("abort", abort);
    if (inst === ff) {
      ff.off("log", onLog);
      ff.off("progress", onProgress);
      await ff.unmount(dir).catch(() => {});
      await ff.deleteDir(dir).catch(() => {});
    }
  }
}
