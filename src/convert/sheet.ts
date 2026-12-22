import {
  PressError,
  bundle,
  out,
  type Block,
  type Ctx,
  type Out,
} from "./core";
import { stringify } from "./data";
import { blocksTo } from "./doc";

type XLSXLib = typeof import("xlsx");
type WorkBook = import("xlsx").WorkBook;

let lib: Promise<XLSXLib> | null = null;
export const xlsx = () => (lib ??= import("xlsx"));

// `rows` stops reading early, for when only the top is needed
export async function readBook(
  ctx: Pick<Ctx, "file" | "src">,
  rows = 0
): Promise<WorkBook> {
  const X = await xlsx();
  const { file, src } = ctx;
  if (src.fmt === "CSV" || src.fmt === "TSV")
    return X.read(await file.text(), {
      type: "string",
      cellDates: true,
      sheetRows: rows,
      FS: src.fmt === "TSV" ? "\t" : undefined,
    });
  return X.read(await file.arrayBuffer(), {
    type: "array",
    cellDates: true,
    sheetRows: rows,
  });
}

export function grid(X: XLSXLib, wb: WorkBook, name: string) {
  const rows = X.utils.sheet_to_json<string[]>(wb.Sheets[name], {
    header: 1,
    raw: false,
    defval: "",
    blankrows: false,
  });
  // drop empty columns at the right edge
  let cols = 0;
  for (const r of rows)
    for (let i = r.length - 1; i >= cols; i--)
      if (String(r[i]).trim()) cols = i + 1;
  return rows
    .map(r => Array.from({ length: cols }, (_, i) => String(r[i] ?? "")))
    .filter(r => r.some(c => c.trim()));
}

function bookBlocks(X: XLSXLib, wb: WorkBook): Block[] {
  const blocks: Block[] = [];
  const names = wb.SheetNames.filter(n => grid(X, wb, n).length);
  names.forEach((name, i) => {
    if (i) blocks.push({ t: "page" });
    if (names.length > 1)
      blocks.push({ t: "h", level: 2, runs: [{ text: name }] });
    blocks.push({ t: "table", rows: grid(X, wb, name), head: true });
  });
  return blocks;
}

export function bookData(X: XLSXLib, wb: WorkBook) {
  const sheets = wb.SheetNames.map(name => ({
    name,
    rows: X.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[name], {
      defval: null,
      raw: true,
    }),
  })).filter(s => s.rows.length);
  if (sheets.length === 1) return sheets[0].rows;
  return Object.fromEntries(sheets.map(s => [s.name, s.rows]));
}

export async function writeBook(wb: WorkBook, ctx: Ctx): Promise<Out> {
  const X = await xlsx();
  if (ctx.fmt === "CSV") {
    const names = wb.SheetNames.filter(n => grid(X, wb, n).length);
    if (!names.length) throw new PressError("errEmpty");
    const csv = (n: string) =>
      new TextEncoder().encode("\ufeff" + X.utils.sheet_to_csv(wb.Sheets[n]));
    if (names.length === 1) return out(csv(names[0]), ctx);
    return bundle(
      names.map(n => ({
        name: `${ctx.base} - ${n.replace(/[\\/:*?"<>|]/g, "_")}.csv`,
        data: csv(n),
      })),
      ctx,
      "sheets"
    );
  }
  const data = X.write(wb, {
    bookType: ctx.fmt === "ODS" ? "ods" : "xlsx",
    type: "array",
    compression: true,
  });
  return out(data, ctx);
}

export async function sheetTo(ctx: Ctx): Promise<Out> {
  ctx.progress(0.1);
  const X = await xlsx();
  const wb = await readBook(ctx);
  ctx.progress(0.5);
  if (ctx.cat === "sheet") return writeBook(wb, ctx);
  if (ctx.cat === "doc") return blocksTo(bookBlocks(X, wb), ctx);
  if (ctx.cat === "data")
    return out(await stringify(bookData(X, wb), ctx.fmt), ctx);
  throw new PressError("failed");
}
