"use client";

// A navbar that never hides more than it has to. It measures its links and
// keeps as many in the bar as the width allows; the rest fold one by one into
// a "More" menu whose count shows how many are tucked away. Links leave in
// priority order (the last ones first unless you set `priority`), the current
// page stays in the bar, and on narrow screens the secondary CTA folds in too.
// When nothing fits, the same button becomes the whole menu, so there is no
// separate hamburger and no point where every link disappears at once.

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2 focus-visible:ring-offset-background";

// Server render and client mount share one effect hook without a warning.
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export type PriorityLink = {
  label: string;
  href?: string;
  /** Higher stays in the bar longer. Links without one keep their order: earlier ones stay longer. */
  priority?: number;
};

export type PriorityNavbarProps = {
  /** Text beside the mark. */
  brand?: string;
  /** Your own logo; replaces the default mark (the brand text still shows). */
  logo?: ReactNode;
  links?: readonly (string | PriorityLink)[];
  /** Where the links sit in the space between the logo and the CTAs. */
  align?: "left" | "center" | "right";
  /** How many call-to-action buttons. */
  ctas?: "none" | "one" | "two";
  primaryLabel?: string;
  primaryHref?: string;
  secondaryLabel?: string;
  secondaryHref?: string;
  /** Label of the current page's link. Leave unset to track clicks. */
  current?: string;
  /** Keep the current page's link in the bar while others fold away. */
  keepCurrent?: boolean;
  /** Show how many links are in the menu, beside its label. */
  showCount?: boolean;
  /** Label of the overflow button. */
  moreLabel?: string;
  /** Label of the button once every link has folded into it. */
  menuLabel?: string;
  /** Below this header width in px, the secondary CTA folds into the menu. */
  foldCtaBelow?: number;
  /** Width of the content inside the bar, in px. */
  maxWidth?: number;
  /** Called with a link's label when it's chosen (for client-side routing). */
  onNavigate?: (label: string) => void;
  className?: string;
};

const DEFAULT_LINKS = ["Product", "Solutions", "Pricing", "Docs", "Customers", "Changelog", "Careers", "Blog"] as const;

const toLink = (l: string | PriorityLink): PriorityLink => (typeof l === "string" ? { label: l, href: "#" } : { href: "#", ...l });

/** Space between links, in px (matches gap-1). */
const GAP = 4;

const LINK = "flex h-9 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-sm";

/** A neutral default mark: two offset rounded squares. */
function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="14" height="14" rx="4" className="fill-foreground" />
      <rect x="8" y="8" width="14" height="14" rx="4" className="fill-foreground/35" />
    </svg>
  );
}

const BUTTON = "inline-flex h-9 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-4 text-sm font-medium transition-colors duration-150";

const PRIMARY = cn(BUTTON, "bg-foreground text-background hover:bg-foreground/90", FOCUS);

const SECONDARY = cn(BUTTON, "text-foreground hover:bg-muted", FOCUS);

/**
 * Which links stay in the bar. Links are taken in keep-order until one doesn't
 * fit, so a lower-priority link is never shown while a higher one is folded.
 */
function fit(widths: number[], order: number[], avail: number, moreW: number, forceMore: boolean): Set<number> {
  const all = new Set(order);
  const total = widths.reduce((s, w) => s + w, 0) + GAP * Math.max(0, widths.length - 1);
  if (!forceMore && total <= avail) return all;
  const keep = new Set<number>();
  let used = moreW;
  for (const i of order) {
    const w = widths[i] + GAP;
    if (used + w > avail) break;
    keep.add(i);
    used += w;
  }
  return keep;
}

