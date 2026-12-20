import { strToU8, zipSync } from "fflate";

import { listCounter, runsText, type Block, type Img, type Run } from "./core";

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function b64(data: Uint8Array) {
  let s = "";
  for (let i = 0; i < data.length; i += 0x8000)
    s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}

const ext = (img: Img) => (img.mime === "image/png" ? "png" : "jpg");

function runsHtml(runs: Run[], xhtml = false) {
  return runs
    .map(r => {
      let s = esc(r.text).replace(/\n/g, xhtml ? "<br/>" : "<br>");
      if (r.code) s = `<code>${s}</code>`;
      if (r.b) s = `<strong>${s}</strong>`;
      if (r.i) s = `<em>${s}</em>`;
      if (r.href) s = `<a href="${esc(r.href)}">${s}</a>`;
      return s;
    })
    .join("");
}

// shared by html and epub; epub needs xhtml and files for the pictures
function bodyHtml(blocks: Block[], img: (i: Img) => string, xhtml = false) {
  const outp: string[] = [];
  const stack: ("ul" | "ol")[] = [];
  const close = (to: number) => {
    while (stack.length > to) outp.push(`</li></${stack.pop()}>`);
  };
  for (const b of blocks) {
    if (b.t !== "li") close(0);
    switch (b.t) {
      case "h":
        outp.push(`<h${b.level}>${runsHtml(b.runs, xhtml)}</h${b.level}>`);
        break;
      case "p":
        outp.push(`<p>${runsHtml(b.runs, xhtml)}</p>`);
        break;
      case "li": {
        const tag = b.ordered ? "ol" : "ul";
        if (stack.length > b.depth + 1) close(b.depth + 1);
        if (stack.length === b.depth + 1 && stack[b.depth] !== tag)
          close(b.depth);
        if (stack.length === b.depth + 1) outp.push("</li><li>");
        while (stack.length < b.depth + 1) {
          stack.push(tag);
          outp.push(`<${tag}><li>`);
        }
        outp.push(runsHtml(b.runs, xhtml));
        break;
      }
      case "quote":
        outp.push(`<blockquote>${runsHtml(b.runs, xhtml)}</blockquote>`);
        break;
      case "code":
        outp.push(`<pre><code>${esc(b.text)}</code></pre>`);
        break;
      case "img":
        outp.push(
          `<p><img src="${img(b.img)}" width="${b.img.w}" height="${b.img.h}" alt=""${xhtml ? "/" : ""}></p>`
        );
        break;
      case "table": {
        const rows = b.rows.map((r, i) => {
          const cell = b.head && i === 0 ? "th" : "td";
          return `<tr>${r.map(c => `<${cell}>${esc(c)}</${cell}>`).join("")}</tr>`;
        });
        outp.push(`<table>${rows.join("")}</table>`);
        break;
      }
      case "hr":
        outp.push(xhtml ? "<hr/>" : "<hr>");
        break;
      case "page":
        outp.push(xhtml ? `<hr class="page"/>` : `<hr class="page">`);
        break;
    }
  }
  close(0);
  return outp.join("\n");
}

const CSS = `body{font:16px/1.6 system-ui,sans-serif;max-width:46rem;margin:3rem auto;padding:0 1.25rem;color:#141413}
img{max-width:100%;height:auto}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.35rem .6rem;text-align:left}
pre{background:#f5f4ee;padding:.8rem 1rem;border-radius:8px;overflow:auto}blockquote{margin-left:0;padding-left:1rem;border-left:3px solid #ddd;color:#555}
hr.page{border:0;border-top:1px dashed #ccc;margin:2.5rem 0}`;

export function toHtml(blocks: Block[], title: string) {
  const body = bodyHtml(blocks, i => `data:${i.mime};base64,${b64(i.data)}`);
  return `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(title)}</title>\n<style>${CSS}</style>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
}

function runsMd(runs: Run[]) {
  return runs
    .map(r => {
      let s = r.text;
      if (r.code) s = "`" + s + "`";
      else s = s.replace(/([*_`[\]\\])/g, "\\$1");
      if (r.b) s = `**${s}**`;
      if (r.i) s = `*${s}*`;
      if (r.href) s = `[${s}](${r.href})`;
      return s;
    })
    .join("")
    .replace(/\n/g, "  \n");
}

