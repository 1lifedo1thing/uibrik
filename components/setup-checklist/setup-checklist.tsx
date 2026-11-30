"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, LayoutGroup, animate, motion, useReducedMotion } from "motion/react";
import { IconChevronDown } from "@tabler/icons-react";
import { cn } from "@/lib/utils";

// Setup checklist. An onboarding list beside a progress ring with one segment
// per task. Finishing a task plays one gesture: its check draws, the row folds
// away, and a dot lifts off the check and flies along a curve into the ring,
// where its segment fills and the count rolls on. When the last dot lands the
// segments close into one ring, the list folds away and the card settles into
// a "You're all set" state with a check drawn inside the ring.
//
// Finished tasks wait under "Done", where unticking one brings it back (its
// segment drains) so a slip is never final.

export type SetupTask = {
  id: string;
  title: string;
  description?: string;
  /** A button on the row, e.g. to start the task. */
  action?: { label: string; onClick?: () => void };
};

export type SetupChecklistProps = {
  tasks: SetupTask[];
  /** Ids of finished tasks, controlled. */
  value?: string[];
  /** Ids of finished tasks on mount, uncontrolled. */
  defaultValue?: string[];
  onValueChange?: (done: string[]) => void;
  /** Called once when the last task is finished. */
  onComplete?: () => void;
  title?: string;
  /** Shown once everything is done. */
  doneTitle?: string;
  doneDescription?: string;
  /** Seconds the dot takes to fly into the ring; the rest of the gesture scales with it. */
  duration?: number;
  className?: string;
};

const EASE = [0.16, 1, 0.3, 1] as const;
const FLY = [0.55, 0, 0.25, 1] as const;
const GREEN = "#16a35a";
const SIZE = 44;
const STROKE = 4;
const R = (SIZE - STROKE) / 2;
const GAP_DEG = 14;

// An arc of the ring from one angle to another, in degrees from 12 o'clock.
const arc = (from: number, to: number, r = R, c = SIZE / 2) => {
  const p = (deg: number) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return `${(c + r * Math.cos(a)).toFixed(3)} ${(c + r * Math.sin(a)).toFixed(3)}`;
  };
  return `M ${p(from)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${p(to)}`;
};

// A point on the ring, for where a segment's dot lands.
const pointAt = (deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return { x: SIZE / 2 + R * Math.cos(a), y: SIZE / 2 + R * Math.sin(a) };
};

function Ring({ total, lit, closed, reduce }: { total: number; lit: number; closed: boolean; reduce: boolean }) {
  const step = 360 / Math.max(1, total);
  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="size-full -rotate-0 overflow-visible" aria-hidden>
      {Array.from({ length: total }, (_, i) => {
        const d = arc(i * step + GAP_DEG / 2, (i + 1) * step - GAP_DEG / 2);
        return (
          <g key={i}>
            <path d={d} fill="none" strokeWidth={STROKE} strokeLinecap="round" className="stroke-foreground/10" />
            <motion.path
              d={d}
              fill="none"
              stroke={GREEN}
              strokeWidth={STROKE}
              strokeLinecap="round"
              initial={false}
              animate={{ pathLength: i < lit ? 1 : 0, opacity: i < lit ? 1 : 0 }}
              transition={reduce ? { duration: 0 } : { pathLength: { duration: 0.38, ease: EASE }, opacity: { duration: 0.1 } }}
            />
          </g>
        );
      })}
      {/* When everything is done the gaps close: one full ring draws over the segments. */}
      <motion.circle
        cx={SIZE / 2}
        cy={SIZE / 2}
        r={R}
        fill="none"
        stroke={GREEN}
        strokeWidth={STROKE}
        transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
        initial={false}
        animate={{ pathLength: closed ? 1 : 0, opacity: closed ? 1 : 0 }}
        transition={reduce ? { duration: 0 } : { pathLength: { duration: 0.5, ease: EASE }, opacity: { duration: 0.12 } }}
      />
    </svg>
  );
}

