"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import {
  AnimatePresence,
  animate,
  motion,
  motionValue,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from "motion/react";
import { IconSquareRoundedArrowUpFilled } from "@tabler/icons-react";
import { cn } from "@/lib/utils";

// Tear-off tabs. Drag a tab sideways and the others step aside to reorder.
// Drag it down and it resists, then pops free: the tab itself grows into a
// floating window, its label becoming the window's title bar and its page
// opening underneath. Carry the window back over the bar and it shrinks back
// into a tab under your pointer while a gap opens where it will land; let go
// and it settles into the gap, pixel for pixel where the tab will sit.
//
// One object throughout: the window at tab size is drawn exactly like a tab
// (same fill, corners, padding and label), so the hand-offs in both directions
// have nothing to swap.

export type TearTab = {
  id: string;
  title: string;
  icon?: ReactNode;
  content: ReactNode;
};

export type TearOffTabsProps = {
  tabs: TearTab[];
  /** Height of the page area, px. */
  height?: number;
  /** Size of a torn-off window, px. */
  windowSize?: { width: number; height: number };
  /** How far a tab is pulled down before it tears free, px. */
  threshold?: number;
  className?: string;
};

type Win = {
  id: string;
  x: MotionValue<number>;
  y: MotionValue<number>;
  w: MotionValue<number>;
  h: MotionValue<number>;
  /** 0 at tab size, 1 as a full window: drives the fill, corners and contents. */
  open: MotionValue<number>;
  tabW: number;
};

type Drag =
  | { kind: "tab"; id: string; pointer: number; startY: number; grabX: number; grabY: number; tabW: number }
  | { kind: "win"; id: string; pointer: number; grabX: number; grabY: number; away: boolean; popUntil: number; small: boolean };

const TAB_H = 32;
const TAB_R = 10;
const WIN_R = 14;
const BAR_GAP = 4;

// Motion, one system. Things that move with the hand are critically damped
// springs (no overshoot) so they can be redirected mid-flight; fades have a
// soft landing coming in and a quick, quiet exit going out.
const spring = (s: number) => ({ type: "spring" as const, visualDuration: s, bounce: 0 });
const MOTION = {
  reorder: spring(0.3),
  settle: spring(0.34),
  grow: spring(0.46),
  shrink: spring(0.34),
  pop: spring(0.2),
  gap: spring(0.3),
};
const EASE_IN = [0.16, 1, 0.3, 1] as const;
const EASE_OUT = [0.4, 0, 0.7, 0.2] as const;
const LAND_EASE = [0.3, 0.9, 0.3, 1] as const;
const POP_MS = 220;

// A pull that resists more the further it goes, so the tear reads as giving way.
const resist = (d: number, limit: number) => Math.sign(d) * limit * 0.5 * (1 - Math.exp(-Math.abs(d) / (limit * 0.8)));

