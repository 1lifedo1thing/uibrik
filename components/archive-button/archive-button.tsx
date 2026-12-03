"use client";

import {
  AnimatePresence,
  animate,
  motion,
  useAnimate,
  useMotionValue,
  useReducedMotion,
  type AnimationPlaybackControls,
  type AnimationSequence,
  type MotionValue,
} from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import useMeasure from "react-use-measure";
import { cn } from "@/lib/utils";

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

// The archived look: the state colour as text over a soft wash of itself.
const TONE = "text-[var(--tone)] bg-[color-mix(in_srgb,var(--tone)_12%,transparent)] dark:text-[color-mix(in_srgb,var(--tone),white_30%)] dark:bg-[color-mix(in_srgb,var(--tone)_20%,transparent)]";

const SIZES = {
  sm: { height: 32, padX: 12, font: 13, icon: 16 },
  md: { height: 40, padX: 15, font: 14, icon: 18 },
  lg: { height: 48, padX: 18, font: 15, icon: 20 },
} as const;

type Phase = "idle" | "pending" | "done";

export type ArchiveButtonProps = {
  label?: string;
  /** Shown once the item is archived. */
  archivedLabel?: string;
  /** The action offered while the undo window is open. */
  undoLabel?: string;
  /** Seconds the undo window stays open. The ring around the icon drains over this time. */
  undoWindow?: number;
  /** Hold the countdown while the pointer is over the button or it has keyboard focus. */
  pauseOnHover?: boolean;
  /** Colour of the archived state: the ring, the icon and a soft wash behind the label. */
  color?: string;
  /** Seconds the archived state shows after the window closes, before it goes back to the start. 0 keeps it. */
  resetAfter?: number;
  size?: keyof typeof SIZES;
  /** Called when the button is pressed at rest. */
  onArchive?: () => void;
  /** Called when the button is pressed inside the undo window. */
  onUndo?: () => void;
  /** Called when the undo window closes without an undo: do the real archive here. */
  onCommit?: () => void;
  className?: string;
};

// Each change of state is a short story told by the icon. The label waits for
// the beat where the story lands, so text never runs ahead of the picture.
//
//   archive   the lid whips back past upright and settles, three files tumble in from
//             above the button one after another (the box squashes under each), the
//             lid falls shut and bounces twice, the undo ring pops in
//   undo      the lid whips back, the box kicks each file back up and out of the top,
//             the lid falls shut
//   commit    the ring lets go, the handle on the box snaps into a check
//   reset     the check gives the handle back
const LABEL_AT: Record<Phase, number> = { pending: 0.84, idle: 0.62, done: 0.2 };

type Ease = [number, number, number, number];
// Free fall: starts with a little speed, then keeps accelerating to impact.
const GRAVITY: Ease = [0.32, 0.04, 0.72, 0.36];
// A heavier fall for the lid, so it lands with a slam.
const SLAM: Ease = [0.5, 0, 0.9, 0.4];
// A toss upward: leaves fast, still moving as it clears the top.
const TOSS: Ease = [0.15, 0.55, 0.4, 1];
// A hand flicking something open: fast out, long gentle settle.
const WHIP: Ease = [0.12, 0.8, 0.2, 1];
// Overshoots and comes back: rings and checks pop into place.
const BACK: Ease = [0.34, 1.56, 0.64, 1];
const SNAP: Ease = [0.2, 0.9, 0.1, 1];

// Three files drop in one after another, each tilted its own way and a little
// off-centre, like papers tossed into a box.
const TILT = [-18, 14, -6];
const DRIFT = [-1.6, 1.4, 0];
const FILES = TILT.map((_, i) => `[data-file="${i}"]`);

// Files start above the button's top edge (the button clips them), so they fall
// through its whole height.
const SKY = -26;
const FLOOR = 14;

type Beat = AnimationSequence[number];

