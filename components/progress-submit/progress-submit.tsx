"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { IconCircleArrowRightFilled, IconCircleCheckFilled } from "@tabler/icons-react";
import { cn } from "@/lib/utils";

// Progress submit. A submit button that fills as its form gets filled in: two of
// four fields done is half a fill. The label sits on two layers, a quiet one on
// the track and an inverted one on the fill, both clipped at the fill's edge, so a
// letter can be half filled while the edge passes through it.
//
// When the fill reaches the end the button turns on: its arrow rises in and one
// soft sheen crosses the fill. Submitting swaps the arrow for a spinner, then a
// check, and a new label eases in while the button re-centres to fit it.
//
// While incomplete the button keeps focus and clicks (aria-disabled, not
// disabled), so a click can say what's missing: it nudges and calls onIncomplete,
// where you can focus the first empty field.

export type ProgressSubmitProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  /** How much of the form is done, 0 to 1. The button turns on at 1. */
  progress: number;
  /** The label. Change it (e.g. to "Account created") and it eases in. */
  children?: ReactNode;
  /** Submitting state: a spinner while loading, a check when done. */
  status?: "idle" | "loading" | "done";
  /** Shown after the label once the form is complete. Pass null for none. */
  icon?: ReactNode;
  /** Shown after the label when status is done. */
  doneIcon?: ReactNode;
  /** Called when the button is clicked before the form is complete. */
  onIncomplete?: () => void;
  /** Seconds the fill takes to reach a new value. */
  duration?: number;
  /** Corner radius, px. */
  radius?: number;
};

const EASE = [0.32, 0.72, 0, 1] as const;

// Sub-pixel width, rounded up so a measured slot never cuts the last letter.
const w = (el: HTMLElement) => Math.ceil(el.getBoundingClientRect().width * 4) / 4;

const keyOf = (node: ReactNode) => (typeof node === "string" || typeof node === "number" ? String(node) : "label");

// A label that eases to a new value: the old one lifts out, the new one rises in,
// and the slot between them eases to the new width so nothing beside it jumps.
function Label({ children, reduce }: { children: ReactNode; reduce: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  const last = useRef<number | null>(null);
  const k = keyOf(children);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.width = "";
    const to = w(el);
    const from = last.current;
    last.current = to;
    if (from === null || reduce || Math.abs(from - to) < 0.5) return;
    const c = animate(el, { width: [from, to] }, { duration: 0.4, ease: EASE });
    c.then(() => (el.style.width = ""));
    return () => {
      c.stop();
      el.style.width = "";
    };
  }, [k, reduce]);

  return (
    <span ref={box} className="relative inline-grid justify-items-center">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={k}
          className="whitespace-nowrap"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8, filter: "blur(2px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: -8, filter: "blur(2px)" }}
          transition={{ duration: reduce ? 0.15 : 0.3, ease: EASE }}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

function Spinner() {
  return (
    <motion.svg
      viewBox="0 0 16 16"
      className="size-4"
      animate={{ rotate: 360 }}
      transition={{ duration: 0.8, ease: "linear", repeat: Infinity }}
    >
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </motion.svg>
  );
}

export function ProgressSubmit({
  progress,
  children = "Continue",
  status = "idle",
  icon = <IconCircleArrowRightFilled />,
  doneIcon = <IconCircleCheckFilled />,
  onIncomplete,
  onClick,
  duration = 0.45,
  radius = 12,
  disabled,
  type = "submit",
  className,
  style,
  ...rest
}: ProgressSubmitProps) {
  const target = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const complete = target >= 1 && !disabled;
  const ready = complete && status === "idle";
  const reduce = !!useReducedMotion();
  const ref = useRef<HTMLButtonElement>(null);

  const p = useMotionValue(target);
  // The fill and the inverted label share one clip, so their edges never drift apart.
  const clip = useTransform(p, (v) => `inset(0 ${((1 - v) * 100).toFixed(3)}% 0 0)`);

  useEffect(() => {
    const controls = animate(p, target, reduce ? { duration: 0 } : { duration, ease: EASE });
    return () => controls.stop();
  }, [p, target, duration, reduce]);

  // One sheen each time the form becomes complete, timed to land as the fill does.
  const [sheen, setSheen] = useState(0);
  const was = useRef(complete);
  useEffect(() => {
    if (complete && !was.current && !reduce) setSheen((n) => n + 1);
    was.current = complete;
  }, [complete, reduce]);

  const nudge = () => {
    const el = ref.current;
    if (!el || reduce) return;
    animate(el, { x: [0, -3, 3, -2, 0] }, { duration: 0.3, ease: "easeOut" });
  };

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (!ready) {
      e.preventDefault();
      if (disabled || status !== "idle") return;
      nudge();
      onIncomplete?.();
      return;
    }
    onClick?.(e);
  };

  const glyph = status === "loading" ? "spin" : status === "done" ? "done" : complete ? "go" : null;
  const glyphNode = glyph === "spin" ? <Spinner /> : glyph === "done" ? doneIcon : glyph === "go" ? icon : null;

  const content = (
    <>
      <Label reduce={reduce}>{children}</Label>
      {(icon || doneIcon) && (
        <span aria-hidden className="relative grid size-4 shrink-0 place-items-center [&_svg]:size-4">
          <AnimatePresence mode="popLayout" initial={false}>
            {glyphNode && (
              <motion.span
                key={glyph}
                className="grid place-items-center"
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6, filter: "blur(2px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6, filter: "blur(2px)" }}
                transition={{
                  duration: reduce ? 0.15 : 0.3,
                  ease: EASE,
                  // The arrow waits for the fill to land before it rises in.
                  delay: glyph === "go" && !reduce ? duration * 0.6 : 0,
                }}
              >
                {glyphNode}
              </motion.span>
            )}
          </AnimatePresence>
        </span>
      )}
    </>
  );

  // Left padding matches the icon slot plus gap, so the label stays centred
  // whether an icon shows or not, and never moves when one arrives.
  const inner = cn("flex h-full w-full items-center justify-center gap-2 px-5", (icon || doneIcon) && "pl-11");

  return (
    <button
      ref={ref}
      type={type}
      aria-disabled={!ready || undefined}
      aria-busy={status === "loading" || undefined}
      disabled={disabled}
      onClick={handleClick}
      className={cn(
        "relative inline-flex h-11 min-w-0 shrink-0 cursor-pointer overflow-clip text-sm font-medium whitespace-nowrap select-none",
        "bg-foreground/[0.07] text-foreground/45 dark:bg-foreground/[0.09]",
        "outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        "aria-disabled:cursor-default disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      style={{ borderRadius: radius, ...style }}
      {...rest}
    >
      <span className={inner}>{content}</span>
      <motion.span
        aria-hidden
        className={cn(
          "absolute inset-0 overflow-clip bg-foreground text-background transition-[filter] duration-150",
          ready && "[button:hover>&]:brightness-[1.15] dark:[button:hover>&]:brightness-[0.94] [button:active>&]:brightness-100",
        )}
        style={{ clipPath: clip }}
      >
        <span className={inner}>{content}</span>
        {sheen > 0 && (
          <motion.span
            key={sheen}
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-linear-to-r from-transparent via-white/20 to-transparent dark:via-black/[0.08]"
            initial={{ x: "-100%" }}
            animate={{ x: "320%" }}
            transition={{ duration: 0.8, ease: [0.4, 0, 0.2, 1], delay: duration * 0.7 }}
          />
        )}
      </motion.span>
    </button>
  );
}
