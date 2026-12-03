"use client";

import NumberFlow from "@number-flow/react";
import { AnimatePresence, motion, useAnimate, useReducedMotion, type AnimationSequence } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import useMeasure from "react-use-measure";
import { cn } from "@/lib/utils";

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

const SIZES = {
  sm: { height: 32, padX: 12, font: 13, icon: 16 },
  md: { height: 40, padX: 15, font: 14, icon: 18 },
  lg: { height: 48, padX: 18, font: 15, icon: 20 },
} as const;

type Phase = "idle" | "printing" | "done";

export type PrintButtonProps = {
  label?: string;
  /** Shown before the page count while it prints. Empty shows the count only. */
  printingLabel?: string;
  /** Shown once every page is out. */
  doneLabel?: string;
  /** Pages in the job. */
  pages?: number;
  /** Pages finished so far, from 0 to `pages`. Leave out to simulate a job of `pageDuration` seconds a page. */
  printed?: number;
  /** Seconds each simulated page takes. */
  pageDuration?: number;
  /** Seconds the finished state shows before it goes back to the start. 0 keeps it. */
  resetAfter?: number;
  /** Colour of the status light, and of the button once done. */
  successColor?: string;
  size?: keyof typeof SIZES;
  /** Called when the button is pressed at rest. */
  onPrint?: () => void;
  /** Called when a job in progress is pressed again. */
  onCancel?: () => void;
  /** Called when the last page is out. */
  onDone?: () => void;
  className?: string;
};

// The sheet's resting place, in icon units: a lip of paper under the printer.
const REST = -4;
// Fully inside the printer, hidden behind the body.
const IN = -7.5;
// Far enough down that a falling sheet has left the button (it clips it).
const GONE = 36;
// A page comes out in this many line feeds, one printed line each.
const LINES = 3;
const STEP = -IN / LINES;
// Print head travel along the slot, in icon units.
const HEAD = { from: 5.2, to: 15.8 };

// Every part of the printer moves on a curve that matches the mechanism behind it.
type Ease = [number, number, number, number];
// Free fall: starts with a little speed, then keeps accelerating.
const GRAVITY: Ease = [0.32, 0.04, 0.72, 0.36];
// Fast out, long soft landing.
const SNAP: Ease = [0.2, 0.9, 0.1, 1];
// Overshoots and comes back: the light and the finished body pop.
const BACK: Ease = [0.34, 1.56, 0.64, 1];
// The print head rides a belt: it pulls away hard and glides to a stop.
const CARRIAGE: Ease = [0.7, 0, 0.3, 1];
// The line-feed motor: a sharp tick with almost no lead-in.
const STEPPER: Ease = [0.55, 0, 0.1, 1];
// The tiny spring-back after a part overshoots its stop.
const SETTLE: Ease = [0.3, 0, 0.2, 1];
// Rollers pulling paper in: slow grip, then a steady draw.
const INHALE: Ease = [0.6, 0, 0.4, 1];
// A pen stroke: starts deliberate, finishes quickly.
const DRAW: Ease = [0.65, 0, 0.25, 1];
// A knock: the impulse lands at once and dies away.
const KNOCK: Ease = [0.2, 0.8, 0.3, 1];

// Each change is a short story told by the printer. The label waits for the
// beat where the story lands.
//
//   start     the status light pops on, the lip pulls in, the top sheet feeds in, and
//             the page prints: the head sweeps the slot, the paper ticks out a line,
//             and again for each line
//   page      the finished page tips off and falls out of the button, the next prints
//   done      the last page falls away, the light goes out, the slot closes and a check lands on the printer
//   cancel    the light goes out, the half-printed page pulls back in, a blank lip returns
//   reset     the check closes back up, the light hole returns, a blank lip feeds out
function story(from: Phase, to: Phase, page: number, feed: number): AnimationSequence {
  return [
    ...DROPS.map((d): AnimationSequence[number] => [d, { originX: 0.5, originY: 0.25 }, { duration: 0, at: 0 }]),
    ...beats(from, to, page, feed),
  ];
}