/** The count beside "More": rolls up when it grows, down when it shrinks. */
function Count({ n, reduce, raised }: { n: number; reduce: boolean | null; raised: boolean }) {
  // Direction of the last change, kept in state so render stays pure.
  const [seen, setSeen] = useState({ n, dir: 1 });
  if (seen.n !== n) setSeen({ n, dir: n > seen.n ? 1 : -1 });
  const dir = seen.n !== n ? (n > seen.n ? 1 : -1) : seen.dir;
  return (
    <span
      className={cn(
        "relative inline-grid h-5 min-w-5 place-items-center overflow-hidden rounded-full px-1.5 text-xs tabular-nums text-foreground transition-colors duration-150",
        raised ? "bg-background" : "bg-muted",
      )}
    >
      <AnimatePresence initial={false} mode="popLayout" custom={dir}>
        <motion.span
          key={n}
          custom={dir}
          variants={{
            enter: (d: number) => ({ y: reduce ? 0 : d * 10, opacity: 0 }),
            rest: { y: 0, opacity: 1 },
            leave: (d: number) => ({ y: reduce ? 0 : d * -10, opacity: 0 }),
          }}
          initial="enter"
          animate="rest"
          exit="leave"
          transition={{ duration: 0.22, ease: EASE_OUT }}
        >
          {n}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <motion.svg
      aria-hidden
      width={12}
      height={12}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      initial={false}
      animate={{ rotate: open ? 180 : 0 }}
      transition={{ duration: 0.2, ease: EASE_OUT }}
    >
      <path d="M3 4.5L6 7.5L9 4.5" />
    </motion.svg>
  );
}