// The lid whips past upright, clear of the falling files, and eases back a touch.
const lidOpen = (at: number): Beat => ["[data-lid]", { rotate: [0, -114, -105], y: [0, -0.6, -0.4] }, { duration: 0.34, times: [0, 0.55, 1], ease: [WHIP, "easeInOut"], at }];
// It falls shut under its own weight and bounces twice on the box.
const lidShut = (at: number): Beat => [
  "[data-lid]",
  { rotate: [-105, 0, -9, 0, -2.5, 0], y: [-0.4, 0, -0.3, 0, 0, 0] },
  { duration: 0.5, times: [0, 0.42, 0.6, 0.76, 0.88, 1], ease: [SLAM, "easeOut", "easeIn", "easeOut", "easeIn"], at },
];
// The box takes a hit: squashes down, bulges out, springs back.
const thud = (at: number, depth = 0.88): Beat => [
  "[data-box]",
  { scaleY: [1, depth, 1.03, 1], scaleX: [1, 2 - depth - 0.07, 0.99, 1] },
  { duration: 0.3, times: [0, 0.28, 0.64, 1], ease: ["easeOut", "easeInOut", "easeInOut"], at },
];

function story(from: Phase, to: Phase): AnimationSequence {
  return [...ORIGINS, ...beats(from, to)];
}

// Motion places SVG transform origins itself, so pivots are set through it:
// the lid hinges on its left corner, the box rests on its bottom edge.
const ORIGINS: AnimationSequence = [
  ["[data-lid]", { originX: 0, originY: 1 }, { duration: 0, at: 0 }],
  ["[data-box]", { originX: 0.5, originY: 1 }, { duration: 0, at: 0 }],
  ...FILES.map((f): Beat => [f, { originX: 0.5, originY: 0.5 }, { duration: 0, at: 0 }]),
];

function beats(from: Phase, to: Phase): AnimationSequence {
  if (from === "idle" && to === "pending")
    return [
      lidOpen(0),
      ...FILES.flatMap((f, i): AnimationSequence => {
        const at = 0.08 + i * 0.12;
        const t = TILT[i];
        return [
          [f, { y: [SKY, FLOOR], x: [DRIFT[i], DRIFT[i]], opacity: [1, 1] }, { duration: 0.32, ease: GRAVITY, at }],
          // Air catches each file on the way down, so it flutters before it lands.
          [f, { rotate: [t * 2.2, t * 0.4, t * 1.3, t] }, { duration: 0.32, times: [0, 0.4, 0.75, 1], ease: "easeInOut", at }],
          thud(at + 0.3, 0.9 - i * 0.02),
        ];
      }),
      lidShut(0.62),
      thud(0.83, 0.95),
      ["[data-ring]", { opacity: [0, 1], scale: [0.6, 1] }, { duration: 0.42, ease: BACK, at: 0.92 }],
    ];
  if (from === "pending" && to === "idle")
    return [
      ["[data-ring]", { opacity: 0, scale: 0.75 }, { duration: 0.16, ease: "easeIn", at: 0 }],
      lidOpen(0.02),
      ...[...FILES].reverse().flatMap((f, k): AnimationSequence => {
        const i = FILES.length - 1 - k;
        const at = 0.16 + k * 0.09;
        return [
          // The box kicks up to throw each file out.
          ["[data-box]", { scaleY: [1, 1.08, 0.97, 1] }, { duration: 0.26, times: [0, 0.3, 0.65, 1], ease: ["easeOut", "easeInOut", "easeInOut"], at }],
          [f, { y: [FLOOR, SKY], x: [DRIFT[i], DRIFT[i]], opacity: [1, 1], rotate: [TILT[i], TILT[i] * 3] }, { duration: 0.32, ease: TOSS, at }],
        ];
      }),
      lidShut(0.48),
      thud(0.69, 0.95),
    ];
  if (to === "done")
    return [
      ["[data-ring]", { opacity: 0, scale: 1.18 }, { duration: 0.24, ease: "easeOut", at: 0 }],
      ["[data-handle]", { scaleX: 0, opacity: 0 }, { duration: 0.12, ease: "easeIn", at: 0.04 }],
      ["[data-box]", { scale: [1, 1.1, 0.98, 1] }, { duration: 0.42, times: [0, 0.35, 0.7, 1], ease: [BACK, "easeInOut", "easeInOut"], at: 0.12 }],
      ["[data-check]", { pathLength: [0, 1], opacity: [1, 1] }, { duration: 0.3, ease: SNAP, at: 0.16 }],
    ];
  // done -> idle
  return [
    ["[data-check]", { pathLength: 0, opacity: [1, 1, 0] }, { duration: 0.16, ease: "easeIn", at: 0 }],
    ["[data-handle]", { scaleX: [0, 1], opacity: [1, 1] }, { duration: 0.3, ease: BACK, at: 0.12 }],
  ];
}