function print(at: number, feed: number): AnimationSequence {
  const step = feed / LINES;
  const seq: AnimationSequence = [
    // The rollers grab the top sheet and draw it in; the stack springs back up.
    ["[data-paper]", { y: [0, 2.6, -0.3, 0] }, { duration: 0.42, times: [0, 0.45, 0.8, 1], ease: [INHALE, SNAP, SETTLE], at }],
    ["[data-ink]", { opacity: 1 }, { duration: 0.001, at }],
  ];
  for (let k = 0; k < LINES; k++) {
    const t = at + k * step;
    const [a, b] = k % 2 ? [HEAD.to, HEAD.from] : [HEAD.from, HEAD.to];
    seq.push(
      // The head sweeps across the slot, printing a line, and rocks against its stop...
      ["[data-head]", { attrX: [a, b + (b > a ? 0.4 : -0.4), b] }, { duration: step * 0.62, times: [0, 0.86, 1], ease: [CARRIAGE, SETTLE], at: t }],
      // ...the status light flickers with the work, crisp like an LED...
      ["[data-light]", { opacity: [1, 0.25, 0.25, 1] }, { duration: step * 0.62, times: [0, 0.12, 0.55, 0.7], ease: "linear", at: t }],
      // ...then the motor ticks the paper out one line, a hair past, and back...
      ["[data-sheet]", { y: [null, IN + STEP * (k + 1) + 0.35, IN + STEP * (k + 1)] }, { duration: step * 0.38, times: [0, 0.6, 1], ease: [STEPPER, SETTLE], at: t + step * 0.62 }],
      // ...and the body takes the knock.
      ["[data-body]", { y: [0, 0.4, -0.1, 0] }, { duration: step * 0.38, times: [0, 0.3, 0.65, 1], ease: [KNOCK, SETTLE, SETTLE], at: t + step * 0.62 }],
    );
  }
  return seq;
}

// Two falling copies of the page take turns, so one can still be floating down
// while the next page prints.
const DROPS = ['[data-drop="0"]', '[data-drop="1"]'];

// How long a released page takes to float out of the button.
const FALL = 1.5;
// When the printer can start the next page: once the last one has cleared the slot.
const NEXT = 0.42;

// A finished page leaves like paper does. The printer gives it a last push, it
// hangs from the rollers for a beat, lets go, and then floats down: dropping
// fast at first, then catching the air and see-sawing as it glides off to one
// side; pages alternate left and right.
//
// The page in the printer hands over to a falling copy on the same frame and
// at the same spot, so nothing jumps; the printer's own sheet goes back inside.
function fall(at: number, page: number): AnimationSequence {
  const drop = DROPS[page % 2];
  const d = page % 2 ? 1 : -1;
  return [
    [drop, { y: 0, x: 0, rotate: 0, opacity: 1 }, { duration: 0.001, at }],
    ["[data-ink]", { opacity: 0 }, { duration: 0.001, at }],
    ["[data-sheet]", { y: IN }, { duration: 0.001, at }],
    [
      drop,
      {
        y: [0, 1.8, 1.8, 7, 13, 19, 25, 30, GONE],
        // Pages alternate sides: each one glides off to its own side as it sways.
        x: [0, 0, 0, 2 * d, 1.6 * d, 4.4 * d, 4 * d, 6.6 * d, 8 * d],
        rotate: [0, 0, 4 * d, 16 * d, -4 * d, 14 * d, -2 * d, 12 * d, 6 * d],
      },
      {
        duration: FALL,
        times: [0, 0.07, 0.15, 0.3, 0.45, 0.6, 0.74, 0.87, 1],
        ease: [SNAP, "linear", GRAVITY, "easeInOut", "easeInOut", "easeInOut", "easeInOut", "easeIn"],
        at,
      },
    ],
  ];
}

