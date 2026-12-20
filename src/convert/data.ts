import { PressError, out, type Ctx, type Out } from "./core";

export async function parse(text: string, fmt: string): Promise<unknown> {
  try {
    switch (fmt) {
      case "JSON":
        return JSON.parse(text.replace(/^\ufeff/, ""));
      case "YAML":
        return (await import("js-yaml")).load(text);
      case "XML": {
        const { XMLParser } = await import("fast-xml-parser");
        return new XMLParser({
          ignoreAttributes: false,
          attributeNamePrefix: "@_",
          ignoreDeclaration: true,
        }).parse(text);
      }
      case "TOML":
        return (await import("smol-toml")).parse(text);
    }
  } catch {
    throw new PressError("errRead");
  }
  throw new PressError("errRead");
}

// xml element names can't start with a digit or hold spaces
function xmlSafe(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(xmlSafe);
  if (v && typeof v === "object" && !(v instanceof Date))
    return Object.fromEntries(
      Object.entries(v).map(([k, val]) => {
        let key =
          k.startsWith("@_") || k === "#text" ? k : k.replace(/[^\w.-]/g, "_");
        if (/^[\d.-]/.test(key)) key = "_" + key;
        return [key || "_", xmlSafe(val)];
      })
    );
  return v;
}

function noNulls(v: unknown): unknown {
  if (Array.isArray(v)) return v.filter(x => x != null).map(noNulls);
  if (v && typeof v === "object" && !(v instanceof Date))
    return Object.fromEntries(
      Object.entries(v)
        .filter(([, x]) => x != null)
        .map(([k, x]) => [k, noNulls(x)])
    );
  return v;
}

export async function stringify(v: unknown, fmt: string): Promise<string> {
  switch (fmt) {
    case "JSON":
      return JSON.stringify(v, null, 2) + "\n";
    case "YAML":
      return (await import("js-yaml")).dump(v, {
        lineWidth: 100,
        noRefs: true,
      });
    case "XML": {
      const { XMLBuilder } = await import("fast-xml-parser");
      const safe = xmlSafe(v);
      const single =
        safe &&
        typeof safe === "object" &&
        !Array.isArray(safe) &&
        Object.keys(safe).filter(k => !k.startsWith("@_")).length === 1;
      const rooted = single
        ? safe
        : { root: Array.isArray(safe) ? { item: safe } : safe };
      const xml = new XMLBuilder({
        ignoreAttributes: false,
        attributeNamePrefix: "@_",
        format: true,
        indentBy: "  ",
        suppressEmptyNode: true,
      }).build(rooted);
      return `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`;
    }
    case "TOML": {
      if (!v || typeof v !== "object" || Array.isArray(v))
        throw new PressError("errToml");
      return (await import("smol-toml")).stringify(
        noNulls(v) as Record<string, unknown>
      );
    }
  }
  throw new PressError("failed");
}

type Row = Record<string, unknown>;

const isRow = (x: unknown): x is Row =>
  !!x && typeof x === "object" && !Array.isArray(x);

// find something that looks like a table somewhere in the data
function tables(
  v: unknown,
  name = "Sheet1"
): { name: string; rows: Row[] | unknown[][] }[] {
  if (Array.isArray(v)) {
    if (v.length && v.every(isRow)) return [{ name, rows: v as Row[] }];
    if (v.length && v.every(Array.isArray))
      return [{ name, rows: v as unknown[][] }];
    if (v.length) return [{ name, rows: v.map(x => ({ value: x })) }];
    return [];
  }
  if (isRow(v)) {
    const keys = Object.keys(v);
    const found = keys.flatMap(k =>
      Array.isArray(v[k]) || isRow(v[k]) ? tables(v[k], k) : []
    );
    if (found.length) return found;
    return [{ name, rows: keys.map(k => ({ key: k, value: v[k] })) }];
  }
  return [];
}

function cell(x: unknown) {
  if (x == null || typeof x !== "object" || x instanceof Date) return x;
  return JSON.stringify(x);
}

export async function dataTo(ctx: Ctx): Promise<Out> {
  ctx.progress(0.1);
  const value = await parse(await ctx.file.text(), ctx.src.fmt);
  ctx.progress(0.5);
  if (ctx.cat === "data") return out(await stringify(value, ctx.fmt), ctx);

  const { xlsx, writeBook } = await import("./sheet");
  const X = await xlsx();
  const found = tables(value).slice(0, 50);
  if (!found.length) throw new PressError("errNoTable");
  const wb = X.utils.book_new();
  const used = new Set<string>();
  for (const t of found) {
    let name = t.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet";
    while (used.has(name)) name = name.slice(0, 28) + " " + used.size;
    used.add(name);
    const ws = Array.isArray(t.rows[0])
      ? X.utils.aoa_to_sheet((t.rows as unknown[][]).map(r => r.map(cell)))
      : X.utils.json_to_sheet(
          (t.rows as Row[]).map(r =>
            Object.fromEntries(Object.entries(r).map(([k, x]) => [k, cell(x)]))
          )
        );
    X.utils.book_append_sheet(wb, ws, name);
  }
  return writeBook(wb, ctx);
}
