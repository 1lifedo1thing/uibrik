"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { motion, useReducedMotion } from "motion/react";
import { IconChevronUp, IconStarFilled } from "@tabler/icons-react";
import { cn } from "@/lib/utils";

// Testimonial notifications. Testimonials arrive like notifications on a
// phone's lock screen: a new card drops in on top and the earlier ones settle
// back into a stack behind it, each showing only a sliver of its edge.
//
// The stack keeps one small footprint on the page however many testimonials
// there are. Hover (or tap) it and it opens as a layer over the page rather
// than pushing anything down: the cards fan out into a list that grows to at
// most `maxHeight` and scrolls past that, with a header above it showing who's
// in it and a button to fold it away. Leave and it folds back.
//
// Nothing scales. Cards behind the top one are narrowed and trimmed with
// clip-path, so their text never squashes, and their content fades out while
// they're tucked away. Positions come from each card's measured height, so
// quotes of any length stack and fan out cleanly. Cards further back are
// dimmed with a solid layer, not transparency, so the stack never shows
// through itself. Autoplay holds while the stack is open, hovered, focused or
// off screen.

export type NotificationTestimonial = {
  id: string;
  name: string;
  role?: string;
  message: string;
  /** Photo URL, shown round. */
  avatar: string;
  /** OKLCH hue (0–360) for the badge on the photo. */
  hue: number;
};

export type TestimonialNotificationsProps = {
  items?: NotificationTestimonial[];
  /** Bring in a new testimonial on a timer. */
  autoplay?: boolean;
  /** Time between testimonials, ms. */
  interval?: number;
  /** Open on hover (taps still toggle), or only on click. */
  expandOn?: "hover" | "click";
  /** Cards peeking out behind the top one. */
  depth?: number;
  /** Tallest the open list grows before it scrolls, px. */
  maxHeight?: number;
  /** Controlled open state. Pair with `onExpandedChange`. */
  expanded?: boolean;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  className?: string;
};

// Portraits from unsplash.com (Unsplash License), self-hosted: VyIeHgYuGDI,
// P_jBxTIYGKg, b3AYk8HKCl0, az3QxXQ7Fqc, k1-aCVxTZto.
export const SAMPLE_NOTIFICATIONS: NotificationTestimonial[] = [
  {
    id: "hannah",
    name: "Hannah Cole",
    role: "Head of Design, Fable",
    avatar: "https://uibrik.com/registry/testimonial-notifications/hannah.webp",
    hue: 25,
    message: "We swapped our whole marketing site over in a sprint. Conversions went up and nobody had to fight the CSS.",
  },
  {
    id: "tobi",
    name: "Tobi Adeyemi",
    role: "Engineer, Quill",
    avatar: "https://uibrik.com/registry/testimonial-notifications/tobi.webp",
    hue: 155,
    message: "The motion feels native. Interrupt anything and it just keeps going.",
  },
  {
    id: "claire",
    name: "Claire Dubois",
    role: "Founder, Atelier",
    avatar: "https://uibrik.com/registry/testimonial-notifications/claire.webp",
    hue: 300,
    message: "Finally a library that looks good in dark mode without me touching it.",
  },
  {
    id: "adrian",
    name: "Adrian Petrov",
    role: "CTO, Northbeam",
    avatar: "https://uibrik.com/registry/testimonial-notifications/adrian.webp",
    hue: 235,
    message: "Install, theme, ship. Our dashboard went from fine to genuinely nice in an afternoon.",
  },
  {
    id: "milo",
    name: "Milo Harris",
    role: "Indie Developer",
    avatar: "https://uibrik.com/registry/testimonial-notifications/milo.webp",
    hue: 80,
    message: "Worth it for the details alone.",
  },
];

const TIMES = ["now", "2m ago", "6m ago", "14m ago", "31m ago", "1h ago", "2h ago", "3h ago", "5h ago", "Yesterday"];
const GAP = 8; // px between cards when open
const PEEK = 12; // px of each card showing below the one in front
const INSET = 10; // px each card behind is narrowed per side
const RADIUS = 22;
const GUESS = 96; // height used until a card is measured
const SPRING = { type: "spring", stiffness: 340, damping: 34, mass: 0.9 } as const;
const EASE_OUT = [0.16, 1, 0.3, 1] as const;