function beats(from: Phase, to: Phase, page: number, feed: number): AnimationSequence {
  if (to === "printing" && from === "idle")
    return [
      ["[data-light]", { opacity: 1, scale: [0.3, 1] }, { duration: 0.32, ease: BACK, at: 0 }],
      ["[data-head]", { opacity: 1 }, { duration: 0.12, at: 0 }],
      // The blank lip gives a little before the rollers suck it back in.
      ["[data-sheet]", { y: [REST, REST + 0.7, IN] }, { duration: 0.26, times: [0, 0.3, 1], ease: [SETTLE, INHALE], at: 0 }],
      ...print(0.24, feed),
    ];
  if (to === "printing")
    return page > 1 ? [...fall(0, page - 1), ...print(NEXT, feed)] : [];
  if (to === "done")
    return [
      ...fall(0, page),
      ["[data-head]", { opacity: 0 }, { duration: 0.12, at: 0 }],
      ["[data-light]", { opacity: 0, scale: 0.3 }, { duration: 0.14, ease: "easeIn", at: 0.3 }],
      ["[data-hole]", { opacity: 0 }, { duration: 0.14, ease: "easeIn", at: 0.3 }],
      // The slot closes so the check has the whole face.
      ["[data-slot]", { opacity: 0 }, { duration: 0.14, ease: "easeIn", at: 0.3 }],
      ["[data-body]", { scale: [1, 1.1, 0.98, 1] }, { duration: 0.42, times: [0, 0.35, 0.7, 1], ease: [BACK, "easeInOut", "easeInOut"], at: 0.42 }],
      ["[data-check]", { pathLength: [0, 1], opacity: [1, 1] }, { duration: 0.34, ease: DRAW, at: 0.46 }],
    ];
  if (from === "printing")
    return [
      ["[data-light]", { opacity: 0 }, { duration: 0.16, ease: "easeOut", at: 0 }],
      ["[data-head]", { opacity: 0 }, { duration: 0.12, at: 0 }],
      ["[data-sheet]", { y: IN }, { duration: 0.22, ease: INHALE, at: 0 }],
      ["[data-ink]", { opacity: 0 }, { duration: 0.001, at: 0.22 }],
      ...lip(0.26),
    ];
  // done -> idle
  return [
    // Round caps paint a dot at zero length, so the check also fades.
    ["[data-check]", { pathLength: 0, opacity: [1, 1, 0] }, { duration: 0.16, ease: "easeIn", at: 0 }],
    ["[data-hole]", { opacity: 1 }, { duration: 0.14, ease: "easeOut", at: 0.14 }],
    ["[data-slot]", { opacity: 1 }, { duration: 0.14, ease: "easeOut", at: 0.14 }],
    ...lip(0.16),
  ];
}

// A blank lip feeds back out: one motor tick, a hair past, and back.
const lip = (at: number): AnimationSequence => [
  ["[data-sheet]", { y: [IN, REST + 0.5, REST] }, { duration: 0.34, times: [0, 0.65, 1], ease: [STEPPER, SETTLE], at }],
];

const LABEL_AT: Record<Phase, number> = { printing: 0.1, done: 0.5, idle: 0.16 };