export function TearOffTabs({ tabs, height = 360, windowSize = { width: 300, height: 210 }, threshold = 36, className }: TearOffTabsProps) {
  const reduce = !!useReducedMotion();
  const [order, setOrder] = useState(() => tabs.map((t) => t.id));
  const [active, setActive] = useState(tabs[0]?.id ?? "");
  const [wins, setWins] = useState<Win[]>([]);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ index: number; width: number } | null>(null);
  // True in the render where a window becomes a tab: its gap goes at once,
  // since the tab now fills that exact space.
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    if (!landed) return;
    const id = requestAnimationFrame(() => setLanded(false));
    return () => cancelAnimationFrame(id);
  }, [landed]);

  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const gap = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const docking = useRef(new Set<string>());
  const dx = useMotionValue(0);
  const dy = useMotionValue(0);

  const byId = (id: string) => tabs.find((t) => t.id === id);
  const m = useCallback((k: keyof typeof MOTION) => (reduce ? { duration: 0 } : MOTION[k]), [reduce]);
  const rootBox = () => root.current?.getBoundingClientRect() ?? new DOMRect();

  // Keep the dragged tab under the pointer as the row reorders around it.
  const placeTab = useCallback(() => {
    const d = drag.current;
    const el = d?.kind === "tab" ? tabRefs.current.get(d.id) : null;
    const b = bar.current;
    if (!d || d.kind !== "tab" || !el || !b) return;
    dx.set(pointer.current.x - b.getBoundingClientRect().left - d.grabX - el.offsetLeft);
  }, [dx]);

  useLayoutEffect(() => {
    placeTab();
  }, [order, placeTab]);

  // Size: grow into a window, or shrink back to exactly a tab.
  const resize = useCallback(
    (win: Win, toWindow: boolean) => {
      animate(win.w, toWindow ? windowSize.width : win.tabW, m(toWindow ? "grow" : "shrink"));
      animate(win.h, toWindow ? windowSize.height : TAB_H, m(toWindow ? "grow" : "shrink"));
      animate(
        win.open,
        toWindow ? 1 : 0,
        reduce ? { duration: 0 } : toWindow ? { duration: 0.34, ease: EASE_IN, delay: 0.08 } : { duration: 0.14, ease: EASE_OUT },
      );
    },
    [m, reduce, windowSize.width, windowSize.height],
  );

  // Where the window should be for the current pointer. The grab point slides
  // with the size, so a window shrinking to a tab stays under the pointer.
  const target = useCallback(
    (win: Win, d: Extract<Drag, { kind: "win" }>) => {
      const o = rootBox();
      // How open the window is, by width: 0 at tab size, 1 at full size.
      const k = Math.min(1, Math.max(0, (win.w.get() - win.tabW) / Math.max(1, windowSize.width - win.tabW)));
      // At tab size the grab point has to sit inside the tab; at full size it's where it was grabbed.
      const tabGrab = d.grabX <= win.tabW - 10 ? d.grabX : Math.min(Math.max(d.grabX * (win.tabW / windowSize.width), 14), win.tabW - 14);
      const gx = tabGrab + (d.grabX - tabGrab) * k;
      const x = Math.min(Math.max(0, o.width - win.w.get()), Math.max(0, pointer.current.x - o.left - gx));
      const y = Math.min(Math.max(0, o.height - TAB_H), Math.max(0, pointer.current.y - o.top - d.grabY));
      return { x, y };
    },
    [windowSize.width],
  );

  const follow = useCallback(
    (win: Win) => {
      const d = drag.current;
      if (!d || d.kind !== "win" || d.id !== win.id) return null;
      const to = target(win, d);
      if (!reduce && performance.now() < d.popUntil) {
        // Just torn free: catch up with the pointer instead of jumping to it.
        animate(win.x, to.x, MOTION.pop);
        animate(win.y, to.y, MOTION.pop);
      } else {
        win.x.stop();
        win.y.stop();
        win.x.set(to.x);
        win.y.set(to.y);
      }
      return to;
    },
    [target, reduce],
  );

  // While a window is dragged its size may be changing; keep it under the pointer.
  useEffect(() => {
    const win = wins.find((w) => w.id === dragging);
    if (!win) return;
    return win.w.on("change", () => follow(win));
  }, [dragging, wins, follow]);

  const tear = (d: Extract<Drag, { kind: "tab" }>) => {
    const el = tabRefs.current.get(d.id);
    if (!el) return;
    const o = rootBox();
    const r = el.getBoundingClientRect();
    const win: Win = {
      id: d.id,
      x: motionValue(r.left - o.left),
      y: motionValue(r.top - o.top),
      w: motionValue(r.width),
      h: motionValue(r.height),
      open: motionValue(0),
      tabW: r.width,
    };
    const rest = order.filter((id) => id !== d.id);
    setOrder(rest);
    if (active === d.id) setActive(rest[Math.min(order.indexOf(d.id), rest.length - 1)] ?? "");
    setWins((ws) => [...ws, win]);
    dx.set(0);
    dy.set(0);
    // A fresh window has to clear the bar once before it can dock again.
    drag.current = { kind: "win", id: d.id, pointer: d.pointer, grabX: d.grabX, grabY: d.grabY, away: false, popUntil: performance.now() + POP_MS, small: false };
    setDragging(d.id);
    resize(win, true);
    follow(win);
  };

  const slotFor = (px: number) => {
    const els = order.map((id) => tabRefs.current.get(id)).filter(Boolean) as HTMLButtonElement[];
    for (let i = 0; i < els.length; i++) {
      const r = els[i].getBoundingClientRect();
      if (px < r.left + r.width / 2) return i;
    }
    return els.length;
  };

  // Judged by where the window is heading (the pointer), not where its spring is.
  const overBar = (y: number, margin = 18) => {
    const b = bar.current?.getBoundingClientRect();
    if (!b) return false;
    const cy = rootBox().top + y + TAB_H / 2;
    return cy > b.top - margin && cy < b.bottom + margin && pointer.current.x > b.left && pointer.current.x < b.right;
  };

  const dock = (win: Win, index: number) => {
    if (docking.current.has(win.id)) return;
    docking.current.add(win.id);
    setDropAt({ index, width: win.tabW });
    resize(win, false);
    // Once the gap is in the row, land in it, then become a tab again.
    requestAnimationFrame(() => {
      const g = gap.current?.getBoundingClientRect();
      const o = rootBox();
      const tx = g ? g.left - o.left : win.x.get();
      const ty = g ? g.top - o.top : win.y.get();
      // A timed curve, not a spring: the hand-off happens the frame it visibly lands.
      const land = reduce ? { duration: 0 } : { duration: 0.34, ease: LAND_EASE };
      win.w.stop();
      win.h.stop();
      Promise.all([animate(win.x, tx, land), animate(win.y, ty, land), animate(win.w, win.tabW, land), animate(win.h, TAB_H, land)]).then(() => {
        setOrder((o2) => {
          const next = o2.filter((x) => x !== win.id);
          next.splice(Math.min(index, next.length), 0, win.id);
          return next;
        });
        setActive(win.id);
        setWins((ws) => ws.filter((w) => w.id !== win.id));
        setLanded(true);
        setDropAt(null);
        docking.current.delete(win.id);
      });
    });
  };

  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    pointer.current = { x: e.clientX, y: e.clientY };
    if (d.kind === "tab") {
      const pull = e.clientY - d.startY;
      if (Math.abs(pull) > threshold) return tear(d);
      dy.set(resist(pull, threshold));
      placeTab();
      const me = order.indexOf(d.id);
      const cx = e.clientX - d.grabX + d.tabW / 2;
      for (let i = 0; i < order.length; i++) {
        const el = tabRefs.current.get(order[i]);
        if (i === me || !el) continue;
        const r = el.getBoundingClientRect();
        const mid = r.left + r.width / 2;
        if ((i > me && cx > mid) || (i < me && cx < mid)) {
          const next = order.filter((x) => x !== d.id);
          next.splice(i, 0, d.id);
          setOrder(next);
          break;
        }
      }
      return;
    }
    const win = wins.find((w) => w.id === d.id);
    const to = win && follow(win);
    if (!win || !to) return;
    if (!d.away && !overBar(to.y, 40)) d.away = true;
    if (d.away && overBar(to.y)) {
      const index = slotFor(e.clientX);
      if (dropAt?.index !== index) setDropAt({ index, width: win.tabW });
      if (!d.small) {
        d.small = true;
        resize(win, false);
      }
    } else {
      if (dropAt) setDropAt(null);
      if (d.small) {
        d.small = false;
        resize(win, true);
      }
    }
  };

  const onUp = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    drag.current = null;
    setDragging(null);
    if (d.kind === "tab") {
      animate(dx, 0, m("settle"));
      animate(dy, 0, m("settle"));
      return;
    }
    const win = wins.find((w) => w.id === d.id);
    if (win && dropAt) dock(win, dropAt.index);
  };

  // Window listeners read the latest handlers through a ref.
  const handlers = useRef({ onMove, onUp });
  useLayoutEffect(() => {
    handlers.current = { onMove, onUp };
  });
  useEffect(() => {
    const move = (e: PointerEvent) => handlers.current.onMove(e);
    const up = (e: PointerEvent) => handlers.current.onUp(e);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);

  const startTab = (e: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (e.button !== 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    pointer.current = { x: e.clientX, y: e.clientY };
    drag.current = { kind: "tab", id, pointer: e.pointerId, startY: e.clientY, grabX: e.clientX - r.left, grabY: e.clientY - r.top, tabW: r.width };
    dx.stop();
    dy.stop();
    dx.set(0);
    dy.set(0);
    setDragging(id);
    setActive(id);
  };

  const startWin = (e: ReactPointerEvent<HTMLDivElement>, win: Win) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button") || docking.current.has(win.id)) return;
    const o = rootBox();
    pointer.current = { x: e.clientX, y: e.clientY };
    drag.current = { kind: "win", id: win.id, pointer: e.pointerId, grabX: e.clientX - o.left - win.x.get(), grabY: e.clientY - o.top - win.y.get(), away: true, popUntil: 0, small: false };
    setDragging(win.id);
    setWins((ws) => [...ws.filter((w) => w !== win), win]);
  };

  // Keyboard: Shift+ArrowDown tears the focused tab into a window in the middle.
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (!(e.shiftKey && e.key === "ArrowDown")) return;
    e.preventDefault();
    const el = tabRefs.current.get(id);
    if (!el) return;
    const o = rootBox();
    pointer.current = { x: o.left + o.width / 2, y: o.top + o.height / 2 - windowSize.height / 2 + TAB_H / 2 };
    tear({ kind: "tab", id, pointer: -1, startY: 0, grabX: el.offsetWidth / 2, grabY: TAB_H / 2, tabW: el.offsetWidth });
    drag.current = null;
    setDragging(null);
  };

  const shown = byId(active);

  return (
    <div
      ref={root}
      className={cn(
        "relative w-full touch-none rounded-3xl bg-(--tt-tint) p-2 text-sm text-foreground select-none [--tt-panel:#ffffff] [--tt-tint:#f0f0f0] [--tt-win:#e6e6e7] dark:[--tt-panel:#0c0c0c] dark:[--tt-tint:#161616] dark:[--tt-win:#262626]",
        className,
      )}
    >
      <div ref={bar} role="tablist" aria-label="Pages" className="flex h-10 items-center gap-1 overflow-x-clip pb-2">
        <AnimatePresence initial={false} custom={landed}>
          {order.flatMap((id, i) => {
            const tab = byId(id);
            if (!tab) return [];
            const on = id === active;
            const isDrag = dragging === id;
            const out: ReactNode[] = [];
            if (dropAt?.index === i) out.push(<Gap key="gap" ref={gap} width={dropAt.width} reduce={reduce} />);
            out.push(
              <motion.button
                key={id}
                ref={(el: HTMLButtonElement | null) => {
                  if (el) tabRefs.current.set(id, el);
                  else tabRefs.current.delete(id);
                }}
                type="button"
                role="tab"
                aria-selected={on}
                aria-keyshortcuts="Shift+ArrowDown"
                layout={isDrag ? false : "position"}
                transition={m("reorder")}
                onPointerDown={(e) => startTab(e, id)}
                onClick={() => setActive(id)}
                onKeyDown={(e) => onTabKey(e, id)}
                style={isDrag ? { x: dx, y: dy, zIndex: 10, borderRadius: TAB_R } : { borderRadius: TAB_R }}
                className={cn(
                  "relative flex h-8 shrink-0 cursor-grab items-center gap-1.5 px-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 active:cursor-grabbing [&_svg]:size-4",
                  on ? "bg-(--tt-panel) text-foreground" : "text-foreground/55 hover:bg-foreground/[0.05] hover:text-foreground/80",
                )}
              >
                {tab.icon}
                {tab.title}
              </motion.button>,
            );
            return out;
          })}
          {dropAt && dropAt.index >= order.length && <Gap key="gap" ref={gap} width={dropAt.width} reduce={reduce} />}
        </AnimatePresence>
      </div>

      <div className="relative overflow-clip rounded-[18px] bg-(--tt-panel)" style={{ height }}>
        <AnimatePresence mode="popLayout" initial={false}>
          {shown ? (
            <motion.div
              key={shown.id}
              className="absolute inset-0"
              initial={{ opacity: 0, y: reduce ? 0 : 6, filter: reduce ? "none" : "blur(2px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: reduce ? 0.1 : 0.32, delay: reduce ? 0 : 0.06, ease: EASE_IN } }}
              exit={{ opacity: 0, transition: { duration: 0.08, ease: EASE_OUT } }}
            >
              {shown.content}
            </motion.div>
          ) : (
            <motion.p
              key="empty"
              className="grid size-full place-items-center text-foreground/45"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: 0.3, delay: 0.1 } }}
              exit={{ opacity: 0, transition: { duration: 0.08 } }}
            >
              Every page is in its own window
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      {/* Torn-off windows float over the whole frame. */}
      <div className="pointer-events-none absolute inset-0 z-20">
        {wins.map((win) => {
          const tab = byId(win.id);
          if (!tab) return null;
          return (
            <Window
              key={win.id}
              win={win}
              tab={tab}
              size={windowSize}
              grabbing={dragging === win.id}
              onGrab={(e) => startWin(e, win)}
              onDock={() => dock(win, order.length)}
            />
          );
        })}
      </div>
    </div>
  );
}

