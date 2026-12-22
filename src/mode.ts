import {
  CATS,
  can,
  defaultTarget,
  type Cat,
  type Src,
  type Target,
} from "./formats";

export type Mode = "office" | "all";
export const MODES: Mode[] = ["office", "all"];

export type Group = { id: Exclude<Cat, "other">; formats: string[] };

// what paperwork usually needs, most used first. Everything else is one click away
const OFFICE: Group[] = [
  { id: "doc", formats: ["PDF", "DOCX", "ODT", "TXT"] },
  { id: "sheet", formats: ["XLSX", "ODS", "CSV"] },
  { id: "archive", formats: ["ZIP", "TAR"] },
  { id: "image", formats: ["PNG", "JPG"] },
];

const OFFICE_DEFAULT: Partial<Record<Cat, Target>> = {
  image: "doc:PDF",
  data: "sheet:XLSX",
  audio: "archive:ZIP",
  video: "archive:ZIP",
};

function stored(): Mode {
  try {
    if (localStorage.getItem("press.mode") === "all") return "all";
  } catch {}
  return "office";
}

export let mode: Mode = stored();
const listeners = new Set<() => void>();

export function setMode(m: Mode) {
  if (m === mode) return;
  mode = m;
  try {
    localStorage.setItem("press.mode", m);
  } catch {}
  listeners.forEach(fn => fn());
}

export function onMode(fn: () => void) {
  listeners.add(fn);
}

export const groups = (): Group[] => (mode === "office" ? OFFICE : CATS);

export function startTarget(src: Src): Target {
  const pick = mode === "office" && OFFICE_DEFAULT[src.cat];
  if (pick) {
    const [cat, fmt] = pick.split(":") as [Cat, string];
    if (can(src, cat, fmt) === true) return pick;
  }
  return defaultTarget(src);
}
