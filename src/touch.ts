import { ACCEL, EMPH, h, icon, reduced, zoomOf } from "./ui";

// ---- things that follow a finger. Each drag decides on an axis first, and only
// takes over when someone wants it, so normal scrolling is never in the way

type Point = { x: number; y: number };

export type Track = {
  // how far along the axis since the drag was recognised
  move(d: number): void;
  // `v` is px per ms; `ok` is false when the drag was broken off
  end(d: number, v: number, ok: boolean): void;
};

const SLOP = 6;

export function drag(
  el: HTMLElement,
  pick: (
    axis: "x" | "y",
    dir: 1 | -1,
    target: Element,
    at: Point
  ) => Track | null
) {
  let id = -1;
  let start: Point = { x: 0, y: 0 };
  let axis: "x" | "y" = "x";
  let track: Track | null = null;
  let z = 1;
  let zero = 0;
  let d = 0;
  let trail: { t: number; d: number }[] = [];

  const stop = (ok: boolean) => {
    id = -1;
    const was = track;
    track = null;
    if (!was) return;
    const now = performance.now();
    const old = trail.find(p => now - p.t < 90);
    const v = old && now > old.t ? (d - old.d) / (now - old.t) : 0;
    was.end(d, v, ok);
  };

  el.addEventListener(
    "touchstart",
    e => {
      // a second finger means pinching, not swiping
      if (e.touches.length > 1) return stop(false);
      const f = e.touches[0];
      id = f.identifier;
      start = { x: f.clientX, y: f.clientY };
      trail = [];
      d = 0;
    },
    { passive: true }
  );
  el.addEventListener(
    "touchmove",
    e => {
      const f = [...e.changedTouches].find(f => f.identifier === id);
      if (!f) return;
      const dx = f.clientX - start.x;
      const dy = f.clientY - start.y;
      if (!track) {
        if (Math.hypot(dx, dy) < SLOP) return;
        axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        const by = axis === "x" ? dx : dy;
        // once the browser is scrolling it can't be taken over anymore
        track = e.cancelable
          ? pick(axis, by > 0 ? 1 : -1, e.target as Element, start)
          : null;
        if (!track) return void (id = -1);
        z = zoomOf(el);
        zero = by;
      }
      e.preventDefault();
      d = ((axis === "x" ? dx : dy) - zero) / z;
      trail.push({ t: performance.now(), d });
      if (trail.length > 12) trail.shift();
      track.move(d);
    },
    { passive: false }
  );
  el.addEventListener("touchend", e => {
    if ([...e.changedTouches].some(f => f.identifier === id)) stop(true);
  });
  el.addEventListener("touchcancel", () => stop(false));
}

// whether something between the finger and `root` still has room to scroll that way
export function canScroll(
  target: Element,
  root: Element,
  axis: "x" | "y",
  dir: 1 | -1
) {
  for (let el: Element | null = target; el; el = el.parentElement) {
    const x = axis === "x";
    const room = x
      ? el.scrollWidth - el.clientWidth
      : el.scrollHeight - el.clientHeight;
    if (room > 1) {
      const s = getComputedStyle(el);
      const at = x ? el.scrollLeft : el.scrollTop;
      if (
        /auto|scroll/.test(x ? s.overflowX : s.overflowY) &&
        (dir > 0 ? at > 0 : at < room - 1)
      )
        return true;
    }
    if (el === root) break;
  }
  return false;
}

// let go without getting far enough: glide back to where it was
export function settle(el: HTMLElement) {
  const { translate, scale } = el.style;
  el.style.translate = el.style.scale = "";
  if (!reduced())
    el.animate(
      [
        { translate: translate || "0 0", scale: scale || "1" },
        { translate: "0 0", scale: "1" },
      ],
      { duration: 320, easing: EMPH }
    );
}

export const buzz = () => navigator.vibrate?.(8);

