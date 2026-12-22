import { CATS, can, note, type Cat, type Src, type Target } from "./formats";
import { t, type Key } from "./i18n";
import { log } from "./log";
import { groups, type Group } from "./mode";
import { pushDown } from "./touch";
import { ACCEL, DECEL, glyph, h, icon, phone, reduced, zoomOf } from "./ui";

export type MenuItem = { src: Src; target: Target; name: string };

type Opts = {
  anchor: HTMLElement;
  host: HTMLElement;
  items: MenuItem[];
  all: boolean;
  onPick(target: Target): void;
  onClose(): void;
};

type Pt = { x: number; y: number; t: number };

const MENU_W = 280;
const SUB_W = 272;

function inTri(p: Pt, a: Pt, b: Pt, c: Pt) {
  const sgn = (p1: Pt, p2: Pt, p3: Pt) =>
    (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
  const d1 = sgn(p, a, b);
  const d2 = sgn(p, b, c);
  const d3 = sgn(p, c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

export function openMenu(o: Opts) {
  const { items } = o;
  // on phones it comes up from the bottom with every format one tap away
  const sheet = phone.matches;
  const one = items.length === 1 ? items[0] : null;
  const host = o.host.getBoundingClientRect();
  const a = o.anchor.getBoundingClientRect();
  const z = zoomOf(o.host);
  const vw = window.innerWidth;
  const alignRight = !o.all && a.left - host.left > host.width / 2;
  const want =
    (alignRight ? a.right - host.left : a.left - host.left) / z -
    (alignRight ? MENU_W : 0);
  const x = Math.max(
    (8 - host.left) / z,
    Math.min(want, (vw - 8 - host.left) / z - MENU_W)
  );
  const y = (a.bottom - host.top) / z + 8;
  const absLeft = host.left + x * z;
  const side: "right" | "left" | "drill" =
    absLeft + (MENU_W + SUB_W + 8) * z <= vw
      ? "right"
      : absLeft - (SUB_W + 8) * z >= 0
        ? "left"
        : "drill";

  const okFor = (cat: Cat, fmt: string) =>
    items.filter(i => can(i.src, cat, fmt) === true).length;

  const title = h(
    "div",
    { class: "menu-title" },
    o.all
      ? t("menuAll", { n: items.length })
      : t("menuOne", { name: one!.name })
  );
  const input = h("input", {
    class: "menu-search-input",
    "aria-label": t("search"),
    placeholder: t("search"),
    autocomplete: "off",
    spellcheck: "false",
  }) as HTMLInputElement;
  const search = h(
    "label",
    { class: "menu-search" },
    icon("search", 15, 2),
    input
  );
  const list = h("div", { class: "menu-list" });
  const panel = h("div", { class: "menu", role: "menu" }, title, search, list);
  const wrap = h("div", { class: `menu-wrap${sheet ? " sheet" : ""}` }, panel);
  const scrim = h("div", { class: "sheet-scrim" });
  // the keyboard covers the bottom of the page, so the sheet sits on top of it
  const view = window.visualViewport;
  const lift = () => {
    if (!view) return;
    const gap = window.innerHeight - view.height - view.offsetTop;
    wrap.style.bottom = `${Math.max(0, gap)}px`;
    panel.style.maxHeight = `${view.height * 0.88}px`;
  };
  if (sheet) {
    document.body.append(scrim, wrap);
    pushDown(panel, scrim, () => close());
    lift();
    view?.addEventListener("resize", lift);
    view?.addEventListener("scroll", lift);
  } else {
    wrap.style.left = `${x}px`;
    wrap.style.top = `${y}px`;
    panel.style.transformOrigin = alignRight ? `${MENU_W - 24}px 0` : "24px 0";
    o.host.append(wrap);
  }

  let cats: Group[] = groups();
  let open: Cat | null = null;
  let sub: HTMLElement | null = null;
  let closing = false;
  let hovered: Cat | null = null;
  let hoverT = 0;
  let waits = 0;
  const trail: Pt[] = [];
  const rows = new Map<Cat, HTMLButtonElement>();

  const fmtRow = (cat: Cat, fmt: string, withCat = false) => {
    const n = okFor(cat, fmt);
    const key = `${cat}:${fmt}` as Target;
    const checked = items.every(i => i.target === key);
    let hint = "";
    if (!n) {
      const r = one ? can(one.src, cat, fmt) : t("noneCan");
      hint = r === true ? "" : r;
    } else if (items.length > 1 && n < items.length)
      hint = t("nOfM", { n, m: items.length });
    else if (one) hint = note(one.src, cat, fmt);
    const btn = h(
      "button",
      {
        class: "fmt hv",
        role: "menuitemradio",
        "aria-checked": String(checked),
        disabled: !n,
        onclick: () => pick(key),
      },
      h("span", { class: `fmt-ext mono c-${cat}` }, fmt),
      h(
        "span",
        { class: "fmt-text" },
        h("span", { class: "fmt-desc" }, t(`f_${fmt}` as Key)),
        hint ? h("span", { class: "fmt-hint" }, hint) : null,
        withCat
          ? h("span", { class: "fmt-hint" }, t(`cat_${cat}` as Key))
          : null
      ),
      checked ? h("span", { class: "fmt-check" }, icon("check", 16, 2.4)) : null
    ) as HTMLButtonElement;
    return btn;
  };

  const subMenu = (cat: Cat) => {
    const c = cats.find(c => c.id === cat)!;
    return c.formats.map(f => fmtRow(cat, f));
  };

  const catRow = (cat: Group) => {
    const okN = cat.formats.filter(f => okFor(cat.id, f)).length;
    let reason = "";
    if (!okN) {
      if (one) {
        const r = can(one.src, cat.id, cat.formats[0]);
        reason = r === true ? "" : r;
      } else reason = t("noneCan");
    }
    const g = glyph(cat.id, { size: 22, viewBox: "2 1 20 22", width: 1.7 });
    const btn = h(
      "button",
      {
        class: `cat${reason ? " has-reason" : ""}`,
        role: "menuitem",
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        disabled: !okN,
      },
      h("span", { class: `cat-glyph c-${cat.id}` }, g.el),
      h(
        "span",
        { class: "cat-text" },
        h("span", { class: "cat-name" }, t(`cat_${cat.id}` as Key)),
        reason ? h("span", { class: "cat-reason" }, reason) : null
      ),
      h("span", { class: "cat-count mono" }, okN ? String(okN) : ""),
      okN ? h("span", { class: "cat-chev" }, icon("right", 14, 2.2)) : null
    ) as HTMLButtonElement;
    if (okN) {
      btn.addEventListener("pointerenter", () => hoverCat(cat.id));
      btn.addEventListener("click", () => {
        hoverCat(cat.id, true);
        focusFirst(sub);
      });
    }
    rows.set(cat.id, btn);
    return btn;
  };

  const browse = () => {
    rows.clear();
    if (sheet) {
      // what can't be done goes to the end, as one line with the reason
      const works = cats.filter(c => c.formats.some(f => okFor(c.id, f)));
      list.replaceChildren(
        ...works.map(c =>
          h(
            "section",
            {},
            h("h3", { class: "sheet-cat" }, t(`cat_${c.id}` as Key)),
            h("div", { class: "tiles" }, ...c.formats.map(f => fmtRow(c.id, f)))
          )
        ),
        ...cats.filter(c => !works.includes(c)).map(catRow)
      );
    } else list.replaceChildren(...cats.map(catRow));
    if (cats !== CATS) list.append(moreRow());
  };

  // office mode keeps the list short; this opens the full one just for now
  const moreRow = () =>
    h(
      "button",
      { class: "cat more hv", role: "menuitem", onclick: showMore },
      h("span", { class: "cat-glyph" }, icon("plus", 16, 2)),
      h(
        "span",
        { class: "cat-text" },
        h("span", { class: "cat-name" }, t("moreFormats"))
      )
    );

  const showMore = () => {
    log("menu.more");
    closeSub();
    cats = CATS;
    browse();
    fit();
    if (!reduced())
      [...list.children].forEach((el, i) =>
        el.animate(
          [
            { opacity: 0, transform: "translateY(8px)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 280, delay: i * 25, easing: DECEL, fill: "backwards" }
        )
      );
    focusFirst(list);
  };

  const results = (q: string) => {
    closeSub();
    const found = CATS.flatMap(c =>
      c.formats
        .filter(
          f =>
            f.toLowerCase().includes(q) ||
            t(`f_${f}` as Key)
              .toLowerCase()
              .includes(q)
        )
        .map(f => fmtRow(c.id, f, true))
    );
    list.replaceChildren(
      ...(found.length
        ? found
        : [h("div", { class: "menu-empty" }, t("noResults", { q }))])
    );
    for (const el of found) el.style.animation = "fade .2s";
  };

  const setOpen = (cat: Cat | null) => {
    for (const [id, row] of rows) {
      row.classList.toggle("on", id === cat);
      row.setAttribute("aria-expanded", String(id === cat));
    }
  };

  const closeSub = () => {
    if (!sub) return;
    sub.remove();
    sub = null;
    open = null;
    setOpen(null);
  };

  const placeSub = (top: number) => {
    if (!sub) return;
    sub.style.top = `${top}px`;
    sub.style.maxHeight = `${Math.max(0, (window.innerHeight - 16) / z)}px`;
    sub.style.overflowY = "auto";

    const wrapTop = wrap.getBoundingClientRect().top;
    const screenTop = wrapTop + top * z;
    const maxScreenTop = window.innerHeight - 8 - sub.offsetHeight * z;
    const clampedTop = Math.max(8, Math.min(screenTop, maxScreenTop));
    sub.style.top = `${(clampedTop - wrapTop) / z}px`;
  };

  const openSub = (cat: Cat) => {
    if (open === cat) return;
    const row = rows.get(cat);
    if (!row) return;
    open = cat;
    setOpen(cat);
    if (side === "drill") {
      const back = h(
        "button",
        { class: "cat back hv", onclick: () => drillBack() },
        h("span", { class: "cat-glyph" }, icon("left", 16, 2.2)),
        h(
          "span",
          { class: "cat-text" },
          h("span", { class: "cat-name" }, t(`cat_${cat}` as Key))
        )
      );
      list.replaceChildren(back, ...subMenu(cat));
      list.animate(
        [
          { opacity: 0, transform: "translateX(16px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: reduced() ? 0 : 240, easing: DECEL }
      );
      focusFirst(list, 1);
      return;
    }
    const top = row.offsetTop - 6;
    if (!sub) {
      sub = h("div", { class: "menu sub", role: "menu" });
      sub.addEventListener("pointerenter", () => {
        clearTimeout(hoverT);
        hovered = open;
        waits = 0;
      });
      sub.style.left = side === "right" ? `${MENU_W - 6}px` : `${-SUB_W + 6}px`;
      sub.style.transformOrigin = side === "right" ? "0 26px" : "100% 26px";
      sub.style.setProperty("--sx", side === "right" ? "-8px" : "8px");
      sub.replaceChildren(...subMenu(cat));
      wrap.append(sub);
      placeSub(top);
      sub.style.animation = `subin .24s ${DECEL}`;
    } else {
      sub.replaceChildren(...subMenu(cat));
      placeSub(top);
      if (!reduced())
        sub.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 160 });
    }
  };

  const drillBack = () => {
    const was = open;
    open = null;
    browse();
    list.animate(
      [
        { opacity: 0, transform: "translateX(-16px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: reduced() ? 0 : 240, easing: DECEL }
    );
    if (was) rows.get(was)?.focus();
  };

  // the safe triangle: tip a little behind where the pointer was ~120ms ago,
  // base along the near edge of the submenu, padded above and below
  const tri = (): [Pt, Pt, Pt] => {
    const now = performance.now();
    const dir = side === "right" ? -1 : 1;
    let tip = trail[0];
    for (const p of trail)
      if (now - p.t <= 120) {
        tip = p;
        break;
      }
    const r = sub!.getBoundingClientRect();
    const edge = side === "right" ? r.left : r.right;
    return [
      { x: tip.x + dir * 12, y: tip.y, t: 0 },
      { x: edge, y: r.top - 44, t: 0 },
      { x: edge, y: r.bottom + 44, t: 0 },
    ];
  };

  const aiming = () => {
    if (!sub || trail.length < 2) return false;
    const now = trail[trail.length - 1];
    if (performance.now() - now.t > 90) return false;
    if (inTri(now, ...tri())) return true;
    // outside the triangle but still moving fast and mostly sideways towards it
    const old = trail[0];
    const dx = (now.x - old.x) * (side === "right" ? 1 : -1);
    const dy = Math.abs(now.y - old.y);
    const dt = now.t - old.t;
    return dt > 0 && dx > 4 && dx / dt > 0.12 && dy < dx * 1.6;
  };

  const hoverCat = (cat: Cat, now = false) => {
    hovered = cat;
    clearTimeout(hoverT);
    if (side === "drill" && !now) return;
    if (open === cat) {
      waits = 0;
      return;
    }
    if (!now && open && aiming()) {
      hoverT = window.setTimeout(() => {
        if (hovered === cat) hoverCat(cat, ++waits > 3);
      }, 160);
      return;
    }
    waits = 0;
    openSub(cat);
  };

  wrap.addEventListener("pointermove", e => {
    trail.push({ x: e.clientX, y: e.clientY, t: performance.now() });
    if (trail.length > 8) trail.shift();
    if (hovered && open && hovered !== open && !aiming())
      hoverCat(hovered, true);
  });

  const pick = (key: Target) => {
    o.onPick(key);
    close();
  };

  const focusable = (root: HTMLElement | null) =>
    root
      ? [...root.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")]
      : [];

  const focusFirst = (root: HTMLElement | null, skip = 0) => {
    const all = focusable(root);
    (all[skip] ?? all[0])?.focus();
  };

  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();
    if (q) results(q);
    else browse();
  });

  wrap.addEventListener("keydown", e => {
    const active = document.activeElement as HTMLElement | null;
    const inSub = !!sub && !!active && sub.contains(active);
    const scope = inSub ? sub! : list;
    const all = focusable(scope);
    const i = active ? all.indexOf(active as HTMLButtonElement) : -1;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const d = e.key === "ArrowDown" ? 1 : -1;
      const next =
        active === input ? all[0] : all[(i + d + all.length) % all.length];
      next?.focus();
      const cat = [...rows].find(([, r]) => r === next)?.[0];
      if (cat && side !== "drill" && open) openSub(cat);
    } else if (e.key === "ArrowRight" && !inSub && active !== input) {
      const cat = [...rows].find(([, r]) => r === active)?.[0];
      if (cat) {
        e.preventDefault();
        openSub(cat);
        focusFirst(side === "drill" ? list : sub, side === "drill" ? 1 : 0);
      }
    } else if (
      (e.key === "ArrowLeft" && inSub) ||
      (e.key === "Escape" && inSub)
    ) {
      e.preventDefault();
      const cat = open;
      closeSub();
      if (cat) rows.get(cat)?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (side === "drill" && open) drillBack();
      else {
        close();
        o.anchor.focus();
      }
    } else if (
      e.key.length === 1 &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      active !== input
    ) {
      input.focus();
    }
  });

  const outside = (e: PointerEvent) => {
    const t = e.target as Node;
    if (!wrap.contains(t) && !o.anchor.contains(t)) close();
  };
  document.addEventListener("pointerdown", outside, true);
  // a keyboard sliding in can count as a resize too, but never changes the width
  const width = window.innerWidth;
  const resized = () => {
    if (!sheet || window.innerWidth !== width) close();
  };
  window.addEventListener("resize", resized);

  function close() {
    if (closing) return;
    closing = true;
    clearTimeout(hoverT);
    document.removeEventListener("pointerdown", outside, true);
    window.removeEventListener("resize", resized);
    view?.removeEventListener("resize", lift);
    view?.removeEventListener("scroll", lift);
    o.onClose();
    if (reduced()) {
      scrim.remove();
      return wrap.remove();
    }
    if (sheet) {
      wrap.style.pointerEvents = scrim.style.pointerEvents = "none";
      const opts = { duration: 200, easing: ACCEL, fill: "forwards" } as const;
      scrim.animate([{}, { opacity: 0 }], opts);
      panel.animate([{}, { translate: "0 105%" }], opts).onfinish = () => {
        scrim.remove();
        wrap.remove();
      };
      return;
    }
    panel.style.animation = `popout .13s ${ACCEL} forwards`;
    if (sub) sub.style.animation = `popout .1s ${ACCEL} forwards`;
    wrap.style.pointerEvents = "none";
    setTimeout(() => wrap.remove(), 130);
  }

  // not enough room below the anchor: open upwards when there's more space there,
  // and let the list scroll if it still doesn't fit. Growing later keeps the side
  let up: boolean | null = null;
  const fit = () => {
    if (sheet) return;
    list.style.maxHeight = list.style.overflowY = "";
    const below = window.innerHeight - a.bottom - 24;
    const above = a.top - 16;
    const ph = panel.offsetHeight * z;
    up ??= ph > below && above > below;
    if (up) {
      wrap.style.top = "auto";
      wrap.style.bottom = `${o.host.offsetHeight - (a.top - host.top) / z + 8}px`;
      panel.style.transformOrigin = alignRight
        ? `${MENU_W - 24}px 100%`
        : "24px 100%";
    }
    const room = up ? above : below;
    if (ph > room) {
      list.style.maxHeight = `${(room - (ph - list.offsetHeight * z)) / z}px`;
      list.style.overflowY = "auto";
    }
  };

  browse();
  fit();
  if (sheet) {
    if (!reduced()) {
      scrim.animate([{ opacity: 0 }, {}], { duration: 250 });
      panel.animate([{ translate: "0 100%" }, { translate: "0 0" }], {
        duration: 420,
        easing: DECEL,
      });
    }
  } else panel.style.animation = `pop .3s ${DECEL}`;
  if (matchMedia("(pointer: fine)").matches)
    input.focus({ preventScroll: true });
  else focusFirst(list);

  return { close };
}