export function PrintButton({
  label = "Print",
  printingLabel = "Printing",
  doneLabel = "Printed",
  pages = 5,
  printed,
  pageDuration = 1.1,
  resetAfter = 3,
  successColor = "#16a34a",
  size = "md",
  onPrint,
  onCancel,
  onDone,
  className,
}: PrintButtonProps) {
  const reduce = useReducedMotion();
  const [phase, setPhase] = useState<Phase>("idle");
  const [shown, setShown] = useState<Phase>("idle");
  const [sim, setSim] = useState(0);
  const [scope, play] = useAnimate<SVGSVGElement>();
  const prev = useRef<{ phase: Phase; page: number }>({ phase: "idle", page: 0 });
  const [ref, { width }] = useMeasure();
  const s = SIZES[size];
  const total = Math.max(1, Math.round(pages));
  const count = Math.min(total, Math.max(0, Math.floor(printed ?? sim)));
  // The page coming out of the slot right now, 1-based.
  const current = Math.min(total, count + 1);
  const page = phase === "printing" ? current : 0;

  // Latest callback, so a parent re-render doesn't restart the finish.
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });

  // Simulated job: one page every pageDuration seconds.
  useEffect(() => {
    if (printed !== undefined || phase !== "printing") return;
    const t = setInterval(() => setSim((n) => n + 1), pageDuration * 1000);
    return () => clearInterval(t);
  }, [printed, phase, pageDuration]);

  useEffect(() => {
    if (phase !== "printing" || count < total) return;
    const t = setTimeout(() => {
      setPhase("done");
      done.current?.();
    }, 120);
    return () => clearTimeout(t);
  }, [phase, count, total]);

  useEffect(() => {
    if (phase !== "done" || !resetAfter) return;
    const t = setTimeout(() => setPhase("idle"), resetAfter * 1000);
    return () => clearTimeout(t);
  }, [phase, resetAfter]);

  // While it prints, the light's halo breathes: slow and barely there.
  useEffect(() => {
    if (phase !== "printing") {
      const off = play("[data-glow]", { opacity: 0, scale: 0.8 }, { duration: reduce ? 0 : 0.24, ease: "easeOut" });
      return () => off.stop();
    }
    if (reduce) {
      const on = play("[data-glow]", { opacity: 0.6, scale: 1 }, { duration: 0 });
      return () => on.stop();
    }
    const pulse = play(
      "[data-glow]",
      { opacity: [0.45, 0.8, 0.45], scale: [0.9, 1.12, 0.9] },
      { duration: 1.8, ease: "easeInOut", repeat: Infinity, delay: 0.2 },
    );
    return () => pulse.stop();
  }, [phase, play, reduce]);

  // Tell the story for this change, then roll the label on its beat.
  useEffect(() => {
    const from = prev.current;
    prev.current = { phase, page };
    if (from.phase === phase && from.page === page) return;
    // Time to print one page, after the last one has fallen clear.
    const feed = Math.max(0.3, Math.min(0.66, (printed === undefined ? pageDuration : 1.1) - NEXT - 0.08));
    const seq = story(from.phase, phase, page, feed);
    const run = play(reduce ? (seq.map((seg) => [(seg as unknown[])[0], (seg as unknown[])[1], { duration: 0.001, at: 0 }]) as AnimationSequence) : seq);
    const t = from.phase !== phase ? setTimeout(() => setShown(phase), reduce ? 0 : LABEL_AT[phase] * 1000) : undefined;
    return () => {
      clearTimeout(t);
      run.complete();
    };
  }, [phase, page, play, reduce, printed, pageDuration]);

  const press = () => {
    if (phase === "idle") {
      setSim(0);
      setPhase("printing");
      onPrint?.();
    } else if (phase === "printing") {
      setPhase("idle");
      onCancel?.();
    }
  };

  return (
    <motion.button
      type="button"
      onClick={press}
      aria-label={phase === "printing" ? `${printingLabel || "Printing"} page ${current} of ${total}. Press to cancel.` : undefined}
      aria-disabled={phase === "done" || undefined}
      whileTap={phase === "done" ? undefined : { scale: 0.96 }}
      initial={false}
      animate={{ width: width || "auto" }}
      transition={{ duration: reduce ? 0 : 0.24, ease: EASE_OUT }}
      style={{
        height: s.height,
        fontSize: s.font,
        // Done: a soft wash of the success colour, lifted a little in dark mode.
        ["--tone" as string]: successColor,
      }}
      className={cn(
        "relative overflow-hidden rounded-full font-medium tracking-tight outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        shown === "idle"
          ? "cursor-pointer bg-neutral-100 text-neutral-900 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-100 dark:hover:bg-neutral-700"
          : shown === "printing"
            ? "cursor-pointer bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100"
            : cn("cursor-default", "text-[var(--tone)] bg-[color-mix(in_srgb,var(--tone)_12%,transparent)] dark:text-[color-mix(in_srgb,var(--tone),white_30%)] dark:bg-[color-mix(in_srgb,var(--tone)_20%,transparent)]"),
        className,
      )}
    >
      <span ref={ref} className="relative flex h-full w-max items-center gap-2" style={{ paddingLeft: s.padX - 2, paddingRight: s.padX }}>
        <Glyph scope={scope} size={s.icon} successColor={successColor} />
        <span className="relative overflow-hidden">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={shown}
              className="block whitespace-nowrap tabular-nums"
              initial={{ y: "100%", opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: "-100%", opacity: 0 }}
              transition={{ duration: reduce ? 0 : 0.22, ease: EASE_OUT }}
            >
              {shown === "printing" ? (
                <span className="inline-flex items-baseline">
                  {printingLabel && <span className="mr-1.5">{printingLabel}</span>}
                  {/* Fixed width, so the pill doesn't twitch as digits change. */}
                  <span className="inline-block text-right" style={{ minWidth: `${String(total).length}ch` }}>
                    <NumberFlow value={current} animated={!reduce} />
                  </span>
                  <span className="mx-1 opacity-35">/</span>
                  <span className="opacity-55">{total}</span>
                </span>
              ) : shown === "done" ? (
                doneLabel
              ) : (
                label
              )}
            </motion.span>
          </AnimatePresence>
        </span>
      </span>
    </motion.button>
  );
}

