"use client";

import { Children, useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { animate, useReducedMotion, type AnimationPlaybackControls } from "motion/react";
import { cn } from "@/lib/utils";

// Consequence button. Hover or keyboard focus widens the button to show what a
// click will do, in quieter text after the label: "Deploy · main → Production".
// You read the outcome before you commit. On touch, where there's no hover, the
// first tap shows it and a second tap acts.
//
// The detail sits at its natural width inside a clipping slot, and only the slot's
// width animates, so text never squeezes, wraps or scales on the way. Each piece
// of the detail (icons, words) arrives a beat after the one before it, reading
// left to right, and a click sends the icon up and out, with a fresh one rising
// from below.

export type ConsequenceButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  /** The label. */
  children?: ReactNode;
  /** What a click will do, shown on hover and focus. */
  detail: ReactNode;
  /** Shown before the label. */
  icon?: ReactNode;
  variant?: "primary" | "secondary";
  /** Seconds the button takes to widen. */
  duration?: number;
  /** Milliseconds the pointer rests before the detail shows, so passing over doesn't trigger it. */
  delay?: number;
  /** Corner radius, px. */
  radius?: number;
  /** Send the icon up and out on click, with a fresh one rising from below. */
  launch?: boolean;
};

const EASE = [0.32, 0.72, 0, 1] as const;
const TOUCH_HOLD = 3000;

// Sub-pixel width, rounded up so the slot never cuts the last letter.
const w = (el: HTMLElement) => Math.ceil(el.getBoundingClientRect().width * 4) / 4;

const VARIANTS = {
  primary: "bg-foreground text-background [--detail:color-mix(in_oklab,var(--background)_58%,var(--foreground))]",
  secondary: "bg-foreground/[0.07] text-foreground dark:bg-foreground/[0.1] [--detail:color-mix(in_oklab,var(--foreground)_50%,transparent)]",
} as const;

export function ConsequenceButton({
  children = "Deploy",
  detail,
  icon,
  variant = "primary",
  duration = 0.35,
  delay = 90,
  radius = 12,
  launch = true,
  onClick,
  onPointerEnter,
  onPointerLeave,
  onPointerDown,
  onFocus,
  onBlur,
  disabled,
  className,
  style,
  ...rest
}: ConsequenceButtonProps) {
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const slot = useRef<HTMLSpanElement>(null);
  const body = useRef<HTMLSpanElement>(null);
  const glyph = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const touch = useRef(false);
  const running = useRef<AnimationPlaybackControls[]>([]);

  const later = useCallback((fn: () => void, ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(fn, ms);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  // Widen or narrow the slot. Opening fades the detail in a beat after the slot
  // starts moving; closing fades it out first, so it's gone before the edge reaches it.
  useEffect(() => {
    const s = slot.current;
    const b = body.current;
    if (!s || !b) return;
    running.current.forEach((c) => c.stop());
    const to = open ? w(b) : 0;
    if (reduce) {
      s.style.width = `${to}px`;
      b.style.opacity = open ? "1" : "0";
      return;
    }
    const parts = Array.from(b.children) as HTMLElement[];
    const step = Math.min(0.05, (duration * 0.5) / Math.max(1, parts.length));
    if (open) {
      b.style.opacity = "1";
      running.current = [
        animate(s, { width: to }, { duration, ease: EASE }),
        ...parts.map((el, i) =>
          animate(
            el,
            { opacity: [0, 1], x: [-8, 0], filter: ["blur(2px)", "blur(0px)"] },
            { duration: duration * 0.85, ease: EASE, delay: duration * 0.15 + i * step },
          ),
        ),
      ];
    } else {
      running.current = [
        animate(b, { opacity: 0 }, { duration: duration * 0.35, ease: "easeOut" }),
        animate(s, { width: to }, { duration: duration * 0.85, ease: EASE }),
      ];
    }
  }, [open, duration, reduce]);

  // A detail that changes while open (another branch, a new target) eases to its new width.
  useEffect(() => {
    const s = slot.current;
    const b = body.current;
    if (!s || !b || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (!open) return;
      const to = w(b);
      if (Math.abs(to - w(s)) < 0.5) return;
      animate(s, { width: to }, reduce ? { duration: 0 } : { duration: duration * 0.8, ease: EASE });
    });
    ro.observe(b);
    return () => ro.disconnect();
  }, [open, duration, reduce]);

  const fly = () => {
    const g = glyph.current;
    if (!g || !launch || reduce) return;
    animate(g, { y: [0, -18], opacity: [1, 0] }, { duration: 0.22, ease: [0.5, 0, 1, 0.6] }).then(() =>
      animate(g, { y: [14, 0], opacity: [0, 1] }, { duration: 0.32, ease: EASE }),
    );
  };

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    // On touch the first tap only shows what will happen.
    if (touch.current && !open) {
      e.preventDefault();
      setOpen(true);
      later(() => setOpen(false), TOUCH_HOLD);
      return;
    }
    if (touch.current) later(() => setOpen(false), 600);
    fly();
    onClick?.(e);
  };

  return (
    <button
      type="button"
      disabled={disabled}
      aria-description={typeof detail === "string" ? detail : undefined}
      onPointerDown={(e) => {
        touch.current = e.pointerType === "touch";
        onPointerDown?.(e);
      }}
      onPointerEnter={(e) => {
        if (e.pointerType !== "touch") later(() => setOpen(true), delay);
        onPointerEnter?.(e);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== "touch" && !e.currentTarget.matches(":focus-visible")) later(() => setOpen(false), 60);
        onPointerLeave?.(e);
      }}
      onFocus={(e) => {
        if (e.currentTarget.matches(":focus-visible")) later(() => setOpen(true), 0);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        later(() => setOpen(false), 0);
        onBlur?.(e);
      }}
      onClick={handleClick}
      className={cn(
        "relative inline-flex h-10 max-w-full shrink-0 cursor-pointer items-center overflow-clip px-4 text-sm font-medium whitespace-nowrap select-none",
        "after:pointer-events-none after:absolute after:inset-0 after:bg-current after:opacity-0 after:transition-opacity after:duration-150 hover:after:opacity-[0.06] active:after:opacity-[0.1]",
        "outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        "disabled:pointer-events-none disabled:opacity-50",
        VARIANTS[variant],
        className,
      )}
      style={{ borderRadius: radius, ...style }}
      {...rest}
    >
      {icon && (
        <span aria-hidden className="relative mr-2 -my-1 grid shrink-0 place-items-center overflow-clip py-1 [&_svg]:size-4">
          <span ref={glyph} className="grid place-items-center">
            {icon}
          </span>
        </span>
      )}
      <span className="shrink-0">{children}</span>
      <span ref={slot} aria-hidden className="flex min-w-0 shrink overflow-clip" style={{ width: 0 }}>
        <span ref={body} className="inline-flex items-center gap-1.5 pl-2.5 text-(--detail) opacity-0 [&_svg]:size-3.5 [&_svg]:shrink-0">
          <span aria-hidden className="size-[3px] shrink-0 rounded-full bg-current" />
          {Children.toArray(detail).map((part, i) => (
            <span key={i} className="inline-flex items-center">
              {part}
            </span>
          ))}
        </span>
      </span>
    </button>
  );
}
