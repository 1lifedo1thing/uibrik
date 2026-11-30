"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  animate,
  motion,
  motionValue,
  useMotionValue,
  useReducedMotion,
  type AnimationPlaybackControls,
  type MotionValue,
} from "motion/react";
import { cn } from "@/lib/utils";

// Gliding tooltip. Wrap a row of icon buttons and they share one tooltip that
// glides from button to button as the pointer moves across them, instead of
// closing and reopening at each one. Its width eases to the new label, and the
// labels sit side by side on one strip that slides in the direction of travel:
// the next label is placed right beside the others and the whole strip moves as
// one piece (a single spring), so labels can never drift into each other, however
// fast the pointer sweeps or turns back. The box
// clips whatever is outside it. A quiet highlight glides behind the hovered button
// and dips a touch while a button is pressed.
//
// Motion is layered so it reads as one object with weight: the highlight is
// the stiffest spring and arrives first, the tooltip follows a beat softer, and
// its labels ride the tooltip's own spring. All of them are critically damped
// (no overshoot), so a quick sweep across the row redirects mid-flight with its
// speed intact instead of restarting. Labels dim as they slide out of the box
// and brighten as they slide in, so the clip edge never cuts a solid word.
//
// The first tooltip waits a moment, so passing over the row doesn't set it off;
// once one is open, the next shows at once, and for a short grace period after
// the pointer leaves.
//
// Labels come from each button's data-tooltip or aria-label; a data-shortcut
// adds a key hint. The tooltip is visual only: the buttons' own labels are what
// screen readers hear.

export type GlidingTooltipProps = {
  /** Buttons or links with an aria-label or data-tooltip (and optional data-shortcut). */
  children: ReactNode;
  /** Which side of the row the tooltip sits on. */
  side?: "top" | "bottom";
  /** Milliseconds the pointer rests before the first tooltip shows. */
  delay?: number;
  /** Seconds the tooltip and highlight take to glide to a new button. */
  duration?: number;
  /** Gap between the button and the tooltip, px. */
  offset?: number;
  /** Glide a soft highlight behind the hovered button. */
  highlight?: boolean;
  /** Names the toolbar for screen readers. */
  label?: string;
  className?: string;
};

type Tip = { label: string; shortcut?: string; dir: number; glide: boolean };
// p: the label's fixed place on the strip; w: its width, once measured.
type Slide = { id: number; label: string; shortcut?: string; dir: number; p: MotionValue<number>; w: MotionValue<number> };

// Space between neighbouring labels on the strip, px.
const GAP = 16;

// Entrances: a long, soft landing (fast start, gentle settle). Exits: a quick,
// quiet ease-in, so leaving never competes with arriving.
const EASE_IN_PLACE = [0.16, 1, 0.3, 1] as const;
const EASE_AWAY = [0.4, 0, 0.7, 0.2] as const;
const spring = (s: number) => ({ type: "spring" as const, visualDuration: s, bounce: 0 });
// The highlight leads; the tooltip and its labels trail it slightly.
const LEAD = 0.8;
const TRAIL = 1.1;
const GRACE = 400;
const ITEMS = "[data-tooltip], button[aria-label], a[aria-label], [role=button][aria-label]";

// Sub-pixel width, rounded up so the box never cuts the last letter.
const w = (el: HTMLElement) => Math.ceil(el.getBoundingClientRect().width * 4) / 4;

