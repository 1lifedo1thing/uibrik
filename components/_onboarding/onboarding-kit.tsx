"use client";

// Pieces the onboarding blocks share, so every step of a first run reads as one
// product: the tinted card with a white panel inside, the primary button,
// a height that eases instead of snapping and digits that roll.
//
// Surfaces follow one system: a tint holds the title and actions, a panel holds
// the content (recessed below the tint in dark mode), and wells sit on the
// panel for chips and tiles. No borders or shadows; tone alone separates them.

import {
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentProps,
  type ReactNode,
} from "react";
import { AnimatePresence, LayoutGroupContext, motion } from "motion/react";
import { cn } from "@/lib/utils";

export const EASE = [0.16, 1, 0.3, 1] as const;
/** For layout moves: eased in and out, so it arrives on time without a creeping tail. */
export const GLIDE = [0.45, 0, 0.2, 1] as const;
export const SPRING = { type: "spring", duration: 0.5, bounce: 0.12 } as const;
export const GREEN = "#16a35a";

/**
 * AnimatePresence that doesn't make the surrounding LayoutGroup re-measure when
 * its exits finish. That re-measure restarts any shared-layout move in flight
 * from where it is, with a fresh ease, so a pill stalls and then catches up.
 * Use it for every fade that isn't itself a layout change.
 */
export function Presence(props: ComponentProps<typeof AnimatePresence>) {
  const group = useContext(LayoutGroupContext);
  const quiet = useMemo(() => ({ ...group, forceRender: undefined }), [group]);
  return (
    <LayoutGroupContext.Provider value={quiet}>
      <AnimatePresence {...props} />
    </LayoutGroupContext.Provider>
  );
}

/** The four hues the blocks pick from, one per item. */
export const HUES = ["#7c5cff", "#2f7cf6", "#16a35a", "#e8890c"] as const;

/** Tint, panel and well tones as variables, so nested parts can reach them. */
export const SURFACE =
  "[--ob-tint:#f0f0f0] [--ob-panel:#ffffff] [--ob-well:#f5f5f5] [--ob-well-hover:#ececec] dark:[--ob-tint:#161616] dark:[--ob-panel:#0c0c0c] dark:[--ob-well:#1e1e1e] dark:[--ob-well-hover:#262626]";

/** The card: tint on the outside, 24px corners, 8px to the panel. */
export const CARD = cn(
  "relative w-full rounded-3xl bg-(--ob-tint) p-2 text-sm text-foreground",
  SURFACE,
);
/** The panel inside the card. */
export const PANEL = "rounded-[18px] bg-(--ob-panel)";

export const FOCUS =
  "outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2 focus-visible:ring-offset-(--ob-panel) dark:focus-visible:ring-neutral-500";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "quiet";
};

export function Button({
  variant = "primary",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-[13px] font-medium whitespace-nowrap transition-[background-color,color,opacity] duration-150 disabled:cursor-not-allowed",
        variant === "primary"
          ? "bg-foreground text-background hover:bg-foreground/85 disabled:bg-foreground/15 disabled:text-foreground/40"
          : "text-foreground/60 hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-40",
        FOCUS,
        className,
      )}
      {...props}
    />
  );
}

/** A small spinner in the current colour. */
export function Spinner({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={cn("size-3.5 animate-spin", className)}
      aria-hidden
    >
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.25}
        strokeWidth={2}
      />
      <path
        d="M14 8a6 6 0 0 0-6-6"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Eases to its content's height instead of snapping, without scaling anything. */
export function AutoHeight({
  children,
  duration = 0.42,
  ease = EASE,
  className,
}: {
  children: ReactNode;
  duration?: number;
  ease?: readonly [number, number, number, number];
  className?: string;
}) {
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
    <motion.div
      initial={false}
      animate={{ height: h }}
      transition={{ duration, ease }}
      className={cn("relative", className)}
    >
      <div ref={inner} className="flow-root">
        {children}
      </div>
    </motion.div>
  );
}

/** Digits that roll up or down to a new count. */
export function Count({ value, reduce }: { value: number; reduce: boolean }) {
  const [last, setLast] = useState(value);
  const [dir, setDir] = useState(1);
  if (last !== value) {
    setDir(value > last ? 1 : -1);
    setLast(value);
  }
  return (
    <span className="relative inline-grid overflow-clip tabular-nums">
      <Presence mode="popLayout" initial={false} custom={dir}>
        <motion.span
          key={value}
          custom={dir}
          variants={{
            enter: (d: number) => ({
              y: reduce ? 0 : `${d * 70}%`,
              opacity: 0,
            }),
            center: { y: 0, opacity: 1 },
            leave: (d: number) => ({
              y: reduce ? 0 : `${d * -70}%`,
              opacity: 0,
            }),
          }}
          initial="enter"
          animate="center"
          exit="leave"
          transition={{ duration: reduce ? 0.1 : 0.32, ease: EASE }}
        >
          {value}
        </motion.span>
      </Presence>
    </span>
  );
}

/** Two letters for an avatar: "Clara Novak" → "CN", "kofi@x.co" → "KO". */
export function initials(text: string) {
  const name = text
    .split("@")[0]
    .replace(/[._-]+/g, " ")
    .trim();
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length > 1) return (words[0][0] + words[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

/** A stable hue for a string, from HUES. */
export function hueFor(text: string) {
  // FNV-1a, so addresses that share a domain still spread across the hues.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return HUES[(h >>> 0) % HUES.length];
}

/** A soft wash of a colour, for tiles and avatars behind a glyph in that colour. */
export const wash = (color: string, pct = 14) =>
  `color-mix(in oklab, ${color} ${pct}%, var(--ob-panel))`;