function Window({
  win,
  tab,
  size,
  grabbing,
  onGrab,
  onDock,
}: {
  win: Win;
  tab: TearTab;
  size: { width: number; height: number };
  grabbing: boolean;
  onGrab: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onDock: () => void;
}) {
  // At tab size it is drawn exactly as an active tab: the panel fill and the
  // tab's corners. Opening, the window's own tint and corners fade in over it.
  const radius = useTransform(win.open, [0, 1], [TAB_R, WIN_R]);
  const body = useTransform(win.open, [0, 0.4, 1], [0, 0, 1]);
  const lift = useTransform(win.open, [0, 1], [4, 0]);
  return (
    <motion.div
      role="dialog"
      aria-label={tab.title}
      className="pointer-events-auto absolute top-0 left-0 overflow-clip bg-(--tt-panel)"
      style={{ x: win.x, y: win.y, width: win.w, height: win.h, borderRadius: radius }}
    >
      <motion.div aria-hidden className="absolute inset-0 bg-(--tt-win)" style={{ opacity: win.open }} />
      <div
        onPointerDown={onGrab}
        className={cn(
          "relative flex h-8 items-center gap-1.5 px-3 font-medium whitespace-nowrap text-foreground [&_svg]:size-4 [&_svg]:shrink-0",
          grabbing ? "cursor-grabbing" : "cursor-grab",
        )}
      >
        {tab.icon}
        <span className="truncate">{tab.title}</span>
        <motion.button
          type="button"
          aria-label={`Move ${tab.title} back to the tabs`}
          onClick={onDock}
          style={{ opacity: win.open }}
          className="absolute top-1 right-1 grid size-6 cursor-pointer place-items-center rounded-md text-foreground/50 outline-none hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-neutral-400 [&_svg]:size-4"
        >
          <IconSquareRoundedArrowUpFilled />
        </motion.button>
      </div>
      <motion.div
        className="absolute right-1 bottom-1 left-1 overflow-clip rounded-[10px] bg-(--tt-panel)"
        style={{ top: TAB_H, opacity: body, y: lift }}
      >
        {/* Laid out at the final size, so nothing reflows while the window grows. */}
        <div className="absolute top-0 left-0" style={{ width: size.width - 8, height: size.height - TAB_H - 4 }}>
          {tab.content}
        </div>
      </motion.div>
    </motion.div>
  );
}

// The opening a window will land in. It starts with a negative margin that
// cancels the row's gap, so neighbours don't nudge on its first frame.
function Gap({ width, reduce, ref }: { width: number; reduce: boolean; ref?: Ref<HTMLDivElement> }) {
  return (
    <motion.div
      ref={ref}
      aria-hidden
      className="h-8 shrink-0 bg-foreground/[0.05]"
      style={{ borderRadius: TAB_R }}
      variants={{
        hidden: { width: 0, marginRight: -BAR_GAP, opacity: 0 },
        shown: { width, marginRight: 0, opacity: 1 },
        // Landed: the tab takes the gap's place in the same frame.
        gone: (landed: boolean) =>
          landed ? { width: 0, marginRight: -BAR_GAP, opacity: 0, transition: { duration: 0 } } : { width: 0, marginRight: -BAR_GAP, opacity: 0 },
      }}
      initial="hidden"
      animate="shown"
      exit="gone"
      transition={reduce ? { duration: 0 } : { ...MOTION.gap, opacity: { duration: 0.2 } }}
    />
  );
}