export function ArchiveButton({
  label = "Archive",
  archivedLabel = "Archived",
  undoLabel = "Undo",
  undoWindow = 5,
  pauseOnHover = true,
  resetAfter = 2,
  color = "#d97706",
  size = "md",
  onArchive,
  onUndo,
  onCommit,
  className,
}: ArchiveButtonProps) {
  const reduce = useReducedMotion();
  const [phase, setPhase] = useState<Phase>("idle");
  const [shown, setShown] = useState<Phase>("idle");
  const prev = useRef<Phase>("idle");
  const left = useMotionValue(1);
  const timer = useRef<AnimationPlaybackControls>(undefined);
  const held = useRef({ hover: false, focus: false });
  const [scope, play] = useAnimate<HTMLSpanElement>();
  const [ref, { width }] = useMeasure();
  const s = SIZES[size];

  // Latest callback without restarting the timer when the parent re-renders.
  const commit = useRef(onCommit);
  useEffect(() => {
    commit.current = onCommit;
  });

  useEffect(() => () => timer.current?.stop(), []);

  // Tell the story for this change, then roll the label on its beat.
  useEffect(() => {
    const from = prev.current;
    prev.current = phase;
    if (from === phase) return;
    const seq = story(from, phase);
    const run = play(reduce ? (seq.map((seg) => [(seg as unknown[])[0], (seg as unknown[])[1], { duration: 0, at: 0 }]) as AnimationSequence) : seq);
    const t = setTimeout(() => setShown(phase), reduce ? 0 : LABEL_AT[phase] * 1000);
    return () => {
      clearTimeout(t);
      run.complete();
    };
  }, [phase, play, reduce]);

  useEffect(() => {
    if (phase !== "done" || !resetAfter) return;
    const t = setTimeout(() => setPhase("idle"), resetAfter * 1000);
    return () => clearTimeout(t);
  }, [phase, resetAfter]);

  const sync = () => {
    const t = timer.current;
    if (!t) return;
    if (pauseOnHover && (held.current.hover || held.current.focus)) t.pause();
    else t.play();
  };

  const press = () => {
    if (phase === "idle") {
      setPhase("pending");
      onArchive?.();
      left.jump(1);
      timer.current = animate(left, 0, {
        duration: undoWindow,
        ease: "linear",
        onComplete: () => {
          timer.current = undefined;
          setPhase("done");
          commit.current?.();
        },
      });
      sync();
    } else if (phase === "pending") {
      timer.current?.stop();
      timer.current = undefined;
      setPhase("idle");
      onUndo?.();
    }
  };

  const hold = (key: "hover" | "focus", on: boolean) => {
    held.current[key] = on;
    sync();
  };

  return (
    <motion.button
      type="button"
      onClick={press}
      onPointerEnter={(e) => e.pointerType === "mouse" && hold("hover", true)}
      onPointerLeave={() => hold("hover", false)}
      onFocus={(e) => e.currentTarget.matches(":focus-visible") && hold("focus", true)}
      onBlur={() => hold("focus", false)}
      aria-label={phase === "pending" ? `${archivedLabel}. Press to ${undoLabel.toLowerCase()}.` : undefined}
      aria-disabled={phase === "done" || undefined}
      whileTap={phase === "done" ? undefined : { scale: 0.96 }}
      initial={false}
      animate={{ width: width || "auto" }}
      transition={{ duration: reduce ? 0 : 0.24, ease: EASE_OUT }}
      style={{
        height: s.height,
        fontSize: s.font,
        // Archived: a soft wash of the state colour with the label in it,
        // lifted a little in dark mode so it keeps its contrast.
        ["--tone" as string]: color,
      }}
      className={cn(
        "relative overflow-hidden rounded-full font-medium tracking-tight outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        shown === "idle"
          ? "cursor-pointer bg-neutral-100 text-neutral-900 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-100 dark:hover:bg-neutral-700"
          : cn(
              TONE,
              shown === "pending"
                ? "cursor-pointer hover:bg-[color-mix(in_srgb,var(--tone)_18%,transparent)] dark:hover:bg-[color-mix(in_srgb,var(--tone)_26%,transparent)]"
                : "cursor-default",
            ),
        className,
      )}
    >
      <span ref={ref} className="relative flex h-full w-max items-center gap-2" style={{ paddingLeft: s.padX - 2, paddingRight: s.padX }}>
        <Glyph scope={scope} left={left} size={s.icon} />
        <span className="relative overflow-hidden">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={shown}
              className="block whitespace-nowrap"
              initial={{ y: "100%", opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: "-100%", opacity: 0 }}
              transition={{ duration: reduce ? 0 : 0.22, ease: EASE_OUT }}
            >
              {shown === "pending" ? (
                <>
                  <span className="opacity-70">{archivedLabel}</span>
                  <span className="mx-1.5 opacity-30" aria-hidden>
                    ·
                  </span>
                  {undoLabel}
                </>
              ) : shown === "done" ? (
                archivedLabel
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

const ORIGIN = (x: string, y: string) => ({ transformBox: "fill-box" as const, transformOrigin: `${x} ${y}` });

/** A duotone archive box: tinted body, solid lid and handle, a solid letter that drops in. */
function Glyph({ scope, left, size }: { scope: React.RefObject<HTMLSpanElement | null>; left: MotionValue<number>; size: number }) {
  const id = useId();
  const ring = size + 10;
  return (
    <span ref={scope} className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden className="overflow-visible">
        <defs>
          {/* The letter only shows above the box's mouth, so it reads as dropping inside. */}
          <clipPath id={`${id}c`}>
            <rect x="-6" y="-60" width="36" height="70.2" />
          </clipPath>
          {/* A fold line cut out of each file, so it works on any background. */}
          <mask id={`${id}m`} maskUnits="objectBoundingBox" x="0" y="0" width="1" height="1">
            <rect x="-10" y="-10" width="20" height="20" fill="white" />
            <path d="M-2 -1.8 h4 M-2 1.2 h2.6" stroke="black" strokeWidth={1.4} strokeLinecap="round" />
          </mask>
        </defs>

        <g clipPath={`url(#${id}c)`}>
          {TILT.map((_, i) => (
            <g key={i} transform="translate(12 5)">
              <g data-file={i} style={{ opacity: 0, transform: `translateY(${SKY}px)` }}>
                <rect x="-4.4" y="-5" width="8.8" height="10.4" rx="1.3" fill="currentColor" mask={`url(#${id}m)`} />
              </g>
            </g>
          ))}
        </g>

        <g data-box>
          <path d="M4 10.2 h16 v7.6 a2.2 2.2 0 0 1 -2.2 2.2 h-11.6 a2.2 2.2 0 0 1 -2.2 -2.2 Z" fill="currentColor" fillOpacity={0.32} />
          <rect data-handle x="9" y="13.2" width="6" height="2" rx="1" fill="currentColor" style={ORIGIN("50%", "50%")} />
          <path data-check d="M9.2 14.6 l1.9 1.9 l3.7 -3.9" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0 }} />
        </g>

        {/* The lid hinges on its left corner. */}
        <rect data-lid x="2.6" y="3.6" width="18.8" height="5.4" rx="1.3" fill="currentColor" />
      </svg>

      {/* The undo window: a ring that drains clockwise from twelve o'clock. */}
      <svg data-ring viewBox="0 0 24 24" width={ring} height={ring} aria-hidden fill="none" className="pointer-events-none absolute" style={{ opacity: 0 }}>
        <circle cx="12" cy="12" r="11" stroke="currentColor" strokeOpacity={0.14} strokeWidth={1.4} />
        <motion.circle cx="12" cy="12" r="11" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" style={{ pathLength: left }} transform="rotate(-90 12 12) matrix(1 0 0 -1 0 24)" />
      </svg>
    </span>
  );
}
