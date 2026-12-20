// debug log for every action: formats, sizes, timings and errors, never file names.
// everything goes to the console, and the last few hundred are kept for `press.logs()`

type Data = Record<string, unknown>;
type Line = { at: string; t: number; ev: string } & Data;

const KEEP = 400;
const lines: Line[] = [];
const t0 = performance.now();

export function log(
  ev: string,
  data: Data = {},
  level: "info" | "warn" | "error" = "info"
) {
  const line: Line = {
    at: new Date().toISOString(),
    t: Math.round(performance.now() - t0),
    ev,
    ...data,
  };
  lines.push(line);
  if (lines.length > KEEP) lines.shift();
  console[level](
    `%cpress%c ${ev}`,
    "color:#2b6cd4;font-weight:600",
    "color:inherit",
    data
  );
}

let seq = 0;
// short id that ties every line of one conversion together
export const trace = () =>
  `${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// swaps any of the given names (and file paths) out of a message before it gets logged
export function scrub(text: string, names: string[] = []) {
  let s = text;
  for (const n of names) if (n) s = s.split(n).join("<file>");
  return s.replace(/\/in\d+\/[^\s'"]+/g, "<file>").slice(0, 400);
}

export function errInfo(e: unknown, names: string[] = []) {
  const err = e as {
    name?: string;
    key?: string;
    message?: string;
    stack?: string;
  };
  return {
    error: err?.name || typeof e,
    key: err?.key,
    message: err?.message ? scrub(err.message, names) : undefined,
    stack:
      err?.stack && !err.key
        ? scrub(err.stack.split("\n").slice(1, 5).join("\n"), names)
        : undefined,
  };
}

export const ext = (name: string) => {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
};

(window as unknown as { press: object }).press = {
  logs: () => lines.slice(),
  copyLogs: () => navigator.clipboard.writeText(JSON.stringify(lines, null, 1)),
};