export function TestimonialNotifications({
  items = SAMPLE_NOTIFICATIONS,
  autoplay = true,
  interval = 3200,
  expandOn = "hover",
  depth = 2,
  maxHeight = 400,
  expanded: expandedProp,
  defaultExpanded = false,
  onExpandedChange,
  className,
}: TestimonialNotificationsProps) {
  const reduce = useReducedMotion();
  const count = items.length;

  // The newest testimonial; every other one ranks by how long ago it arrived.
  const [top, setTop] = useState(0);
  const rank = (i: number) => (top - i + count) % count;

  const [own, setOwn] = useState(defaultExpanded);
  const expanded = expandedProp ?? own;
  const setExpanded = (v: boolean) => {
    if (v === expanded) return;
    if (expandedProp === undefined) setOwn(v);
    onExpandedChange?.(v);
  };

  const [hovered, setHovered] = useState(false);
  const [onScreen, setOnScreen] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let inView = true;
    const sync = () => setOnScreen(inView && document.visibilityState === "visible");
    const io = new IntersectionObserver(([e]) => {
      inView = e.isIntersecting;
      sync();
    });
    io.observe(el);
    document.addEventListener("visibilitychange", sync);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  const running = autoplay && !expanded && !hovered && onScreen && count > 1;
  useEffect(() => {
    if (!running) return;
    const id = window.setTimeout(() => setTop((t) => (t + 1) % count), interval);
    return () => window.clearTimeout(id);
  }, [running, interval, count, top]);

  // Folded, the list goes back to the newest card.
  useEffect(() => {
    if (!expanded && viewport.current) viewport.current.scrollTop = 0;
  }, [expanded]);

  // Card heights, measured before paint and kept current as widths change.
  const nodes = useRef<(HTMLElement | null)[]>([]);
  const [heights, setHeights] = useState<number[]>([]);
  const measure = () => {
    const out = nodes.current.slice(0, count).map((el) => el?.offsetHeight ?? GUESS);
    setHeights((prev) => (prev.length === out.length && prev.every((v, i) => v === out[i]) ? prev : out));
  };
  // Measured before paint, so the stack never lands on the guess.
  useLayoutEffect(measure, [count, items]);
  useEffect(() => {
    const ro = new ResizeObserver(measure);
    nodes.current.forEach((el) => el && ro.observe(el));
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- observers are set up per list
  }, [count, items]);

  if (count === 0) return null;

  const order = items.map((_, i) => i).sort((a, b) => rank(a) - rank(b));
  const h = (i: number) => heights[i] ?? GUESS;
  const front = order[0];
  const back = Math.min(depth, count - 1);

  // Open: a list in order of arrival. Folded: a stack, with the next to arrive
  // waiting just above it and the rest gone at the back.
  const listY: number[] = [];
  let listH = 0;
  order.forEach((i, r) => {
    listY[i] = listH;
    listH += h(i) + (r < count - 1 ? GAP : 0);
  });
  const stackH = h(front) + PEEK * back;

  const slot = (i: number) => {
    const r = rank(i);
    if (expanded) return { y: listY[i], top: 0, side: 0, dim: 0, shown: true, content: true };
    if (r === 0) return { y: 0, top: 0, side: 0, dim: 0, shown: true, content: true };
    if (r <= back) {
      const y = h(front) + PEEK * r - h(i);
      return { y, top: Math.max(0, -y), side: INSET * r, dim: Math.min(0.4, 0.14 * r), shown: true, content: false };
    }
    if (r === count - 1 && count > 1) return { y: -28, top: 0, side: 0, dim: 0, shown: false, content: true };
    const y = h(front) + PEEK * back - h(i);
    return { y, top: Math.max(0, -y), side: INSET * back, dim: 0.4, shown: false, content: false };
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setExpanded(!expanded);
    } else if (e.key === "Escape" && expanded) setExpanded(false);
  };

  const t = reduce ? { duration: 0 } : SPRING;
  const scrolls = expanded && listH > maxHeight;
  const faces = order.slice(0, 3).map((i) => items[i]);

  return (
    <div
      ref={root}
      style={{ height: stackH }}
      className={cn("relative w-full max-w-[380px] transition-[height] duration-300", className)}
    >
      <div
        role="region"
        aria-label={`Testimonials, ${count}. ${expanded ? "Escape folds the list." : "Enter opens the list."}`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerEnter={(e) => {
          if (e.pointerType !== "mouse") return;
          setHovered(true);
          if (expandOn === "hover") setExpanded(true);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== "mouse") return;
          setHovered(false);
          if (expandOn === "hover") setExpanded(false);
        }}
        onClick={(e) => {
          // A mouse in hover mode already opened it; taps and click mode toggle.
          if (expandOn === "hover" && (e.nativeEvent as PointerEvent).pointerType === "mouse") return;
          setExpanded(!expanded);
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget) && expandedProp === undefined && !hovered) setOwn(false);
        }}
        className={cn(
          "absolute inset-x-0 top-0 cursor-pointer outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-zinc-400 dark:focus-visible:outline-zinc-500",
          "[--x-card:#f2f2f4] dark:[--x-card:#1c1c1f]",
          expanded ? "z-50" : "z-10",
        )}
        style={{ borderRadius: RADIUS }}
      >
        {/* Header: who's in the list, and a way to fold it. Sits above the
            stack so the top card stays where it was. */}
        <motion.div
          aria-hidden={!expanded}
          inert={!expanded}
          initial={false}
          animate={expanded ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
          transition={reduce ? { duration: 0 } : { duration: 0.35, ease: EASE_OUT, delay: expanded ? 0.05 : 0 }}
          className="absolute inset-x-0 bottom-full flex items-center gap-2.5 rounded-t-[22px] bg-background px-1 pb-2.5"
        >
          <span className="flex -space-x-1.5">
            {faces.map((f) => (
              // eslint-disable-next-line @next/next/no-img-element -- small self-hosted avatars
              <img
                key={f.id}
                src={f.avatar}
                alt=""
                width={22}
                height={22}
                decoding="async"
                draggable={false}
                className="size-[22px] rounded-full bg-muted object-cover ring-2 ring-background"
              />
            ))}
          </span>
          <span className="text-sm font-medium text-foreground">
            {count} <span className="font-normal text-muted-foreground">testimonials</span>
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded(false);
            }}
            className="ml-auto flex h-7 items-center gap-1 rounded-full bg-(--x-card) pr-2.5 pl-2 text-xs font-medium text-foreground/80 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-zinc-400"
          >
            <IconChevronUp className="size-3.5" aria-hidden />
            Show less
          </button>
        </motion.div>

        <motion.div
          ref={viewport}
          initial={false}
          animate={{ height: expanded ? Math.min(listH, maxHeight) : stackH }}
          transition={t}
          style={{
            overflowY: expanded ? "auto" : "visible",
            overscrollBehavior: "contain",
            scrollbarWidth: "none",
            maskImage: scrolls ? "linear-gradient(to bottom, #000 calc(100% - 40px), transparent)" : undefined,
            WebkitMaskImage: scrolls ? "linear-gradient(to bottom, #000 calc(100% - 40px), transparent)" : undefined,
            borderRadius: RADIUS,
          }}
          className={cn("relative [&::-webkit-scrollbar]:hidden", expanded && "bg-background")}
        >
          <ul className="relative" style={{ height: expanded ? listH : stackH }}>
            {items.map((item, i) => {
              const s = slot(i);
              const r = rank(i);
              return (
                <motion.li
                  key={item.id}
                  ref={(el) => {
                    nodes.current[i] = el;
                  }}
                  aria-hidden={!s.content}
                  initial={false}
                  animate={{
                    y: s.y,
                    opacity: s.shown ? 1 : 0,
                    clipPath: `inset(${s.top}px ${s.side}px 0px ${s.side}px round ${RADIUS}px)`,
                  }}
                  transition={
                    reduce
                      ? { duration: 0 }
                      : { ...SPRING, opacity: { duration: s.shown ? 0.3 : 0.2, ease: EASE_OUT }, delay: expanded ? Math.min(r, 6) * 0.025 : 0 }
                  }
                  style={{ zIndex: 100 - r }}
                  className="absolute inset-x-0 top-0 overflow-hidden bg-(--x-card)"
                >
                  <Card item={item} time={TIMES[Math.min(r, TIMES.length - 1)]} open={s.content} reduce={!!reduce} />
                  <motion.div
                    aria-hidden
                    className="pointer-events-none absolute inset-0 bg-background"
                    initial={false}
                    animate={{ opacity: s.dim }}
                    transition={t}
                  />
                </motion.li>
              );
            })}
          </ul>
        </motion.div>
      </div>
    </div>
  );
}

