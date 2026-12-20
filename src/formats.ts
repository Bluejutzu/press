import { has, t, type Key } from "./i18n";

export type Cat =
  | "doc"
  | "sheet"
  | "image"
  | "audio"
  | "video"
  | "archive"
  | "data"
  | "other";

export type Target = `${Cat}:${string}`;

export type Src = { cat: Cat; fmt: string };

export const CATS: { id: Exclude<Cat, "other">; formats: string[] }[] = [
  { id: "doc", formats: ["PDF", "DOCX", "ODT", "EPUB", "HTML", "MD", "TXT"] },
  { id: "sheet", formats: ["XLSX", "ODS", "CSV"] },
  {
    id: "image",
    formats: ["PNG", "JPG", "WEBP", "AVIF", "GIF", "ICO", "TIFF", "BMP"],
  },
  { id: "audio", formats: ["MP3", "WAV", "FLAC", "M4A", "OGG", "OPUS"] },
  { id: "video", formats: ["MP4", "WEBM", "MOV", "MKV"] },
  { id: "archive", formats: ["ZIP", "TAR"] },
  { id: "data", formats: ["JSON", "YAML", "XML", "TOML"] },
];

// extension -> [category, canonical format]
const EXT: Record<string, [Cat, string]> = {
  pdf: ["doc", "PDF"],
  docx: ["doc", "DOCX"],
  odt: ["doc", "ODT"],
  epub: ["doc", "EPUB"],
  html: ["doc", "HTML"],
  htm: ["doc", "HTML"],
  xhtml: ["doc", "HTML"],
  md: ["doc", "MD"],
  markdown: ["doc", "MD"],
  txt: ["doc", "TXT"],
  text: ["doc", "TXT"],
  xlsx: ["sheet", "XLSX"],
  xlsm: ["sheet", "XLSX"],
  xls: ["sheet", "XLS"],
  ods: ["sheet", "ODS"],
  csv: ["sheet", "CSV"],
  tsv: ["sheet", "TSV"],
  png: ["image", "PNG"],
  jpg: ["image", "JPG"],
  jpeg: ["image", "JPG"],
  jfif: ["image", "JPG"],
  webp: ["image", "WEBP"],
  avif: ["image", "AVIF"],
  gif: ["image", "GIF"],
  ico: ["image", "ICO"],
  tif: ["image", "TIFF"],
  tiff: ["image", "TIFF"],
  bmp: ["image", "BMP"],
  svg: ["image", "SVG"],
  heic: ["image", "HEIC"],
  heif: ["image", "HEIC"],
  mp3: ["audio", "MP3"],
  wav: ["audio", "WAV"],
  flac: ["audio", "FLAC"],
  m4a: ["audio", "M4A"],
  aac: ["audio", "AAC"],
  ogg: ["audio", "OGG"],
  oga: ["audio", "OGG"],
  opus: ["audio", "OPUS"],
  wma: ["audio", "WMA"],
  aiff: ["audio", "AIFF"],
  aif: ["audio", "AIFF"],
  mp4: ["video", "MP4"],
  m4v: ["video", "MP4"],
  webm: ["video", "WEBM"],
  mov: ["video", "MOV"],
  mkv: ["video", "MKV"],
  avi: ["video", "AVI"],
  wmv: ["video", "WMV"],
  mpg: ["video", "MPEG"],
  mpeg: ["video", "MPEG"],
  "3gp": ["video", "3GP"],
  zip: ["archive", "ZIP"],
  tar: ["archive", "TAR"],
  tgz: ["archive", "TGZ"],
  gz: ["archive", "GZ"],
  "7z": ["archive", "7Z"],
  rar: ["archive", "RAR"],
  json: ["data", "JSON"],
  yaml: ["data", "YAML"],
  yml: ["data", "YAML"],
  xml: ["data", "XML"],
  toml: ["data", "TOML"],
};

const SEALED = new Set(["7Z", "RAR"]);

const ALLOW: Record<Cat, Partial<Record<Cat, string[] | "*">>> = {
  doc: { doc: "*", image: ["PNG", "JPG", "WEBP"], archive: "*" },
  sheet: { sheet: "*", doc: "*", data: ["JSON", "YAML", "XML"], archive: "*" },
  image: { image: "*", doc: ["PDF"], archive: "*" },
  audio: { audio: "*", archive: "*" },
  video: {
    video: "*",
    audio: "*",
    image: ["GIF", "PNG", "JPG", "WEBP"],
    archive: "*",
  },
  archive: { archive: "*" },
  data: { data: "*", sheet: "*", archive: "*" },
  other: { archive: "*" },
};

const DEFAULT: Record<Cat, Target> = {
  doc: "doc:PDF",
  sheet: "doc:PDF",
  image: "image:JPG",
  audio: "audio:MP3",
  video: "video:MP4",
  archive: "archive:ZIP",
  data: "data:JSON",
  other: "archive:ZIP",
};