export function toMd(blocks: Block[]) {
  const outp: string[] = [];
  const count = listCounter();
  let prev: Block["t"] | null = null;
  for (const b of blocks) {
    const n = count(b);
    if (prev === "li" && (b.t !== "li" || (b.depth === 0 && n === 1)))
      outp.push("");
    switch (b.t) {
      case "h":
        outp.push(`${"#".repeat(b.level)} ${runsMd(b.runs)}`, "");
        break;
      case "p":
        outp.push(runsMd(b.runs), "");
        break;
      case "li": {
        const mark = b.ordered ? `${n}.` : "-";
        outp.push(`${"  ".repeat(b.depth)}${mark} ${runsMd(b.runs)}`);
        break;
      }
      case "quote":
        outp.push(`> ${runsMd(b.runs)}`, "");
        break;
      case "code":
        outp.push("```", b.text, "```", "");
        break;
      case "img":
        outp.push(`![](data:${b.img.mime};base64,${b64(b.img.data)})`, "");
        break;
      case "table": {
        const n = Math.max(...b.rows.map(r => r.length));
        const row = (r: string[]) =>
          `| ${Array.from({ length: n }, (_, i) => (r[i] || "").replace(/\|/g, "\\|")).join(" | ")} |`;
        const [first, ...rest] = b.rows;
        outp.push(row(first), `|${" --- |".repeat(n)}`, ...rest.map(row), "");
        break;
      }
      case "hr":
      case "page":
        outp.push("---", "");
        break;
    }
    prev = b.t;
  }
  return (
    outp
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim() + "\n"
  );
}

export function toTxt(blocks: Block[]) {
  const outp: string[] = [];
  const count = listCounter();
  let prev: Block | null = null;
  for (const b of blocks) {
    const n = count(b);
    if (prev?.t === "li" && (b.t !== "li" || (b.depth === 0 && n === 1)))
      outp.push("");
    prev = b;
    switch (b.t) {
      case "h":
      case "p":
      case "quote":
        outp.push(runsText(b.runs), "");
        break;
      case "li": {
        const mark = b.ordered ? `${n}.` : "•";
        outp.push(`${"   ".repeat(b.depth)}${mark} ${runsText(b.runs)}`);
        break;
      }
      case "code":
        outp.push(b.text, "");
        break;
      case "table":
        outp.push(...b.rows.map(r => r.join("\t")), "");
        break;
      case "page":
        outp.push("", "\f");
        break;
    }
  }
  return (
    outp
      .join("\r\n")
      .replace(/(\r\n){3,}/g, "\r\n\r\n")
      .trim() + "\r\n"
  );
}