function Card({ item, time, open, reduce }: { item: NotificationTestimonial; time: string; open: boolean; reduce: boolean }) {
  return (
    <motion.figure
      initial={false}
      animate={{ opacity: open ? 1 : 0 }}
      transition={reduce ? { duration: 0 } : open ? { duration: 0.35, ease: EASE_OUT, delay: 0.06 } : { duration: 0.15 }}
      className="flex gap-3 p-3.5 pr-4"
    >
      <span className="relative size-10 shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element -- small self-hosted avatars */}
        <img
          src={item.avatar}
          alt=""
          width={40}
          height={40}
          decoding="async"
          draggable={false}
          className="size-10 rounded-full bg-muted object-cover"
        />
        <span
          aria-hidden
          style={{ "--h": item.hue } as CSSProperties}
          className="absolute -right-1 -bottom-1 grid size-[18px] place-items-center rounded-full bg-[oklch(0.72_0.15_var(--h))] text-white ring-2 ring-(--x-card) dark:bg-[oklch(0.66_0.14_var(--h))]"
        >
          <IconStarFilled className="size-2.5" />
        </span>
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <figcaption className="flex items-baseline gap-2">
          <span className="truncate text-sm font-medium text-foreground">{item.name}</span>
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">{time}</span>
        </figcaption>
        {item.role && <span className="-mt-0.5 truncate text-xs text-muted-foreground">{item.role}</span>}
        <blockquote className="mt-1 text-sm leading-snug text-pretty text-foreground/85">{item.message}</blockquote>
      </div>
    </motion.figure>
  );
}