/** A duotone printer: tinted paper, a solid body with a status light, solid ink on the page. */
function Glyph({ scope, size, successColor }: { scope: React.RefObject<SVGSVGElement | null>; size: number; successColor: string }) {
  const id = useId();
  return (
    <svg ref={scope} viewBox="0 0 24 24" width={size} height={size} aria-hidden className="shrink-0 overflow-visible">
      <defs>
        {/* The status light is a hole in the body, so the body works on any background. */}
        <mask id={`${id}m`} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect width="24" height="24" fill="white" />
          <circle data-hole cx="17.4" cy="11.3" r="1.2" fill="black" />
          {/* The output slot, with the print head riding in it while it prints. */}
          <rect data-slot x="4.4" y="12.9" width="15.2" height="1.1" rx=".55" fill="black" />
          <rect data-head x={HEAD.from} y="12.9" width="3" height="1.1" rx=".55" fill="white" style={{ opacity: 0 }} />
        </mask>
        <radialGradient id={`${id}g`}>
          <stop offset="0.3" stopColor={successColor} stopOpacity={0.45} />
          <stop offset="1" stopColor={successColor} stopOpacity={0} />
        </radialGradient>
      </defs>

      {/* Paper waiting on top, behind the body. */}
      <rect data-paper x="6.5" y="2.4" width="11" height="6.6" rx="1" fill="currentColor" fillOpacity={0.32} />

      {/* The page, behind the body; it slides out of the bottom edge. */}
      {DROPS.map((_, i) => (
        <g key={i} data-drop={i} style={{ opacity: 0 }}>
          <Page />
        </g>
      ))}

      <g data-sheet style={{ transform: `translateY(${REST}px)` }}>
        <Page inkProps={{ "data-ink": true, style: { opacity: 0 } }} />
      </g>

      <g data-body>
        <rect x="2.5" y="7.6" width="19" height="7.4" rx="2" fill="currentColor" mask={`url(#${id}m)`} />
        {/* A soft halo around the status light: a gradient, not a blur, so it stays smooth. */}
        <circle data-glow cx="17.4" cy="11.3" r="3.4" fill={`url(#${id}g)`} style={{ opacity: 0 }} />
        <circle data-light cx="17.4" cy="11.3" r="1.2" fill={successColor} style={{ opacity: 0 }} />
        {/* Once done, a check on the printer's face, in the colour that contrasts with it. */}
        <path
          data-check
          d="M9.3 11.4 l1.8 1.8 l3.6 -3.8"
          fill="none"
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="stroke-white dark:stroke-neutral-950"
          style={{ opacity: 0 }}
        />
      </g>
    </svg>
  );
}

/** A sheet of paper with three printed lines. */
function Page({ inkProps }: { inkProps?: React.SVGProps<SVGGElement> & { "data-ink"?: boolean } }) {
  return (
    <>
      <rect x="6.5" y="11" width="11" height="10.6" rx="1" fill="currentColor" fillOpacity={0.32} />
      <g fill="currentColor" {...inkProps}>
        <rect x="8.4" y="15.8" width="7.2" height="1.2" rx=".6" />
        <rect x="8.4" y="17.9" width="5.6" height="1.2" rx=".6" />
        <rect x="8.4" y="20" width="6.4" height="1.2" rx=".6" />
      </g>
    </>
  );
}