export async function toDocx(blocks: Block[], title: string) {
  const d = await import("docx");
  const levels = (
    format: (typeof d.LevelFormat)[keyof typeof d.LevelFormat],
    text: (l: number) => string
  ) =>
    Array.from({ length: 6 }, (_, l) => ({
      level: l,
      format,
      text: text(l),
      alignment: d.AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 720 * (l + 1), hanging: 360 } } },
    }));

  const runs = (rs: Run[], extra: { italics?: boolean } = {}) =>
    rs.flatMap(r =>
      r.text.split("\n").map(
        (part, i) =>
          new d.TextRun({
            text: part,
            break: i ? 1 : undefined,
            bold: r.b,
            italics: r.i || extra.italics,
            font: r.code ? "Consolas" : undefined,
          })
      )
    );

  const fit = (img: Img) => {
    const k = Math.min(1, 600 / img.w);
    return { width: Math.round(img.w * k), height: Math.round(img.h * k) };
  };

  const children: (
    | InstanceType<typeof d.Paragraph>
    | InstanceType<typeof d.Table>
  )[] = [];
  let listId = 0;
  let prev: Block["t"] | null = null;
  const H = [
    d.HeadingLevel.HEADING_1,
    d.HeadingLevel.HEADING_2,
    d.HeadingLevel.HEADING_3,
    d.HeadingLevel.HEADING_4,
  ];
  for (const b of blocks) {
    if (b.t === "li" && prev !== "li") listId++;
    switch (b.t) {
      case "h":
        children.push(
          new d.Paragraph({ heading: H[b.level - 1], children: runs(b.runs) })
        );
        break;
      case "p":
        children.push(
          new d.Paragraph({ children: runs(b.runs), spacing: { after: 120 } })
        );
        break;
      case "li":
        children.push(
          new d.Paragraph({
            children: runs(b.runs),
            numbering: {
              reference: b.ordered ? "numbers" : "bullets",
              level: Math.min(5, b.depth),
              instance: listId,
            },
          })
        );
        break;
      case "quote":
        children.push(
          new d.Paragraph({
            children: runs(b.runs, { italics: true }),
            indent: { left: 567 },
          })
        );
        break;
      case "code":
        for (const line of b.text.split("\n"))
          children.push(
            new d.Paragraph({
              children: [
                new d.TextRun({ text: line, font: "Consolas", size: 19 }),
              ],
              shading: {
                type: d.ShadingType.CLEAR,
                fill: "F5F4EE",
                color: "auto",
              },
              spacing: { after: 0 },
            })
          );
        break;
      case "img":
        children.push(
          new d.Paragraph({
            children: [
              new d.ImageRun({
                type: b.img.mime === "image/png" ? "png" : "jpg",
                data: b.img.data,
                transformation: fit(b.img),
              }),
            ],
          })
        );
        break;
      case "table": {
        const n = Math.max(...b.rows.map(r => r.length));
        children.push(
          new d.Table({
            width: { size: 100, type: d.WidthType.PERCENTAGE },
            rows: b.rows.map(
              (r, i) =>
                new d.TableRow({
                  tableHeader: b.head && i === 0,
                  children: Array.from(
                    { length: n },
                    (_, c) =>
                      new d.TableCell({
                        children: [
                          new d.Paragraph({
                            children: [
                              new d.TextRun({
                                text: r[c] || "",
                                bold: b.head && i === 0,
                              }),
                            ],
                          }),
                        ],
                      })
                  ),
                })
            ),
          }),
          new d.Paragraph({ children: [] })
        );
        break;
      }
      case "hr":
        children.push(
          new d.Paragraph({
            children: [],
            border: {
              bottom: {
                style: d.BorderStyle.SINGLE,
                size: 6,
                color: "CCCCCC",
                space: 1,
              },
            },
          })
        );
        break;
      case "page":
        children.push(new d.Paragraph({ children: [new d.PageBreak()] }));
        break;
    }
    prev = b.t;
  }

  const doc = new d.Document({
    title,
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    numbering: {
      config: [
        {
          reference: "bullets",
          levels: levels(d.LevelFormat.BULLET, l => ["•", "◦", "▪"][l % 3]),
        },
        {
          reference: "numbers",
          levels: levels(d.LevelFormat.DECIMAL, l => `%${l + 1}.`),
        },
      ],
    },
    sections: [{ children }],
  });
  return d.Packer.toBlob(doc);
}