function Check({ on, reduce, onClick, label }: { on: boolean; reduce: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className="relative grid size-5 shrink-0 cursor-pointer place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2 focus-visible:ring-offset-(--sc-card)"
    >
      <span className="absolute inset-0 rounded-full bg-foreground/[0.09] transition-colors hover:bg-foreground/[0.14]" />
      <motion.span
        className="absolute inset-0 rounded-full"
        style={{ backgroundColor: GREEN }}
        initial={false}
        animate={{ opacity: on ? 1 : 0 }}
        transition={{ duration: reduce ? 0 : 0.18 }}
      />
      <svg viewBox="0 0 20 20" className="relative size-5" aria-hidden>
        <motion.path
          d="M6 10.4 8.7 13 14 7.5"
          fill="none"
          stroke="white"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={false}
          animate={{ pathLength: on ? 1 : 0, opacity: on ? 1 : 0 }}
          transition={reduce ? { duration: 0 } : { pathLength: { duration: 0.26, ease: EASE, delay: 0.05 }, opacity: { duration: 0.05 } }}
        />
      </svg>
    </button>
  );
}

// Digits that roll up or down to a new count.
function Count({ value, reduce }: { value: number; reduce: boolean }) {
  const [last, setLast] = useState(value);
  const [dir, setDir] = useState(1);
  if (last !== value) {
    setDir(value > last ? 1 : -1);
    setLast(value);
  }
  return (
    <span className="relative inline-grid overflow-clip tabular-nums">
      <AnimatePresence mode="popLayout" initial={false} custom={dir}>
        <motion.span
          key={value}
          custom={dir}
          variants={{
            enter: (d: number) => ({ y: reduce ? 0 : `${d * 70}%`, opacity: 0 }),
            center: { y: 0, opacity: 1 },
            leave: (d: number) => ({ y: reduce ? 0 : `${d * -70}%`, opacity: 0 }),
          }}
          initial="enter"
          animate="center"
          exit="leave"
          transition={{ duration: reduce ? 0.1 : 0.32, ease: EASE }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

// Eases to its content's height instead of snapping, without scaling anything.
function AutoHeight({ children, transition }: { children: ReactNode; transition: object }) {
  const inner = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number | "auto">("auto");
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <motion.div initial={false} animate={{ height: h }} transition={transition} className="relative">
      <div ref={inner}>{children}</div>
    </motion.div>
  );
}

export function SetupChecklist({
  tasks,
  value,
  defaultValue = [],
  onValueChange,
  onComplete,
  title = "Get started",
  doneTitle = "You're all set",
  doneDescription = "Everything is ready to go.",
  duration = 0.6,
  className,
}: SetupChecklistProps) {
  const reduce = !!useReducedMotion();
  const [inner, setInner] = useState<string[]>(defaultValue);
  const done = value ?? inner;
  const total = tasks.length;

  // What the ring shows lags the list: a segment lights when its dot lands.
  const [lit, setLit] = useState(() => done.filter((id) => tasks.some((t) => t.id === id)).length);
  // Rows playing their check before they fold away.
  const [leaving, setLeaving] = useState<string[]>([]);
  const [showDone, setShowDone] = useState(false);

  const card = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const dots = useRef<HTMLDivElement>(null);
  const checks = useRef(new Map<string, HTMLElement>());
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const fired = useRef(lit >= total && total > 0);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const later = (fn: () => void, ms: number) => {
    timers.current.push(setTimeout(fn, ms));
  };

  const set = (next: string[]) => {
    if (value === undefined) setInner(next);
    onValueChange?.(next);
  };

  // Keep the lit count honest when the done list changes from outside.
  const doneCount = done.filter((id) => tasks.some((t) => t.id === id)).length;
  const shown = Math.min(lit, doneCount + leaving.length);
  const allLit = total > 0 && shown >= total;
  // The ring closes, then the card turns into its done state.
  const [settled, setSettled] = useState(allLit);
  useEffect(() => {
    if (!allLit) {
      fired.current = false;
      const t = setTimeout(() => setSettled(false), 0);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setSettled(true), reduce ? 0 : 520);
    if (!fired.current) {
      fired.current = true;
      onComplete?.();
    }
    return () => clearTimeout(t);
  }, [allLit, reduce, onComplete]);


  const fly = (id: string, segment: number) => {
    const from = checks.current.get(id);
    const layer = dots.current;
    const to = ring.current;
    if (!from || !layer || !to || reduce) {
      later(() => setLit((n) => Math.max(n, segment + 1)), reduce ? 0 : 200);
      return;
    }
    const o = layer.getBoundingClientRect();
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    const k = b.width / SIZE;
    const step = 360 / total;
    const land = pointAt(segment * step + step / 2);
    const x0 = a.left + a.width / 2 - o.left;
    const y0 = a.top + a.height / 2 - o.top;
    const x1 = b.left - o.left + land.x * k;
    const y1 = b.top - o.top + land.y * k;
    // A curve that lifts off the row and arcs over into the ring.
    const cx = x0 + (x1 - x0) * 0.15;
    const cy = Math.min(y0, y1) - 36;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const u = 1 - t;
      xs.push(u * u * x0 + 2 * u * t * cx + t * t * x1);
      ys.push(u * u * y0 + 2 * u * t * cy + t * t * y1);
    }
    const dot = document.createElement("span");
    dot.className = "absolute top-0 left-0 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full";
    dot.style.backgroundColor = GREEN;
    layer.appendChild(dot);
    const d = duration;
    animate(dot, { opacity: [0, 1] }, { duration: 0.08 });
    animate(dot, { x: xs, y: ys }, { duration: d, ease: FLY }).then(() => {
      setLit((n) => Math.max(n, segment + 1));
      animate(dot, { opacity: 0, scale: 0.4 }, { duration: 0.18 }).then(() => dot.remove());
    });
  };

  const complete = (id: string) => {
    if (done.includes(id) || leaving.includes(id)) return;
    const segment = doneCount + leaving.length;
    setLeaving((l) => [...l, id]);
    // The check draws, then the dot lifts off and the row folds away.
    later(() => fly(id, segment), reduce ? 0 : 180);
    later(
      () => {
        setLeaving((l) => l.filter((x) => x !== id));
        set([...doneRef.current, id]);
      },
      reduce ? 0 : 260,
    );
  };

  const doneRef = useRef(done);
  useLayoutEffect(() => {
    doneRef.current = done;
  });

  const undo = (id: string) => {
    set(done.filter((x) => x !== id));
    setLit(Math.max(0, shown - 1));
  };

  const pending = tasks.filter((t) => !done.includes(t.id));
  const finished = tasks.filter((t) => done.includes(t.id));
  const row = { duration: reduce ? 0.1 : 0.42, ease: EASE };

  return (
    <div
      ref={card}
      className={cn(
        "relative w-full max-w-sm overflow-clip rounded-3xl bg-(--sc-card) p-2 text-sm text-foreground [--sc-card:#f2f2f3] [--sc-well:#ffffff] dark:[--sc-card:#161616] dark:[--sc-well:#222222]",
        className,
      )}
    >
      <AutoHeight transition={row}>
      <LayoutGroup>
        <AnimatePresence mode="popLayout" initial={false}>
          {settled ? (
            <motion.div
              key="done"
              className="flex flex-col items-center px-4 pt-7 pb-6 text-center"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.3 }}
            >
              <motion.div layoutId="sc-ring" transition={row} className="relative size-16">
                <Ring total={total} lit={shown} closed reduce={reduce} />
                <svg viewBox="0 0 24 24" className="absolute inset-0 m-auto size-7" aria-hidden>
                  <motion.path
                    d="M6.5 12.5 10.2 16 17.5 8.5"
                    fill="none"
                    stroke={GREEN}
                    strokeWidth={2.4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ duration: reduce ? 0 : 0.4, ease: EASE, delay: reduce ? 0 : 0.3 }}
                  />
                </svg>
              </motion.div>
              <motion.p
                className="mt-4 text-base font-medium"
                initial={{ opacity: 0, y: 6, filter: "blur(2px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                transition={{ duration: reduce ? 0.1 : 0.45, ease: EASE, delay: reduce ? 0 : 0.2 }}
              >
                {doneTitle}
              </motion.p>
              <motion.p
                className="mt-1 text-foreground/55"
                initial={{ opacity: 0, y: 6, filter: "blur(2px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                transition={{ duration: reduce ? 0.1 : 0.45, ease: EASE, delay: reduce ? 0 : 0.28 }}
              >
                {doneDescription}
              </motion.p>
              {finished.length > 0 && (
                <motion.button
                  type="button"
                  onClick={() => undo(finished[finished.length - 1].id)}
                  className="mt-4 cursor-pointer rounded-full px-3 py-1 text-xs text-foreground/50 outline-none hover:bg-foreground/[0.06] hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-neutral-400"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.3, delay: reduce ? 0 : 0.5 }}
                >
                  Undo last
                </motion.button>
              )}
            </motion.div>
          ) : (
            <motion.div key="list" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
              <div className="flex items-center gap-3 px-3 pt-2.5 pb-3.5">
                <motion.div ref={ring} layoutId="sc-ring" transition={row} className="relative size-11 shrink-0">
                  <Ring total={total} lit={shown} closed={allLit} reduce={reduce} />
                </motion.div>
                <div className="min-w-0">
                  <p className="font-medium">{title}</p>
                  <p className="text-foreground/55">
                    <Count value={Math.min(shown, total)} reduce={reduce} /> of {total} done
                  </p>
                </div>
              </div>

              <ul className="relative flex flex-col gap-px overflow-clip rounded-[18px]">
                <AnimatePresence initial={false}>
                  {pending.map((t) => {
                    const on = leaving.includes(t.id);
                    return (
                      <motion.li
                        key={t.id}
                        layout="position"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0, filter: reduce ? "none" : "blur(2px)" }}
                        transition={row}
                        className="overflow-clip"
                      >
                        <div className="flex items-center gap-3 bg-(--sc-well) px-3.5 py-3">
                          <span
                            ref={(el) => {
                              if (el) checks.current.set(t.id, el);
                              else checks.current.delete(t.id);
                            }}
                          >
                            <Check on={on} reduce={reduce} onClick={() => complete(t.id)} label={`Mark ${t.title} done`} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className={cn("truncate font-medium transition-colors duration-200", on && "text-foreground/45")}>{t.title}</p>
                            {t.description && <p className="truncate text-[13px] text-foreground/50">{t.description}</p>}
                          </div>
                          {t.action && (
                            <button
                              type="button"
                              onClick={t.action.onClick}
                              className="h-7 shrink-0 cursor-pointer rounded-full bg-foreground/[0.07] px-3 text-xs font-medium outline-none hover:bg-foreground/[0.11] focus-visible:ring-2 focus-visible:ring-neutral-400"
                            >
                              {t.action.label}
                            </button>
                          )}
                        </div>
                      </motion.li>
                    );
                  })}
                </AnimatePresence>
              </ul>

              {finished.length > 0 && (
                <div className="px-1 pt-1">
                  <button
                    type="button"
                    aria-expanded={showDone}
                    onClick={() => setShowDone((s) => !s)}
                    className="flex h-9 w-full cursor-pointer items-center gap-1.5 rounded-xl px-2.5 text-[13px] text-foreground/55 outline-none hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-neutral-400"
                  >
                    Done · <Count value={finished.length} reduce={reduce} />
                    <motion.span animate={{ rotate: showDone ? 180 : 0 }} transition={row} className="grid place-items-center">
                      <IconChevronDown size={14} stroke={2} />
                    </motion.span>
                  </button>
                  <AnimatePresence initial={false}>
                    {showDone && (
                      <motion.ul
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={row}
                        className="overflow-clip"
                      >
                        <AnimatePresence initial={false}>
                          {finished.map((t) => (
                            <motion.li
                              key={t.id}
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={row}
                              className="overflow-clip"
                            >
                              <div className="flex items-center gap-3 px-2.5 py-2">
                                <Check on reduce={reduce} onClick={() => undo(t.id)} label={`Mark ${t.title} not done`} />
                                <p className="truncate text-foreground/45 line-through decoration-foreground/25">{t.title}</p>
                              </div>
                            </motion.li>
                          ))}
                        </AnimatePresence>
                      </motion.ul>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </LayoutGroup>
      </AutoHeight>
      <div ref={dots} aria-hidden className="pointer-events-none absolute inset-0 z-10" />
    </div>
  );
}