const FALLBACK: Partial<Record<Cat, Target>> = {
  doc: "doc:DOCX",
  image: "image:PNG",
  audio: "audio:WAV",
  video: "audio:MP3",
  archive: "archive:TAR",
  data: "data:YAML",
};

export const MIME: Record<string, string> = {
  PDF: "application/pdf",
  DOCX: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ODT: "application/vnd.oasis.opendocument.text",
  EPUB: "application/epub+zip",
  HTML: "text/html",
  MD: "text/markdown",
  TXT: "text/plain",
  XLSX: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ODS: "application/vnd.oasis.opendocument.spreadsheet",
  CSV: "text/csv",
  PNG: "image/png",
  JPG: "image/jpeg",
  WEBP: "image/webp",
  AVIF: "image/avif",
  GIF: "image/gif",
  ICO: "image/x-icon",
  TIFF: "image/tiff",
  BMP: "image/bmp",
  MP3: "audio/mpeg",
  WAV: "audio/wav",
  FLAC: "audio/flac",
  M4A: "audio/mp4",
  OGG: "audio/ogg",
  OPUS: "audio/ogg",
  MP4: "video/mp4",
  WEBM: "video/webm",
  MOV: "video/quicktime",
  MKV: "video/x-matroska",
  ZIP: "application/zip",
  TAR: "application/x-tar",
  JSON: "application/json",
  YAML: "application/yaml",
  XML: "application/xml",
  TOML: "application/toml",
};

let avifOk: boolean | null = null;

// canvas can only write AVIF in some browsers, so check once at startup
export async function probeAvif() {
  const c = document.createElement("canvas");
  c.width = c.height = 2;
  const blob = await new Promise<Blob | null>(r =>
    c.toBlob(r, "image/avif", 0.5)
  );
  avifOk = !!blob && blob.type === "image/avif";
}

export function srcOf(name: string): Src {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  const hit = EXT[ext];
  if (hit) return { cat: hit[0], fmt: hit[1] };
  return { cat: "other", fmt: ext ? ext.toUpperCase().slice(0, 5) : "FILE" };
}

export function why(src: Cat, cat: Cat) {
  const key = `why_${src}:${cat}`;
  if (has(key)) return t(key);
  if (src === "archive") return t("why_archive");
  if (src === "other") return t("why_other");
  return t("whyGeneric", {
    a: t(`a_${src}` as Key),
    b: t(`b_${cat}` as Key),
  });
}

// true when it works, otherwise a short reason to show
export function can(src: Src, cat: Cat, fmt: string): true | string {
  if (SEALED.has(src.fmt)) return t("why_sealed", { fmt: src.fmt });
  const ok = ALLOW[src.cat][cat];
  const gifToVideo = src.fmt === "GIF" && cat === "video";
  if (!ok && !gifToVideo) return why(src.cat, cat);
  if (Array.isArray(ok) && !ok.includes(fmt)) {
    if (src.cat === "sheet" && fmt === "TOML") return t("why_tomlRows");
    return t("notFrom", { fmt: src.fmt });
  }
  if (cat === "image" && fmt === "AVIF" && avifOk === false)
    return t("why_avif");
  if (src.fmt === fmt) return t("already", { fmt });
  return true;
}

export function canCat(src: Src, cat: Cat) {
  const c = CATS.find(c => c.id === cat);
  return !!c && c.formats.some(f => can(src, cat, f) === true);
}

export function note(src: Src, cat: Cat, fmt: string): string {
  if (src.fmt === "PDF" && cat === "doc") return t("noteTextOnly");
  if (src.cat === "doc" && cat === "image") return t("notePerPage");
  if (src.cat === "video" && cat === "image")
    return fmt === "GIF" ? t("noteGif") : t("noteStill");
  return "";
}

export function defaultTarget(src: Src): Target {
  const pick = DEFAULT[src.cat];
  const [c, f] = split(pick);
  if (can(src, c, f) === true) return pick;
  const alt = FALLBACK[src.cat];
  if (alt && can(src, ...split(alt)) === true) return alt;
  for (const cat of CATS)
    for (const f of cat.formats)
      if (can(src, cat.id, f) === true) return `${cat.id}:${f}`;
  return "archive:ZIP";
}

export function split(target: Target): [Cat, string] {
  const i = target.indexOf(":");
  return [target.slice(0, i) as Cat, target.slice(i + 1)];
}

export function mimeCat(type: string): Cat {
  if (!type) return "other";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("audio/")) return "audio";
  if (type.startsWith("video/")) return "video";
  if (/sheet|excel|csv/.test(type)) return "sheet";
  if (/pdf|word|text|rtf|epub|opendocument\.text/.test(type)) return "doc";
  if (/zip|tar|7z|compressed|rar|gzip/.test(type)) return "archive";
  if (/json|xml|yaml|toml/.test(type)) return "data";
  return "other";
}