// a minimal but valid OpenDocument text file
export function toOdt(blocks: Block[]) {
  const pics: Record<string, Uint8Array> = {};
  let n = 0;
  const span = (runs: Run[]) =>
    runs
      .map(r => {
        let s = esc(r.text)
          .replace(/\n/g, "<text:line-break/>")
          .replace(/\t/g, "<text:tab/>")
          .replace(/ {2,}/g, m => ` <text:s text:c="${m.length - 1}"/>`);
        const style = r.code
          ? "C"
          : r.b && r.i
            ? "BI"
            : r.b
              ? "B"
              : r.i
                ? "I"
                : "";
        if (style) s = `<text:span text:style-name="${style}">${s}</text:span>`;
        if (r.href)
          s = `<text:a xlink:type="simple" xlink:href="${esc(r.href)}">${s}</text:a>`;
        return s;
      })
      .join("");

  const body: string[] = [];
  let pageNext = false;
  const pStyle = (base: string) => {
    if (!pageNext) return base;
    pageNext = false;
    return base === "P" ? "PB" : base;
  };
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    switch (b.t) {
      case "h":
        body.push(
          `<text:h text:style-name="H${b.level}" text:outline-level="${b.level}">${span(b.runs)}</text:h>`
        );
        break;
      case "p":
        body.push(
          `<text:p text:style-name="${pStyle("P")}">${span(b.runs)}</text:p>`
        );
        break;
      case "quote":
        body.push(`<text:p text:style-name="Q">${span(b.runs)}</text:p>`);
        break;
      case "code":
        for (const line of b.text.split("\n"))
          body.push(
            `<text:p text:style-name="Pre">${span([{ text: line }])}</text:p>`
          );
        break;
      case "li": {
        // collect the whole run of list items, then nest them by depth
        let j = i;
        while (j < blocks.length && blocks[j].t === "li") j++;
        const items = blocks.slice(i, j) as Extract<Block, { t: "li" }>[];
        const emit = (start: number, depth: number): number => {
          const style = items[start].ordered ? "LN" : "LB";
          body.push(`<text:list text:style-name="${style}">`);
          let k = start;
          while (
            k < items.length &&
            items[k].depth >= depth &&
            !(
              items[k].depth === depth &&
              items[k].ordered !== items[start].ordered
            )
          ) {
            if (items[k].depth > depth) {
              body.push("<text:list-item>");
              k = emit(k, depth + 1);
              body.push("</text:list-item>");
              continue;
            }
            body.push(
              `<text:list-item><text:p text:style-name="P">${span(items[k].runs)}</text:p>`
            );
            k++;
            if (k < items.length && items[k].depth > depth)
              k = emit(k, depth + 1);
            body.push("</text:list-item>");
          }
          body.push("</text:list>");
          return k;
        };
        for (let k = 0; k < items.length;) k = emit(k, 0);
        i = j - 1;
        break;
      }
      case "img": {
        const name = `Pictures/img${++n}.${ext(b.img)}`;
        pics[name] = b.img.data;
        const k = Math.min(1, 640 / b.img.w);
        const w = ((b.img.w * k) / 96) * 2.54;
        const h = ((b.img.h * k) / 96) * 2.54;
        body.push(
          `<text:p text:style-name="P"><draw:frame draw:name="img${n}" text:anchor-type="as-char" svg:width="${w.toFixed(2)}cm" svg:height="${h.toFixed(2)}cm"><draw:image xlink:href="${name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></text:p>`
        );
        break;
      }
      case "table": {
        const cols = Math.max(...b.rows.map(r => r.length));
        const rows = b.rows.map(
          r =>
            `<table:table-row>${Array.from(
              { length: cols },
              (_, c) =>
                `<table:table-cell table:style-name="Cell" office:value-type="string"><text:p>${esc(r[c] || "")}</text:p></table:table-cell>`
            ).join("")}</table:table-row>`
        );
        body.push(
          `<table:table table:name="Table${++n}" table:style-name="Tbl"><table:table-column table:number-columns-repeated="${cols}"/>${rows.join("")}</table:table>`
        );
        break;
      }
      case "hr":
        body.push(`<text:p text:style-name="HR"/>`);
        break;
      case "page":
        pageNext = true;
        break;
    }
  }

  const ns = `xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"`;
  const levels = (kind: "bullet" | "number") =>
    Array.from({ length: 6 }, (_, l) => {
      const attrs =
        kind === "bullet"
          ? `text:bullet-char="${["•", "◦", "▪"][l % 3]}"`
          : `style:num-suffix="." style:num-format="1"`;
      return `<text:list-level-style-${kind} text:level="${l + 1}" ${attrs}><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="${(l + 1) * 0.8 + 0.4}cm" fo:text-indent="-0.5cm" fo:margin-left="${(l + 1) * 0.8 + 0.4}cm"/></style:list-level-properties></text:list-level-style-${kind}>`;
    }).join("");
  const styles = `<office:automatic-styles>
<style:style style:name="P" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.2cm"/></style:style>
<style:style style:name="PB" style:family="paragraph"><style:paragraph-properties fo:break-before="page" fo:margin-bottom="0.2cm"/></style:style>
<style:style style:name="H1" style:family="paragraph"><style:paragraph-properties fo:margin-top="0.5cm" fo:margin-bottom="0.25cm"/><style:text-properties fo:font-size="20pt" fo:font-weight="bold"/></style:style>
<style:style style:name="H2" style:family="paragraph"><style:paragraph-properties fo:margin-top="0.4cm" fo:margin-bottom="0.2cm"/><style:text-properties fo:font-size="16pt" fo:font-weight="bold"/></style:style>
<style:style style:name="H3" style:family="paragraph"><style:paragraph-properties fo:margin-top="0.3cm" fo:margin-bottom="0.15cm"/><style:text-properties fo:font-size="13pt" fo:font-weight="bold"/></style:style>
<style:style style:name="H4" style:family="paragraph"><style:text-properties fo:font-size="11pt" fo:font-weight="bold"/></style:style>
<style:style style:name="Q" style:family="paragraph"><style:paragraph-properties fo:margin-left="0.8cm" fo:margin-bottom="0.2cm"/><style:text-properties fo:font-style="italic" fo:color="#555555"/></style:style>
<style:style style:name="Pre" style:family="paragraph"><style:paragraph-properties fo:background-color="#f5f4ee"/><style:text-properties style:font-name="Courier New" fo:font-family="'Courier New'" fo:font-size="9pt"/></style:style>
<style:style style:name="HR" style:family="paragraph"><style:paragraph-properties fo:border-bottom="0.5pt solid #cccccc" fo:margin-bottom="0.3cm"/></style:style>
<style:style style:name="B" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>
<style:style style:name="I" style:family="text"><style:text-properties fo:font-style="italic"/></style:style>
<style:style style:name="BI" style:family="text"><style:text-properties fo:font-weight="bold" fo:font-style="italic"/></style:style>
<style:style style:name="C" style:family="text"><style:text-properties style:font-name="Courier New" fo:font-family="'Courier New'"/></style:style>
<style:style style:name="Tbl" style:family="table"><style:table-properties style:width="17cm" table:align="margins"/></style:style>
<style:style style:name="Cell" style:family="table-cell"><style:table-cell-properties fo:padding="0.1cm" fo:border="0.5pt solid #999999"/></style:style>
<text:list-style style:name="LB">${levels("bullet")}</text:list-style>
<text:list-style style:name="LN">${levels("number")}</text:list-style>
</office:automatic-styles>`;

  const content = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-content ${ns} office:version="1.3">${styles}<office:body><office:text>${body.join("")}</office:text></office:body></office:document-content>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-styles ${ns} office:version="1.3"><office:styles><style:default-style style:family="paragraph"><style:text-properties fo:font-size="11pt" style:font-name="Liberation Sans" fo:font-family="'Liberation Sans', Arial, sans-serif"/></style:default-style></office:styles></office:document-styles>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?>\n<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">
<manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="application/vnd.oasis.opendocument.text"/>
<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>
${Object.keys(pics)
  .map(
    p =>
      `<manifest:file-entry manifest:full-path="${p}" manifest:media-type="image/${p.endsWith("png") ? "png" : "jpeg"}"/>`
  )
  .join("\n")}
</manifest:manifest>`;

  return zipSync({
    mimetype: [
      strToU8("application/vnd.oasis.opendocument.text"),
      { level: 0 },
    ],
    "META-INF/manifest.xml": strToU8(manifest),
    "content.xml": strToU8(content),
    "styles.xml": strToU8(stylesXml),
    ...pics,
  });
}

export function toEpub(blocks: Block[], title: string, lang: string) {
  const pics: Record<string, Uint8Array> = {};
  let n = 0;
  const body = bodyHtml(
    blocks,
    img => {
      const name = `images/img${++n}.${ext(img)}`;
      pics[`OEBPS/${name}`] = img.data;
      return name;
    },
    true
  );
  const heads = blocks.filter(
    (b): b is Extract<Block, { t: "h" }> => b.t === "h" && b.level <= 2
  );
  const id = crypto.randomUUID();
  const modified = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const xhtml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${lang}" lang="${lang}"><head><meta charset="utf-8"/><title>${esc(title)}</title><style>${CSS}</style></head><body>\n${body}\n</body></html>`;
  const nav = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><meta charset="utf-8"/><title>${esc(title)}</title></head><body><nav epub:type="toc"><ol>${
    heads.length
      ? heads
          .map(
            h => `<li><a href="text.xhtml">${esc(runsText(h.runs))}</a></li>`
          )
          .join("")
      : `<li><a href="text.xhtml">${esc(title)}</a></li>`
  }</ol></nav></body></html>`;
  const items = Object.keys(pics)
    .map(
      (p, i) =>
        `<item id="p${i}" href="${p.slice(6)}" media-type="image/${p.endsWith("png") ? "png" : "jpeg"}"/>`
    )
    .join("");
  const opf = `<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:${id}</dc:identifier><dc:title>${esc(title)}</dc:title><dc:language>${lang}</dc:language><meta property="dcterms:modified">${modified}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="text" href="text.xhtml" media-type="application/xhtml+xml"/>${items}</manifest><spine><itemref idref="text"/></spine></package>`;
  const container = `<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
  return zipSync({
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(container),
    "OEBPS/content.opf": strToU8(opf),
    "OEBPS/nav.xhtml": strToU8(nav),
    "OEBPS/text.xhtml": strToU8(xhtml),
    ...pics,
  });
}