export function PriorityNavbar({
  brand = "Acme",
  logo,
  links = DEFAULT_LINKS,
  align = "left",
  ctas = "two",
  primaryLabel = "Get started",
  primaryHref = "#",
  secondaryLabel = "Sign in",
  secondaryHref = "#",
  current: currentProp,
  keepCurrent = true,
  showCount = true,
  moreLabel = "More",
  menuLabel = "Menu",
  foldCtaBelow = 560,
  maxWidth = 1120,
  onNavigate,
  className,
}: PriorityNavbarProps) {
  const reduce = useReducedMotion();
  const items = useMemo(() => links.map(toLink), [links]);
  const [own, setOwn] = useState<string | undefined>(currentProp ?? items[0]?.label);
  const current = currentProp ?? own;

  const headerRef = useRef<HTMLElement>(null);
  const zoneRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{
    header: number;
    zone: number;
    widths: number[];
    more: number;
  } | null>(null);

  // Measure every link once off-screen, plus the zone and header widths. The
  // zone's width never depends on which links show, so this can't loop.
  useIsoLayoutEffect(() => {
    const header = headerRef.current;
    const zone = zoneRef.current;
    const measure = measureRef.current;
    if (!header || !zone || !measure) return;
    const read = () => {
      const kids = Array.from(measure.children) as HTMLElement[];
      const more = kids.pop()?.offsetWidth ?? 0;
      const widths = kids.map((k) => k.offsetWidth);
      const next = {
        header: header.clientWidth,
        zone: zone.clientWidth,
        widths,
        more,
      };
      setSize((s) => (s && s.header === next.header && s.zone === next.zone && s.more === next.more && s.widths.join() === next.widths.join() ? s : next));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(header);
    ro.observe(zone);
    ro.observe(measure);
    return () => ro.disconnect();
  }, [items]);

  const foldCta = ctas === "two" && !!size && size.header < foldCtaBelow;

  const keep = useMemo(() => {
    if (!size) return new Set(items.map((_, i) => i));
    const order = items
      .map((l, i) => ({
        i,
        p: l.priority ?? 0,
        cur: keepCurrent && l.label === current,
      }))
      .sort((a, b) => Number(b.cur) - Number(a.cur) || b.p - a.p || a.i - b.i)
      .map((o) => o.i);
    return fit(size.widths, order, size.zone, size.more + GAP, foldCta);
  }, [size, items, keepCurrent, current, foldCta]);

  const shown = items.filter((_, i) => keep.has(i));
  const folded = items.filter((_, i) => !keep.has(i));
  const hasMore = folded.length > 0 || foldCta;
  const allFolded = shown.length === 0;
  const currentFolded = folded.some((l) => l.label === current);

  const [openState, setOpen] = useState(false);
  // Nothing left in the menu: it reads as closed.
  const open = openState && hasMore;
  // Which edge the menu lines up with: whichever keeps it on screen.
  const [side, setSide] = useState<"left" | "right">("right");
  const toggle = (next = !open) => {
    const r = buttonRef.current?.getBoundingClientRect();
    if (r) setSide(r.left + 232 > window.innerWidth ? "right" : "left");
    setOpen(next);
  };
  const menuId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const close = useCallback((refocus = false) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  }, []);

  // Closes on a press outside, or Escape anywhere.
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close();
    };
    const key = (e: globalThis.KeyboardEvent) => e.key === "Escape" && close(true);
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open, close]);

  const focusItem = (index: number | "first" | "last") => {
    const els = Array.from(panelRef.current?.querySelectorAll<HTMLElement>("a") ?? []);
    if (!els.length) return;
    const at = index === "first" ? 0 : index === "last" ? els.length - 1 : (index + els.length) % els.length;
    els[at].focus();
  };

  const onButtonKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const where = e.key === "ArrowDown" ? "first" : "last";
    if (open) focusItem(where);
    else {
      toggle(true);
      requestAnimationFrame(() => focusItem(where));
    }
  };

  const onPanelKey = (e: KeyboardEvent) => {
    const els = Array.from(panelRef.current?.querySelectorAll<HTMLElement>("a") ?? []);
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") focusItem(i + 1);
    else if (e.key === "ArrowUp") focusItem(i - 1);
    else if (e.key === "Home") focusItem("first");
    else if (e.key === "End") focusItem("last");
    else return;
    e.preventDefault();
  };

  const choose = (label: string) => {
    setOwn(label);
    onNavigate?.(label);
    close();
  };

  const fade = reduce ? { duration: 0 } : { duration: 0.2, ease: EASE_OUT };
  const slide = reduce ? { duration: 0 } : { type: "spring" as const, duration: 0.35, bounce: 0 };

  return (
    <header ref={headerRef} className={cn("sticky top-0 z-50 bg-background/80 backdrop-blur-xl backdrop-saturate-150", className)}>
      <nav aria-label="Main" className="relative mx-auto flex h-16 items-center gap-2 px-4 sm:gap-4 sm:px-6" style={{ maxWidth }}>
        <a href="#" className={cn("flex shrink-0 items-center gap-2 rounded-lg text-[15px] font-semibold tracking-tight text-foreground", FOCUS)}>
          {logo ?? <Mark />}
          {brand && <span className="max-[359px]:sr-only">{brand}</span>}
        </a>

        {/* The links zone takes whatever the logo and CTAs leave over. */}
        <div ref={zoneRef} className="relative flex h-full min-w-0 flex-1 items-center">
          {/* Off-screen copies used only to measure each link and the More button. */}
          <div aria-hidden className="pointer-events-none invisible absolute inset-0 overflow-hidden">
            <div ref={measureRef} className="flex w-max">
              {items.map((l) => (
                <span key={l.label} className={LINK}>
                  {l.label}
                </span>
              ))}
              <span className={cn(LINK, "gap-1.5 pr-2.5")}>
                {moreLabel.length >= menuLabel.length ? moreLabel : menuLabel}
                {showCount && <span className="inline-grid h-5 min-w-5 px-1.5 text-xs tabular-nums">88</span>}
                <span className="w-3" />
              </span>
            </div>
          </div>

          <div
            className={cn(
              "flex w-full min-w-0 items-center gap-1",
              // Before the first measure (server render), clip rather than spill.
              !size && "overflow-hidden",
              align === "center" && "justify-center",
              align === "right" && "justify-end",
            )}
          >
            <ul className="flex items-center gap-1">
              <AnimatePresence initial={false} mode="popLayout">
                {shown.map((l) => {
                  const active = l.label === current;
                  return (
                    <motion.li
                      key={l.label}
                      layout="position"
                      initial={{
                        opacity: 0,
                        filter: reduce ? "none" : "blur(3px)",
                      }}
                      animate={{ opacity: 1, filter: "blur(0px)" }}
                      exit={{
                        opacity: 0,
                        filter: reduce ? "none" : "blur(3px)",
                      }}
                      transition={{
                        opacity: fade,
                        filter: fade,
                        layout: slide,
                      }}
                      className="flex"
                    >
                      <a
                        href={l.href}
                        aria-current={active ? "page" : undefined}
                        onClick={() => choose(l.label)}
                        className={cn(
                          LINK,
                          "transition-colors duration-150",
                          active ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                          FOCUS,
                        )}
                      >
                        {l.label}
                      </a>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>

            <AnimatePresence initial={false} mode="popLayout">
              {hasMore && (
                <motion.div
                  key="more"
                  ref={wrapRef}
                  layout="position"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ opacity: fade, layout: slide }}
                  className="relative"
                >
                  <button
                    ref={buttonRef}
                    type="button"
                    aria-expanded={open}
                    aria-controls={menuId}
                    aria-label={allFolded ? menuLabel : `${moreLabel}, ${folded.length + (foldCta ? 1 : 0)} items`}
                    onClick={() => toggle()}
                    onKeyDown={onButtonKey}
                    className={cn(
                      LINK,
                      "cursor-pointer gap-1.5 pr-2.5 transition-colors duration-150",
                      open || currentFolded ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                      FOCUS,
                    )}
                  >
                    {allFolded ? menuLabel : moreLabel}
                    {showCount && !allFolded && folded.length > 0 && <Count n={folded.length} reduce={reduce} raised={open || currentFolded} />}
                    <Chevron open={open} />
                  </button>

                  <AnimatePresence>
                    {open && (
                      <motion.div
                        ref={panelRef}
                        id={menuId}
                        onKeyDown={onPanelKey}
                        initial={{
                          opacity: 0,
                          y: reduce ? 0 : -4,
                          filter: reduce ? "none" : "blur(2px)",
                        }}
                        animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                        exit={{
                          opacity: 0,
                          y: reduce ? 0 : -4,
                          transition: { duration: 0.12 },
                        }}
                        transition={{ duration: 0.18, ease: EASE_OUT }}
                        className={cn(
                          "absolute top-[calc(100%+10px)] z-10 flex w-56 flex-col rounded-2xl bg-muted p-1",
                          side === "right" ? "right-0" : "left-0",
                        )}
                      >
                        <ul className="flex flex-col gap-px">
                          {folded.map((l) => {
                            const active = l.label === current;
                            return (
                              <li key={l.label}>
                                <a
                                  href={l.href}
                                  aria-current={active ? "page" : undefined}
                                  onClick={() => choose(l.label)}
                                  className={cn(
                                    "flex h-10 items-center justify-between rounded-xl px-3 text-sm transition-colors duration-150",
                                    active ? "bg-background text-foreground" : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
                                    FOCUS,
                                  )}
                                >
                                  {l.label}
                                  {active && <span aria-hidden className="size-1.5 rounded-full bg-foreground" />}
                                </a>
                              </li>
                            );
                          })}
                        </ul>
                        {foldCta && (
                          <a
                            href={secondaryHref}
                            onClick={() => close()}
                            className={cn(
                              "mt-1 flex h-10 items-center justify-center rounded-xl bg-background text-sm font-medium text-foreground transition-colors duration-150 hover:bg-background/70",
                              FOCUS,
                            )}
                          >
                            {secondaryLabel}
                          </a>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {ctas !== "none" && (
          <div className="flex shrink-0 items-center gap-1.5">
            {ctas === "two" && !foldCta && (
              <a href={secondaryHref} className={SECONDARY}>
                {secondaryLabel}
              </a>
            )}
            <a href={primaryHref} className={PRIMARY}>
              {primaryLabel}
            </a>
          </div>
        )}
      </nav>
    </header>
  );
}
