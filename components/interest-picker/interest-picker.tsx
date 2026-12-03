"use client";

import { useState, type ReactNode } from "react";
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from "motion/react";
import { IconPlus, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import {
  AutoHeight,
  Button,
  CARD,
  Count,
  EASE,
  FOCUS,
  PANEL,
  SPRING,
} from "../_onboarding/onboarding-kit";

// Interest picker. Topics sit in a wrapping row; picking one flies it up into
// a tray of picks at the top while the rest close the gap it left, and
// pressing a pick sends it back to its place. The count rolls as picks come
// and go, and the continue button wakes once enough are chosen.
//
// A chip is the same size in the tray and in the row (its + turns into an ×
// in the same slot), so moving it is a pure translate and its text never
// scales. An option can carry its own icon, drawn before the label.

type Option = { value: string; label: string; icon?: ReactNode };
export type InterestOption = string | Option;

export type InterestPickerProps = {
  options: readonly InterestOption[];
  /** Picked values, in the order they were picked. Controlled. */
  value?: string[];
  /** Picked values on mount, uncontrolled. */
  defaultValue?: string[];
  onValueChange?: (picked: string[]) => void;
  /** Picks needed before the continue button wakes. */
  min?: number;
  /** Most picks allowed. The rest of the row dims once it's reached. */
  max?: number;
  title?: string;
  /** Shown in the empty tray. */
  placeholder?: string;
  continueLabel?: string;
  onContinue?: (picked: string[]) => void;
  /** Seconds a chip takes to fly between the row and the tray. */
  duration?: number;
  className?: string;
};

const norm = (o: InterestOption): Option =>
  typeof o === "string" ? { value: o, label: o } : o;

export function InterestPicker({
  options,
  value,
  defaultValue = [],
  onValueChange,
  min = 3,
  max,
  title = "What are you into?",
  placeholder = "Pick a few to start",
  continueLabel = "Continue",
  onContinue,
  duration = 0.45,
  className,
}: InterestPickerProps) {
  const reduce = !!useReducedMotion();
  const [inner, setInner] = useState(defaultValue);
  const picked = value ?? inner;
  const set = (next: string[]) => {
    if (value === undefined) setInner(next);
    onValueChange?.(next);
  };

  const all = options.map(norm);
  const byValue = new Map(all.map((o) => [o.value, o]));
  const tray = picked.map((v) => byValue.get(v)).filter((o) => !!o);
  const pool = all.filter((o) => !picked.includes(o.value));
  const full = max !== undefined && tray.length >= max;
  const ready = tray.length >= min;

  const move = reduce ? { duration: 0 } : { ...SPRING, duration };
  const toggle = (v: string) => {
    if (picked.includes(v)) set(picked.filter((x) => x !== v));
    else if (!full) set([...picked, v]);
  };

  const chip = (o: Option, on: boolean) => (
    <motion.button
      key={o.value}
      layoutId={`ip-${o.value}`}
      layout
      layoutCrossfade={false}
      transition={{ layout: move }}
      type="button"
      aria-pressed={on}
      disabled={!on && full}
      onClick={() => toggle(o.value)}
      className={cn(
        "relative inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full pr-3 pl-3 text-[13px] font-medium whitespace-nowrap transition-[background-color,color,opacity] duration-200 disabled:cursor-not-allowed disabled:opacity-40",
        on
          ? "z-10 bg-foreground text-background hover:bg-foreground/85"
          : "bg-(--ob-well) hover:bg-(--ob-well-hover)",
        FOCUS,
      )}
    >
      {o.icon && (
        <motion.span
          layout="position"
          className={cn(
            "grid size-4 place-items-center transition-opacity duration-200 [&>svg]:size-4",
            on ? "opacity-100" : "opacity-60",
          )}
          aria-hidden
        >
          {o.icon}
        </motion.span>
      )}
      <motion.span layout="position">{o.label}</motion.span>
      <motion.span
        layout="position"
        className="relative ml-0.5 grid size-3.5 place-items-center opacity-60"
        aria-hidden
      >
        <AnimatePresence initial={false}>
          <motion.span
            key={on ? "x" : "+"}
            className="absolute inset-0 grid place-items-center"
            initial={{ opacity: 0, rotate: reduce ? 0 : -90 }}
            animate={{ opacity: 1, rotate: 0 }}
            exit={{ opacity: 0, rotate: reduce ? 0 : 90 }}
            transition={{ duration: reduce ? 0 : 0.22, ease: EASE }}
          >
            {on ? (
              <IconX size={13} stroke={2.2} />
            ) : (
              <IconPlus size={13} stroke={2.2} />
            )}
          </motion.span>
        </AnimatePresence>
      </motion.span>
    </motion.button>
  );

  return (
    <div className={cn(CARD, "max-w-md", className)}>
      <div className="flex items-center justify-between gap-3 px-3 pt-2 pb-3">
        <p className="font-medium">{title}</p>
        <p className="text-[13px] text-foreground/50" aria-live="polite">
          <span
            className={cn(
              "transition-colors duration-200",
              ready && "text-foreground",
            )}
          >
            <Count value={tray.length} reduce={reduce} />
          </span>
          {max !== undefined ? ` of ${max}` : ` picked`}
        </p>
      </div>

      <LayoutGroup id="interest-picker">
        <div className={PANEL}>
          {/* The tray of picks. */}
          <AutoHeight duration={reduce ? 0 : 0.4}>
            <div className="p-2">
              <div
                className="relative flex min-h-[52px] flex-wrap content-start gap-1.5 rounded-2xl bg-(--ob-well)/60 p-2"
                aria-label="Your picks"
              >
                <AnimatePresence initial={false}>
                  {tray.length === 0 && (
                    <motion.p
                      key="empty"
                      className="pointer-events-none absolute inset-0 grid place-items-center text-[13px] text-foreground/40"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: reduce ? 0 : 0.18 }}
                    >
                      {placeholder}
                    </motion.p>
                  )}
                </AnimatePresence>
                {tray.map((o) => chip(o, true))}
              </div>
            </div>
          </AutoHeight>

          {/* Everything not picked yet, in its original order. */}
          <AutoHeight duration={reduce ? 0 : 0.4}>
            <div className="flex flex-wrap gap-1.5 px-4 pt-2 pb-4">
              {pool.map((o) => chip(o, false))}
            </div>
          </AutoHeight>
        </div>
      </LayoutGroup>

      <div className="flex items-center justify-end px-1 pt-2">
        <Button disabled={!ready} onClick={() => onContinue?.(picked)}>
          {ready
            ? continueLabel
            : tray.length === 0
              ? `Pick ${min}`
              : `Pick ${min - tray.length} more`}
        </Button>
      </div>
    </div>
  );
}