export function GlidingTooltip({
  children,
  side = "top",
  delay = 500,
  duration = 0.28,
  offset = 8,
  highlight = true,
  label,
  className,
}: GlidingTooltipProps) {
  const reduce = !!useReducedMotion();
  const root = useRef<HTMLDivElement>(null);
  const hl = useRef<HTMLSpanElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);

  const [tip, setTip] = useState<Tip | null>(null);
  const [strip, setStrip] = useState<Slide[]>([]);
  const stripX = useMotionValue(0);
  const slideId = useRef(0);
  const current = useRef<HTMLElement | null>(null);
  const shown = useRef({ tip: false, hl: false });
  const closedAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastCenter = useRef<number | null>(null);
  const boxW = useRef<number | null>(null);
  const motions = useRef<{ hl: AnimationPlaybackControls[]; tip: AnimationPlaybackControls[] }>({ hl: [], tip: [] });

  useEffect(() => () => clearTimeout(timer.current), []);

  const t = useCallback((ms = 1) => (reduce ? { duration: 0 } : spring(duration * ms)), [reduce, duration]);

  const rectOf = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const o = root.current!.getBoundingClientRect();
    return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height };
  };

  const moveHighlight = useCallback(
    (el: HTMLElement) => {
      const h = hl.current;
      if (!h || !highlight) return;
      const r = rectOf(el);
      motions.current.hl.forEach((c) => c.stop());
      if (shown.current.hl) {
        motions.current.hl = [
          animate(h, { x: r.x, y: r.y, width: r.w, height: r.h }, t(LEAD)),
          animate(h, { opacity: 1 }, { duration: 0.12 }),
        ];
      } else {
        Object.assign(h.style, { width: `${r.w}px`, height: `${r.h}px`, transform: `translate(${r.x}px, ${r.y}px)` });
        motions.current.hl = [animate(h, { x: r.x, y: r.y, opacity: [0, 1] }, { duration: reduce ? 0 : 0.15 })];
      }
      shown.current.hl = true;
    },
    [highlight, t, reduce],
  );

  const showTip = useCallback(
    (el: HTMLElement) => {
      const text = el.dataset.tooltip ?? el.getAttribute("aria-label");
      const g = wrap.current;
      if (!text || !g) return;
      const r = rectOf(el);
      const cx = r.x + r.w / 2;
      const y = side === "top" ? r.y - offset : r.y + r.h + offset;
      const glide = shown.current.tip;
      const dir = lastCenter.current === null ? 0 : Math.sign(cx - lastCenter.current);
      lastCenter.current = cx;
      motions.current.tip.forEach((c) => c.stop());
      if (glide) {
        motions.current.tip = [
          animate(g, { x: cx, y }, t(TRAIL)),
          animate(g, { opacity: 1, filter: "blur(0px)" }, { duration: 0.12 }),
        ];
      } else {
        // The first tooltip appears in place, easing out from the button.
        const from = side === "top" ? y + 4 : y - 4;
        motions.current.tip = [
          animate(
            g,
            { x: [cx, cx], y: reduce ? y : [from, y], opacity: [0, 1], filter: reduce ? "none" : ["blur(2px)", "blur(0px)"] },
            { duration: reduce ? 0.1 : 0.32, ease: EASE_IN_PLACE },
          ),
        ];
      }
      shown.current.tip = true;
      setTip({ label: text, shortcut: el.dataset.shortcut, dir, glide });
      const slide: Slide = { id: ++slideId.current, label: text, shortcut: el.dataset.shortcut, dir, p: motionValue(0), w: motionValue(0) };
      // A fresh tooltip starts with one label; a glide adds the next beside the last.
      setStrip((prev) => (glide && !reduce && dir !== 0 ? [...prev.slice(-3), slide] : [slide]));
    },
    [side, offset, t, reduce],
  );

  const hideTip = useCallback(() => {
    clearTimeout(timer.current);
    if (!shown.current.tip) return;
    shown.current.tip = false;
    closedAt.current = performance.now();
    const g = wrap.current;
    if (!g) return;
    motions.current.tip.forEach((c) => c.stop());
    const lift = side === "top" ? 3 : -3;
    motions.current.tip = [
      animate(g, { opacity: 0, filter: reduce ? "none" : "blur(2px)" }, { duration: 0.14, ease: EASE_AWAY }),
      ...(reduce ? [] : [animate(g, { y: `+=${lift}` }, { duration: 0.14, ease: EASE_AWAY })]),
    ];
  }, [side, reduce]);

  const hideAll = useCallback(() => {
    hideTip();
    current.current = null;
    lastCenter.current = null;
    const h = hl.current;
    if (h && shown.current.hl) {
      shown.current.hl = false;
      motions.current.hl.forEach((c) => c.stop());
      motions.current.hl = [animate(h, { opacity: 0 }, { duration: 0.16, ease: EASE_AWAY })];
    }
  }, [hideTip]);

  const enter = useCallback(
    (el: HTMLElement, instant: boolean) => {
      if (el === current.current) return;
      current.current = el;
      moveHighlight(el);
      clearTimeout(timer.current);
      const warm = shown.current.tip || performance.now() - closedAt.current < GRACE;
      if (instant || warm || delay === 0) showTip(el);
      else timer.current = setTimeout(() => current.current === el && showTip(el), delay);
    },
    [moveHighlight, showTip, delay],
  );

  const itemOf = (target: EventTarget | null) => {
    const el = (target as HTMLElement | null)?.closest?.(ITEMS) as HTMLElement | null;
    return el && root.current?.contains(el) && !el.matches(":disabled") ? el : null;
  };

  const onPointerOver = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    const el = itemOf(e.target);
    if (el) enter(el, false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      hideTip();
      return;
    }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const items = Array.from(root.current?.querySelectorAll<HTMLElement>(ITEMS) ?? []).filter((el) => !el.matches(":disabled"));
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    items[(i + (e.key === "ArrowRight" ? 1 : items.length - 1)) % items.length]?.focus();
  };

  // The box eases from the width it has right now (mid-glide, during a sweep) to
  // the new label's, so a quick run across the row never snaps back first.
  const widthAnim = useRef<AnimationPlaybackControls | null>(null);
  useLayoutEffect(() => {
    const b = box.current;
    if (!b || !tip) return;
    // The box always carries an explicit width, so right after a new label
    // renders it still shows the old (or mid-glide) width, ready to ease from.
    const now = b.style.width ? w(b) : null;
    widthAnim.current?.stop();
    // Labels sit on an absolutely placed strip, so the box takes the newest
    // label's width plus its padding.
    const labels = b.querySelectorAll<HTMLElement>("[data-slide]");
    const newest = labels[labels.length - 1];
    if (!newest) return;
    const to = Math.ceil((newest.getBoundingClientRect().width + 16) * 4) / 4;
    boxW.current = to;
    if (!tip.glide || now === null || reduce || Math.abs(now - to) < 0.5) {
      b.style.width = `${to}px`;
      return;
    }
    b.style.width = `${now}px`;
    widthAnim.current = animate(b, { width: to }, t(TRAIL));
  }, [tip, reduce, t]);

  useEffect(() => () => widthAnim.current?.stop(), []);

  // Place the newest label past the far edge of the others on the side you're
  // heading (never on top of one, even when the pointer turns back), then slide
  // the strip so it lands in view. Labels that have left are dropped once it lands.
  useLayoutEffect(() => {
    const b = box.current;
    const next = strip[strip.length - 1];
    if (!b || !next) return;
    // Several labels can arrive in one render on a fast sweep, so place every
    // label not yet placed, in order, each beside the ones before it.
    const elOf = (s: Slide) => b.querySelector<HTMLElement>(`[data-slide="${s.id}"]`);
    let placed = strip.filter((s) => s.w.get() > 0);
    for (const s of strip) {
      if (s.w.get() > 0) continue;
      const el = elOf(s);
      if (!el) continue;
      const width = el.getBoundingClientRect().width;
      if (placed.length === 0) {
        s.p.set(0);
        stripX.jump(0);
      } else {
        const right = Math.max(...placed.map((o) => o.p.get() + o.w.get()));
        const left = Math.min(...placed.map((o) => o.p.get()));
        s.p.set(s.dir >= 0 ? right + GAP : left - width - GAP);
      }
      s.w.set(width);
      placed = [...placed, s];
    }
    // Each label keeps its fixed place on the strip; only the strip moves.
    const els = strip.map((s) => [s, elOf(s)] as const);
    els.forEach(([s, el]) => el && (el.style.left = `${s.p.get()}px`));
    // Labels dim with distance from the box's start, so the clip edge only ever
    // cuts a fading word.
    const fade = (v: number) =>
      els.forEach(([s, el]) => {
        if (!el) return;
        const span = (s.w.get() || 40) + GAP;
        el.style.opacity = String(1 - 0.85 * Math.min(1, Math.abs(v + s.p.get()) / span) ** 1.4);
      });
    if (strip.length > 1) {
      animate(stripX, -next.p.get(), spring(duration * TRAIL)).then(() => setStrip((all) => all.filter((s) => s.id >= next.id)));
    }
    fade(stripX.get());
    return stripX.on("change", fade);
  }, [strip, duration, stripX]);

  return (
    <div
      ref={root}
      role="toolbar"
      aria-label={label}
      onPointerOver={onPointerOver}
      onPointerLeave={hideAll}
      onPointerDown={(e) => {
        hideTip();
        const h = hl.current;
        if (h && !reduce && itemOf(e.target)) animate(h, { scale: 0.92 }, { duration: 0.1, ease: "easeOut" });
      }}
      onPointerUp={() => {
        const h = hl.current;
        if (h) animate(h, { scale: 1 }, reduce ? { duration: 0 } : spring(0.25));
      }}
      onKeyDown={onKeyDown}
      onFocus={(e) => {
        const el = itemOf(e.target);
        if (el && el.matches(":focus-visible")) enter(el, true);
      }}
      onBlur={(e) => {
        if (!root.current?.contains(e.relatedTarget as Node | null)) hideAll();
      }}
      className={cn("relative inline-flex", className)}
    >
      {highlight && (
        <span
          ref={hl}
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 rounded-[10px] bg-foreground/[0.07] opacity-0 dark:bg-foreground/[0.1]"
        />
      )}
      <div className="relative flex items-center gap-[inherit]">{children}</div>
      <div ref={wrap} aria-hidden className="pointer-events-none absolute top-0 left-0 z-50 opacity-0">
        <div
          ref={box}
          className={cn(
            "relative h-6 -translate-x-1/2 overflow-clip rounded-lg bg-foreground text-xs font-medium whitespace-nowrap text-background",
            side === "top" && "-translate-y-full",
          )}
        >
          <motion.div className="absolute inset-y-0 left-2" style={{ x: stripX }}>
            {strip.map((slide) => (
              <SlideLabel key={slide.id} slide={slide} />
            ))}
          </motion.div>
        </div>
      </div>
    </div>
  );
}

// One label on the strip, at its fixed place (set when it's placed).
function SlideLabel({ slide }: { slide: Slide }) {
  return (
    <span data-slide={slide.id} className="absolute inset-y-0 left-0 flex w-max items-center gap-1.5">
      {slide.label}
      {slide.shortcut && (
        <kbd className="rounded-[5px] bg-background/15 px-1 font-sans text-[11px] leading-4 text-background/70">
          {slide.shortcut}
        </kbd>
      )}
    </span>
  );
}
