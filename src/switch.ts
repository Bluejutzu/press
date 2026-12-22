import { t, type Key } from "./i18n";
import { log } from "./log";
import { MODES, mode, setMode, type Mode } from "./mode";
import { slideSwitch } from "./touch";
import { h, s } from "./ui";

function art(name: string, ...children: Element[]) {
  return s(
    "svg",
    {
      class: `mode-art ${name}`,
      width: 20,
      height: 20,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.7,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    ...children
  );
}

const tint = { fill: "currentColor", "fill-opacity": 0.12 };

// two office blocks on one street, with windows that light up when picked
const offices = () =>
  art(
    "offices",
    s("path", {
      class: "block low",
      d: "M13.5 20.5V10.5l6.5 2.5v7.5",
      ...tint,
    }),
    s("path", {
      class: "block tall",
      d: "M4 20.5V5.5l9.5-2.5v17.5",
      ...tint,
    }),
    s("path", { d: "M2 20.5h20" }),
    ...["M7.2 8.7h.01", "M10.3 8.7h.01", "M7.2 12.4h.01", "M10.3 12.4h.01"].map(
      (d, i) =>
        s("path", { class: "win", d, "stroke-width": 2.1, style: `--i:${i}` })
    ),
    s("path", { d: "M8.75 20.5v-3.6" }),
    s("path", {
      class: "win",
      d: "M16.8 16.2h.01",
      "stroke-width": 2.1,
      style: "--i:4",
    })
  );

// a bit of every shape, for a bit of every file
const shapes = () =>
  art(
    "shapes",
    s("path", { class: "shape", d: "M12 3l4.4 7.4H7.6z", ...tint }),
    s("rect", {
      class: "shape",
      x: 3.5,
      y: 13.8,
      width: 7,
      height: 7,
      rx: 1.8,
      ...tint,
    }),
    s("circle", { class: "shape", cx: 17, cy: 17.3, r: 3.6, ...tint })
  );

const ART = { office: offices, all: shapes };
const NAME: Record<Mode, Key> = { office: "modeOffice", all: "modeAll" };
const TIP: Record<Mode, Key> = { office: "modeOfficeTip", all: "modeAllTip" };

const labels = {} as Record<Mode, HTMLElement>;
const tabs = {} as Record<Mode, HTMLButtonElement>;

function choose(m: Mode) {
  if (m === mode) return;
  log("pref.mode", { mode: m });
  setMode(m);
}

for (const m of MODES) {
  labels[m] = h("span", { class: "mode-label" });
  tabs[m] = h(
    "button",
    { class: "mode-option press", role: "radio", onclick: () => choose(m) },
    ART[m](),
    labels[m]
  );
}

export const modeSwitch = h(
  "div",
  { class: "mode-switch", role: "radiogroup" },
  h("span", { class: "mode-thumb", "aria-hidden": "true" }),
  ...MODES.map(m => tabs[m])
);

slideSwitch(
  modeSwitch,
  () => MODES.length,
  at => choose(MODES[at])
);

modeSwitch.addEventListener("keydown", e => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[
    e.key
  ];
  if (!step) return;
  e.preventDefault();
  const next =
    MODES[(MODES.indexOf(mode) + step + MODES.length) % MODES.length];
  choose(next);
  tabs[next].focus();
});

export function syncMode() {
  modeSwitch.style.setProperty("--at", String(MODES.indexOf(mode)));
  modeSwitch.setAttribute("aria-label", t("modeLabel"));
  for (const m of MODES) {
    const on = m === mode;
    labels[m].textContent = t(NAME[m]);
    tabs[m].setAttribute("aria-label", t(NAME[m]));
    tabs[m].setAttribute("aria-checked", String(on));
    tabs[m].tabIndex = on ? 0 : -1;
    tabs[m].dataset.tip = t(TIP[m]);
  }
}