// a sheet at the bottom edge that can be pushed down to close it
export function pushDown(
  sheet: HTMLElement,
  scrim: HTMLElement,
  close: () => void
) {
  drag(sheet, (axis, dir, target) => {
    if (axis === "x" || dir < 0 || canScroll(target, sheet, "y", 1))
      return null;
    const size = sheet.offsetHeight;
    return {
      move(d) {
        const y = Math.max(0, d);
        sheet.style.translate = `0 ${y}px`;
        scrim.style.opacity = String(1 - y / size);
      },
      end(d, v, ok) {
        if (ok && (v > 0.5 || (d > size * 0.35 && v > -0.2))) return close();
        settle(sheet);
        scrim.style.opacity = "";
      },
    };
  });
}

type Act = {
  icon: Parameters<typeof icon>[0];
  label: string;
  kind: "good" | "bad";
  // flies out instead of coming back
  leaves?: boolean;
  run(): void;
};

// swipe a row sideways to do something with it. The action slides in behind the
// row and lights up at the point where letting go would do it
export function swipeRow(
  el: HTMLElement,
  acts: () => { left?: Act; right?: Act }
) {
  drag(el, (axis, dir, target) => {
    if (axis === "y" || target.closest("input")) return null;
    const act = dir < 0 ? acts().left : acts().right;
    if (!act) return null;
    const size = el.offsetWidth;
    const far = Math.min(140, size * 0.36);
    const back = h(
      "span",
      {
        class: `swipe ${act.kind} ${dir < 0 ? "l" : "r"}`,
        "aria-hidden": "true",
      },
      icon(act.icon, 20, 2),
      h("span", {}, act.label)
    );
    el.append(back);
    el.classList.add("swiping");
    let armed = false;
    return {
      move(d) {
        const by = Math.max(0, d * dir);
        el.style.translate = `${by * dir}px 0`;
        if (by > far !== armed) {
          armed = !armed;
          back.classList.toggle("armed", armed);
          if (armed) buzz();
        }
      },
      end(d, v, ok) {
        const go =
          ok && (armed ? v * dir > -0.3 : v * dir > 0.7 && d * dir > 40);
        const rest = () => {
          back.remove();
          el.classList.remove("swiping");
        };
        if (!go || !act.leaves) {
          settle(el);
          setTimeout(rest, reduced() ? 0 : 320);
          if (go) act.run();
          return;
        }
        const out = `${dir * 110}% 0`;
        const from = el.style.translate;
        el.style.translate = out;
        const done = () => {
          rest();
          act.run();
        };
        if (reduced()) return done();
        el.animate([{ translate: from }, { translate: out }], {
          duration: 180,
          easing: ACCEL,
        }).onfinish = done;
      },
    };
  });
}

// the thumb of a segmented switch can be dragged, not only tapped
export function slideSwitch(
  el: HTMLElement,
  count: () => number,
  pick: (at: number) => void
) {
  // whatever the switch sits in shouldn't start a swipe of its own
  el.addEventListener("touchstart", e => e.stopPropagation(), {
    passive: true,
  });
  drag(el, (axis, _dir, _target, at) => {
    if (axis === "y") return null;
    const r = el.getBoundingClientRect();
    const n = count();
    const z = zoomOf(el);
    const old = el.style.getPropertyValue("--at");
    const cell = (d: number) =>
      Math.min(
        n - 1,
        Math.max(0, ((at.x - r.left + d * z) / r.width) * n - 0.5)
      );
    let last = Math.round(+old);
    el.classList.add("dragging");
    return {
      move(d) {
        const c = cell(d);
        el.style.setProperty("--at", c.toFixed(3));
        if (Math.round(c) !== last) {
          last = Math.round(c);
          buzz();
        }
      },
      end(d, _v, ok) {
        el.classList.remove("dragging");
        // back first, so picking the one it was already on still settles
        const to = ok ? Math.round(cell(d)) : +old;
        el.style.setProperty("--at", String(to));
        if (to !== +old) pick(to);
      },
    };
  });
}
