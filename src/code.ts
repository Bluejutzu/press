import type { HighlighterCore } from "shiki/core";

import { h } from "./ui";

// shiki only loads the languages it's asked for, each in its own small chunk
const LANGS = {
  bat: () => import("shiki/langs/bat.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  docker: () => import("shiki/langs/docker.mjs"),
  dotenv: () => import("shiki/langs/dotenv.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  graphql: () => import("shiki/langs/graphql.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  ini: () => import("shiki/langs/ini.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsonc: () => import("shiki/langs/jsonc.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  latex: () => import("shiki/langs/latex.mjs"),
  log: () => import("shiki/langs/log.mjs"),
  lua: () => import("shiki/langs/lua.mjs"),
  luau: () => import("shiki/langs/luau.mjs"),
  make: () => import("shiki/langs/make.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  powershell: () => import("shiki/langs/powershell.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  r: () => import("shiki/langs/r.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  shellscript: () => import("shiki/langs/shellscript.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  svelte: () => import("shiki/langs/svelte.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  vb: () => import("shiki/langs/vb.mjs"),
  vue: () => import("shiki/langs/vue.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
};

type Lang = keyof typeof LANGS;

// file endings (and names markdown uses for code fences) that differ from shiki's own
const ALIAS: Record<string, Lang> = {
  bas: "vb",
  bash: "shellscript",
  cc: "cpp",
  cfg: "ini",
  cjs: "javascript",
  cmd: "bat",
  conf: "ini",
  cs: "csharp",
  cts: "typescript",
  dockerfile: "docker",
  env: "dotenv",
  gql: "graphql",
  h: "c",
  hpp: "cpp",
  htm: "html",
  js: "javascript",
  kt: "kotlin",
  makefile: "make",
  md: "markdown",
  mjs: "javascript",
  mts: "typescript",
  patch: "diff",
  properties: "ini",
  ps1: "powershell",
  py: "python",
  rb: "ruby",
  reg: "ini",
  rs: "rust",
  sh: "shellscript",
  svg: "xml",
  tex: "latex",
  ts: "typescript",
  vba: "vb",
  vbs: "vb",
  xhtml: "html",
  xsd: "xml",
  xsl: "xml",
  yml: "yaml",
  zsh: "shellscript",
};

export function langOf(name: string): Lang | null {
  const key = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (Object.hasOwn(ALIAS, key)) return ALIAS[key];
  return Object.hasOwn(LANGS, key) ? (key as Lang) : null;
}

let shiki: Promise<HighlighterCore> | null = null;

function highlighter() {
  return (shiki ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] =
      await Promise.all([
        import("shiki/core"),
        import("shiki/engine/javascript"),
      ]);
    return createHighlighterCore({
      themes: [
        import("shiki/themes/github-light.mjs"),
        import("shiki/themes/github-dark.mjs"),
      ],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    });
  })());
}

// past this, colouring would freeze the page for longer than it helps
const MAX_COLOR = 150_000;

// one span per line, the same shape shiki makes, so colours can be swapped in later
export function codeBlock(text: string, numbers: boolean) {
  const lines = text.split("\n");
  if (lines.length > 1 && !lines[lines.length - 1]) lines.pop();
  const code = h(
    "code",
    {},
    ...lines.map(l => h("span", { class: "line" }, l))
  );
  const pre = h("pre", { class: `code${numbers ? " nums" : ""}` }, code);
  pre.style.setProperty("--digits", String(String(lines.length).length));
  return { pre, count: lines.length };
}

export async function colorize(pre: HTMLElement, text: string, lang: Lang) {
  if (text.length > MAX_COLOR) return;
  const hl = await highlighter();
  await hl.loadLanguage(LANGS[lang]());
  if (!pre.isConnected) return;
  const tpl = document.createElement("template");
  // shiki escapes the text itself, only its own spans end up as markup
  tpl.innerHTML = hl.codeToHtml(text.replace(/\n$/, ""), {
    lang,
    themes: { light: "github-light", dark: "github-dark" },
    defaultColor: false,
    tokenizeMaxLineLength: 5000,
  });
  const code = tpl.content.querySelector("code");
  if (code) pre.replaceChildren(code);
}
