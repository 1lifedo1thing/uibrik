"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { animate, AnimatePresence, LayoutGroup, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

// Smart Paste. A field for links. Paste a URL, or type one and press Enter or
// Space, and the raw text folds into a chip: the box shrinks from the width
// of the text to the width of the chip while the URL fades out under the
// favicon, title and domain. The chip lands where the text was, so nothing
// jumps. Titles and icons come from `resolve`; until they arrive (or without
// it) the chip shows the domain, and the chip eases to its new width when the
// title lands.
//
// Backspace in an empty field picks the last chip; a second press unfolds it
// back into its raw URL for editing, the same animation in reverse. Arrows
// walk the chips, Delete removes the picked one.

export type LinkMeta = {
  /** Page title, shown in place of the path. */
  title?: string;
  /** Favicon: an image URL or any node, drawn at 16 × 16. */
  icon?: ReactNode;
};

export type SmartPasteProps = {
  /** Links (controlled). Pair with `onChange`. */
  value?: readonly string[];
  /** Links on mount (uncontrolled). */
  defaultValue?: readonly string[];
  onChange?: (links: string[]) => void;
  /**
   * The favicon for a link, worked out at once from its URL: a node (a brand
   * mark you ship) or an image URL (your own favicon proxy). Image URLs load
   * behind the letter tile and fade in once they're ready.
   */
  favicon?: (url: string) => ReactNode;
  /**
   * Looks up a link's title (and a better icon, if you have one). Leave out to
   * show domain and path. Return a value straight away when you know it (it
   * shows on the first frame) or a promise; the signal aborts when the link
   * is removed.
   */
  resolve?: (url: string, signal: AbortSignal) => LinkMeta | null | undefined | Promise<LinkMeta | null | undefined>;
  placeholder?: string;
  /** Most links allowed. */
  max?: number;
  /** Seconds a chip takes to fold or unfold. */
  duration?: number;
  /** Open a chip's link in a new tab when it's clicked. */
  openOnClick?: boolean;
  /** Names the field for screen readers. */
  label?: string;
  disabled?: boolean;
  className?: string;
};

const PX = 6; // padding on each side of raw text, chip and field, px
const PASTE_HOLD = 140; // ms the pasted URL stays readable before it folds

// A whole-token URL, with or without a scheme.
const URL_TOKEN = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i;
const URL_ANY = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#][^\s<>"']*)?/gi;

const href = (raw: string) => (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
const domainOf = (raw: string) => {
  try {
    return new URL(href(raw)).hostname.replace(/^www\./, "");
  } catch {
    return raw;
  }
};
const pathOf = (raw: string) => {
  try {
    const u = new URL(href(raw));
    const p = (u.pathname + u.search).replace(/\/$/, "");
    return p ? decodeURIComponent(p) : "";
  } catch {
    return "";
  }
};
const keyOf = (raw: string) => href(raw).replace(/\/$/, "").toLowerCase();

type Meta = { status: "loading" | "done"; title?: string; icon?: ReactNode };
// Sub-pixel width, rounded up: offsetWidth rounds down, and a box a fraction
// too narrow is enough to turn truncating text into an ellipsis.
const w = (el: HTMLElement) => Math.ceil(el.getBoundingClientRect().width * 4) / 4;

type Born = { hold: number; from?: { x: number; y: number } };

export function SmartPaste({
  value,
  defaultValue = [],
  onChange,
  favicon,
  resolve,
  placeholder = "Paste a link",
  max = Infinity,
  duration = 0.4,
  openOnClick = true,
  label = "Links",
  disabled = false,
  className,
}: SmartPasteProps) {
  const id = useId();
  const reduced = useReducedMotion() ?? false;
  const [inner, setInner] = useState<readonly string[]>(defaultValue);
  const links = value ?? inner;
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<number | null>(null);
  // Links that should fold in from raw text: how long to hold first, and where
  // the text was (the field's corner), so the chip can glide from there.
  const [born, setBorn] = useState<Record<string, Born>>({});
  // The link unfolding back into text.
  const [unfolding, setUnfolding] = useState<string | null>(null);
  const [nudge, setNudge] = useState<{ key: string; n: number } | null>(null);
  const [meta, setMeta] = useState<Record<string, Meta>>({});
  const [announce, setAnnounce] = useState("");
  // After an unfold, the field takes the text with the caret at its end;
  // applied before paint so the text never shows scrolled to the start.
  const caretToEnd = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const mirror = useRef<HTMLSpanElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLDivElement>(null);
  // The link that just unfolded leaves at once: the field's text takes its place.
  const [justUnfolded, setJustUnfolded] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const heightTransition = useRef<Parameters<typeof animate>[2]>(undefined);
  const controllers = useRef(new Map<string, AbortController>());

  const spring = { type: "spring", duration, bounce: 0 } as const;

  useLayoutEffect(() => {
    heightTransition.current = reduced ? { duration: 0 } : spring;
  });

  // The box eases to the height of its rows, growing as well as shrinking. Its
  // height is always set explicitly (from the first frame), so a new row never
  // pops in before the ease can start.
  useLayoutEffect(() => {
    const el = flow.current;
    const box = boxRef.current;
    if (!el || !box) return;
    let anim: ReturnType<typeof animate> | null = null;
    const target = () => el.getBoundingClientRect().height + PX * 2;
    box.style.height = `${target()}px`;
    const ro = new ResizeObserver(() => {
      anim?.stop();
      anim = animate(box, { height: target() }, heightTransition.current);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      anim?.stop();
    };
  }, []);

  // The field is at least as wide as its text (up to the row), so long text
  // wraps it to the next row the same way the chip made from it will.
  // Also keeps the mirror scrolled with the field, before paint, so typed text
  // never lags a frame behind the caret.
  useLayoutEffect(() => {
    const f = field.current;
    const m = mirror.current;
    const i = input.current;
    if (!f || !m || !i) return;
    m.style.transform = "";
    f.style.minWidth = `min(100%, ${w(m)}px)`;
    if (caretToEnd.current) {
      caretToEnd.current = false;
      i.focus();
      i.setSelectionRange(text.length, text.length);
      // Show the end, where the caret is, as the chip did while unfolding.
      i.scrollLeft = i.scrollWidth;
    }
    m.style.transform = `translateX(${-i.scrollLeft}px)`;
  }, [text]);

  // Look up titles for links we haven't seen, and drop lookups for removed ones.
  // A layout effect, so answers known straight away land before the first paint.
  useLayoutEffect(() => {
    if (!resolve) return;
    const live = new Set(links.map(keyOf));
    for (const [k, c] of controllers.current) {
      if (!live.has(k)) {
        c.abort();
        controllers.current.delete(k);
      }
    }
    for (const raw of links) {
      const k = keyOf(raw);
      if (controllers.current.has(k)) continue;
      const c = new AbortController();
      controllers.current.set(k, c);
      let answer: ReturnType<NonNullable<typeof resolve>>;
      try {
        answer = resolve(href(raw), c.signal);
      } catch {
        continue;
      }
      if (!(answer instanceof Promise)) {
        const r = answer;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- known at once: show it on the first frame
        if (r) setMeta((m) => ({ ...m, [k]: { status: "done", title: r.title, icon: r.icon } }));
        continue;
      }
      setMeta((m) => ({ ...m, [k]: { status: "loading" } }));
      answer
        .then((r) => {
          if (c.signal.aborted) return;
          setMeta((m) => ({ ...m, [k]: { status: "done", title: r?.title, icon: r?.icon } }));
        })
        .catch(() => {
          if (!c.signal.aborted) setMeta((m) => ({ ...m, [k]: { status: "done" } }));
        });
    }
  }, [links, resolve]);

  useEffect(() => {
    const map = controllers.current;
    return () => {
      map.forEach((c) => c.abort());
      map.clear();
    };
  }, []);

  const commit = (next: string[]) => {
    if (value === undefined) setInner(next);
    onChange?.(next);
  };

  // Keeps the mirror scrolled with the field when the text is wider than it.
  const syncScroll = useCallback(() => {
    const i = input.current;
    const m = mirror.current;
    if (i && m) m.style.transform = `translateX(${-i.scrollLeft}px)`;
  }, []);

  // Adds every URL in `pieces`; returns whether any text was used.
  const add = (pieces: string[], hold: number) => {
    const next = [...links];
    const fresh: Record<string, Born> = {};
    const r = field.current?.getBoundingClientRect();
    const from = r ? { x: r.left, y: r.top } : undefined;
    let dup: string | null = null;
    for (const raw of pieces) {
      const t = raw.trim().replace(/[.,;:!?)]+$/, "");
      if (!t || !URL_TOKEN.test(t)) continue;
      if (next.some((x) => keyOf(x) === keyOf(t))) {
        dup = keyOf(t);
        continue;
      }
      if (next.length >= max) break;
      next.push(t);
      fresh[keyOf(t)] = { hold, from };
    }
    const added = next.length - links.length;
    if (added) {
      setBorn((b) => ({ ...b, ...fresh }));
      commit(next);
      setAnnounce(`Added ${next.slice(links.length).map(domainOf).join(", ")}`);
    }
    if (dup) {
      const d = dup;
      setNudge((p) => ({ key: d, n: (p?.n ?? 0) + 1 }));
    }
    return added > 0 || dup !== null;
  };

  const remove = (i: number) => {
    const t = links[i];
    commit(links.filter((_, k) => k !== i));
    setAnnounce(`Removed ${domainOf(t)}`);
    setPicked(null);
    input.current?.focus();
  };

  // The unfold finished: the chip becomes the field's text in the same spot.
  const finishUnfold = (raw: string) => {
    setUnfolding(null);
    setJustUnfolded(keyOf(raw));
    setPicked(null);
    commit(links.filter((x) => x !== raw));
    caretToEnd.current = true;
    setText(raw);
    setAnnounce(`Editing ${domainOf(raw)}`);
  };

  const tryCommitText = () => {
    if (!text.trim()) return false;
    if (add([text], 0)) {
      setText("");
      return true;
    }
    setNudge((p) => ({ key: "field", n: (p?.n ?? 0) + 1 }));
    return false;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (unfolding) {
      e.preventDefault();
      return;
    }
    const caretAtStart = e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0;
    if (e.key === "Enter" || (e.key === " " && URL_TOKEN.test(text.trim()))) {
      if (text.trim()) e.preventDefault();
      tryCommitText();
      return;
    }
    if (e.key === "Backspace" && caretAtStart) {
      if (picked !== null) {
        e.preventDefault();
        // The last chip unfolds back into text; one further in is removed.
        if (picked === links.length - 1 && !text) {
          setUnfolding(links[picked]);
          setPicked(null);
        }
        else remove(picked);
      } else if (!text && links.length) {
        e.preventDefault();
        setPicked(links.length - 1);
      }
      return;
    }
    if (e.key === "Delete" && picked !== null) {
      e.preventDefault();
      remove(picked);
      return;
    }
    if (e.key === "ArrowLeft" && caretAtStart && links.length) {
      e.preventDefault();
      setPicked((p) => (p === null ? links.length - 1 : Math.max(0, p - 1)));
      return;
    }
    if (e.key === "ArrowRight" && picked !== null) {
      e.preventDefault();
      setPicked((p) => (p === null || p >= links.length - 1 ? null : p + 1));
      return;
    }
    if (e.key === "Escape" && picked !== null) {
      e.preventDefault();
      setPicked(null);
      return;
    }
    if (picked !== null) setPicked(null);
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    const found = pasted.match(URL_ANY);
    if (!found) return;
    // Only take over the paste when it's links and nothing else.
    const rest = pasted.replace(URL_ANY, "").replace(/[\s,;]+/g, "");
    if (rest) return;
    e.preventDefault();
    add(found, reduced ? 0 : PASTE_HOLD);
  };

  const full = links.length >= max;
  useNudge(field, nudge?.key === "field" ? nudge.n : 0, reduced);

  return (
    <motion.div
      // overflow: clip can't be scrolled, but older browsers fall back to
      // hidden, which the browser scrolls to reveal a focused field mid-wrap.
      onScroll={(e) => {
        e.currentTarget.scrollTop = 0;
        e.currentTarget.scrollLeft = 0;
      }}
      onPointerDown={(e) => {
        if (disabled || (e.target as Element).closest("a, button, input")) return;
        e.preventDefault();
        input.current?.focus();
      }}
      ref={boxRef}
      className={cn(
        "relative w-full cursor-text overflow-clip rounded-xl bg-muted text-sm outline-none transition-shadow duration-150",
        "has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-foreground/[0.07]",
        disabled && "pointer-events-none opacity-50",
        className,
      )}
      style={{ padding: PX }}
    >
      <LayoutGroup id={id}>
        <div ref={flow} className="flex flex-wrap items-center gap-1.5">
          <ul aria-label={label} className="contents">
            <AnimatePresence initial={false} mode="popLayout" custom={justUnfolded}>
              {links.map((raw, i) => {
                const k = keyOf(raw);
                return (
                  <motion.li
                    key={k}
                    layout={reduced ? false : "position"}
                    transition={spring}
                    custom={justUnfolded}
                    variants={{
                      gone: (j: string | null) =>
                        j === k
                          ? { opacity: 0, transition: { duration: 0 } }
                          : { opacity: 0, filter: "blur(2px)", transition: { duration: 0.15, ease: "easeOut" } },
                    }}
                    exit="gone"
                    className="relative flex min-w-0 max-w-full shrink-0"
                  >
                    <Chip
                      raw={raw}
                      meta={meta[k]}
                      favicon={meta[k]?.icon ?? favicon?.(href(raw))}
                      born={born[k]}
                      onBorn={() =>
                        setBorn((b) => {
                          const rest = { ...b };
                          delete rest[k];
                          return rest;
                        })
                      }
                      unfolding={unfolding === raw}
                      onUnfolded={() => finishUnfold(raw)}
                      picked={picked === i}
                      nudge={nudge?.key === k ? nudge.n : 0}
                      openOnClick={openOnClick}
                      disabled={disabled}
                      duration={duration}
                      reduced={reduced}
                      onRemove={() => remove(i)}
                    />
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>

          {/* The field. Its own text is transparent; the mirror under it draws
              the same text so a chip's raw URL and the typed URL are the same
              DOM text in the same place when one becomes the other. */}
          {/* No layout animation here: the chip before it changes width every
              frame while folding, and a glide measured at the start would fight
              that and land in the wrong place. The field simply follows. */}
          <div ref={field} className="relative grid min-w-[10ch] grow basis-[10ch] overflow-clip">
            <span aria-hidden className="pointer-events-none flex h-7 items-center overflow-hidden whitespace-pre [grid-area:1/1]">
              <span ref={mirror} className="text-foreground" style={{ paddingInline: PX }}>
                {text}
              </span>
            </span>
            <input
              ref={input}
              value={text}
              disabled={disabled}
              readOnly={full}
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => {
                setText(e.target.value);
                setPicked(null);
              }}
              onScroll={syncScroll}
              onSelect={syncScroll}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              onBlur={() => {
                setPicked(null);
                if (text.trim() && URL_TOKEN.test(text.trim()) && add([text], 0)) setText("");
              }}
              placeholder={links.length || full ? "" : placeholder}
              aria-label={label}
              className="h-7 w-full min-w-0 bg-transparent text-transparent caret-foreground outline-none [-webkit-text-fill-color:transparent] [grid-area:1/1] placeholder:text-muted-foreground placeholder:[-webkit-text-fill-color:var(--muted-foreground)]"
              style={{ paddingInline: PX }}
            />
          </div>
        </div>
      </LayoutGroup>
      <span role="status" aria-live="polite" className="sr-only">
        {announce}
      </span>
    </motion.div>
  );
}

type ChipProps = {
  raw: string;
  meta?: Meta;
  favicon?: ReactNode;
  born?: Born;
  onBorn: () => void;
  unfolding: boolean;
  onUnfolded: () => void;
  picked: boolean;
  nudge: number;
  openOnClick: boolean;
  disabled: boolean;
  duration: number;
  reduced: boolean;
  onRemove: () => void;
};

// One link. The outer box has width auto at rest; while folding, unfolding or
// taking a new title it's given explicit pixel widths so it eases between them.
// Text inside never scales: the box clips it instead.
function Chip({
  raw,
  meta,
  favicon,
  born,
  onBorn,
  unfolding,
  onUnfolded,
  picked,
  nudge,
  openOnClick,
  disabled,
  duration,
  reduced,
  onRemove,
}: ChipProps) {
  const box = useRef<HTMLSpanElement>(null);
  const rawEl = useRef<HTMLSpanElement>(null);
  const content = useRef<HTMLSpanElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const lastWidth = useRef(0);
  const busy = useRef(false);
  const retarget = useRef<(() => void) | null>(null);
  const onBornRef = useRef(onBorn);
  const onUnfoldedRef = useRef(onUnfolded);
  useLayoutEffect(() => {
    onBornRef.current = onBorn;
    onUnfoldedRef.current = onUnfolded;
  });

  const domain = domainOf(raw);
  const title = meta?.title;
  const loading = meta?.status === "loading";
  const spring = { type: "spring", duration, bounce: 0 } as const;

  const shell = useRef<HTMLSpanElement>(null);
  useNudge(shell, nudge, reduced);

  const rawWidth = () => (rawEl.current ? w(rawEl.current) : 0);
  // The row the chips wrap in: a chip is never wider than it.
  const row = () => box.current?.closest("ul")?.parentElement ?? null;
  const maxWidth = () => row()?.clientWidth ?? Infinity;

  // Fold in from raw text on mount, when the chip came from text.
  useLayoutEffect(() => {
    const el = box.current;
    const r = rawEl.current;
    const c = content.current;
    const f = fill.current;
    if (!el || !r || !c || !f) return;
    const sh = shell.current;
    let restW = w(el);
    lastWidth.current = restW;
    if (!born || reduced || !sh) {
      if (born) onBornRef.current();
      return;
    }
    busy.current = true;
    const fromW = Math.min(rawWidth(), maxWidth());
    // The slot is the chip's resting width from the start, so the row settles
    // at once: the chip never wraps halfway through, and the field after it
    // doesn't hop to a new row and back. The wider URL overflows the slot
    // while it folds (clipped by the field's edge). If even the resting width
    // doesn't fit, the chip glides to the next row from where the text was.
    sh.style.minWidth = `${Math.min(restW, maxWidth())}px`;
    sh.style.width = `${Math.min(restW, maxWidth())}px`;
    el.style.maxWidth = "none";
    // Without this the box shrinks to its slot as a flex child, and the width
    // ease would start already at its end.
    el.style.flexShrink = "0";
    // The content keeps its resting width while the box clips it, so its
    // text never squeezes into ellipses mid-fold.
    c.style.width = `${w(c)}px`;
    c.style.flexShrink = "0";
    el.style.width = `${fromW}px`;
    r.style.opacity = "1";
    c.style.opacity = "0";
    const at = el.getBoundingClientRect();
    const dx = born.from ? born.from.x - at.left : 0;
    const dy = born.from ? born.from.y - at.top : 0;
    const glide = Math.abs(dx) + Math.abs(dy) > 1;
    // A chip that travels to another row carries its fill from the start, so
    // it reads as one pill moving rather than loose text crossing other chips.
    f.style.opacity = glide ? "1" : "0";
    if (glide) sh.style.transform = `translateX(${dx}px) translateY(${dy}px)`;
    const anims: { stop: () => void }[] = [];
    let sizing: ReturnType<typeof animate> | null = null;
    let started = false;
    const finish = () => {
      anims.forEach((a) => a.stop());
      el.style.width = "";
      el.style.maxWidth = "";
      el.style.flexShrink = "";
      sh.style.minWidth = "";
      sh.style.width = "";
      sh.style.transform = "";
      c.style.width = "";
      c.style.flexShrink = "";
      c.style.opacity = "";
      c.style.transform = "";
      r.style.opacity = "0";
      f.style.opacity = "";
      busy.current = false;
      retarget.current = null;
      lastWidth.current = w(el);
      onBornRef.current();
    };
    // Eases the box to the content's resting width; the fold ends when it lands.
    const size = () => {
      sizing?.stop();
      const a = animate(el, { width: restW }, spring);
      sizing = a;
      a.then(() => sizing === a && finish());
    };
    // The title landed mid-fold: aim for the new width instead of snapping at the end.
    retarget.current = () => {
      c.style.width = "";
      restW = w(c);
      c.style.width = `${restW}px`;
      sh.style.minWidth = `${Math.min(restW, maxWidth())}px`;
      sh.style.width = `${Math.min(restW, maxWidth())}px`;
      if (started) size();
    };
    const t = window.setTimeout(() => {
      started = true;
      if (glide) anims.push(animate(sh, { x: [dx, 0], y: [dy, 0] }, spring));
      anims.push(
        animate(f, { opacity: 1 }, { duration: duration * 0.5, ease: "easeOut" }),
        // The URL is gone before the chip's label arrives, so the two never
        // show as doubled text.
        animate(r, { opacity: 0 }, { duration: duration * 0.22, ease: "easeIn" }),
        animate(c, { opacity: 1, x: [-4, 0] }, { duration: duration * 0.55, ease: "easeOut", delay: duration * 0.24 }),
      );
      size();
    }, born.hold);
    return () => {
      window.clearTimeout(t);
      sizing?.stop();
      sizing = null;
      retarget.current = null;
      anims.forEach((a) => a.stop());
      // Back to rest, so a re-run (Strict Mode) measures the real layout.
      for (const [node, props] of [
        [el, ["width", "maxWidth", "flexShrink"]],
        [sh, ["minWidth", "width", "transform"]],
        [c, ["width", "flexShrink", "opacity", "transform"]],
        [r, ["opacity"]],
        [f, ["opacity"]],
      ] as const)
        for (const k of props) node.style[k] = "";
      busy.current = false;
    };
    // Mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A title arriving changes the chip's width: ease to it instead of jumping.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (busy.current) {
      retarget.current?.();
      return;
    }
    const from = lastWidth.current;
    const to = w(el);
    lastWidth.current = to;
    if (!from || from === to || reduced) return;
    const c = content.current;
    if (c) {
      c.style.width = `${w(c)}px`;
      c.style.flexShrink = "0";
    }
    el.style.width = `${from}px`;
    const a = animate(el, { width: to }, spring);
    const rest = () => {
      el.style.width = "";
      if (c) {
        c.style.width = "";
        c.style.flexShrink = "";
      }
    };
    a.then(rest);
    return () => {
      a.stop();
      rest();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, loading]);

  // Unfold back to raw text, then hand over to the field.
  useEffect(() => {
    if (!unfolding) return;
    const el = box.current;
    const r = rawEl.current;
    const c = content.current;
    const f = fill.current;
    if (!el || !r || !c || !f) return;
    if (reduced) {
      onUnfoldedRef.current();
      return;
    }
    busy.current = true;
    c.style.width = `${w(c)}px`;
    c.style.flexShrink = "0";
    el.style.flexShrink = "0";
    el.style.width = `${w(el)}px`;
    // Grow only as far as the end of its row, where the field will sit. A URL
    // longer than that scrolls to its end, as the field shows it with the
    // caret after the last character.
    const rowEl = row();
    const room = rowEl ? rowEl.getBoundingClientRect().right - el.getBoundingClientRect().left : Infinity;
    const fullW = rawWidth();
    const toW = Math.min(fullW, room);
    const anims = [
      animate(el, { width: toW }, spring),
      ...(fullW > toW ? [animate(r, { x: -(fullW - toW) }, { ...spring, delay: duration * 0.2 })] : []),
      animate(c, { opacity: 0, x: -4 }, { duration: duration * 0.3, ease: "easeIn" }),
      animate(f, { opacity: 0 }, { duration: duration * 0.6, ease: "easeIn", delay: duration * 0.2 }),
      animate(r, { opacity: 1 }, { duration: duration * 0.35, ease: "easeOut", delay: duration * 0.15 }),
    ];
    Promise.all(anims.map((a) => a as unknown as Promise<void>)).then(() => onUnfoldedRef.current());
    return () => anims.forEach((a) => a.stop());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unfolding]);

  return (
    <span ref={shell} className="relative flex min-w-0 max-w-full">
      <span ref={box} className="group/chip relative flex h-7 min-w-0 max-w-full items-center overflow-hidden rounded-lg">
        <span
          ref={fill}
          aria-hidden
          className={cn("absolute inset-0 transition-colors duration-150", picked ? "bg-foreground" : "bg-background")}
        />
        {/* The URL as typed, under the chip. Visible only while folding. */}
        <span
          ref={rawEl}
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 flex items-center whitespace-pre text-foreground opacity-0"
          style={{ paddingInline: PX }}
        >
          {raw}
        </span>
        <span ref={content} className="relative flex min-w-0 items-center">
          <a
            href={href(raw)}
            target="_blank"
            rel="noopener noreferrer"
            tabIndex={-1}
            onClick={(e) => {
              if (!openOnClick || disabled) e.preventDefault();
            }}
            title={href(raw)}
            className={cn(
              "flex min-w-0 items-center gap-1.5 whitespace-nowrap outline-none",
              picked ? "text-background" : "text-foreground",
            )}
            style={{ paddingLeft: PX }}
          >
            <Favicon icon={favicon} domain={domain} picked={picked} />
            <span className="max-w-[22ch] truncate font-medium">{title ?? domain}</span>
            {title ? (
              <span className={cn("max-w-[16ch] truncate", picked ? "text-background/60" : "text-muted-foreground")}>{domain}</span>
            ) : (
              pathOf(raw) && (
                <span className={cn("max-w-[14ch] truncate", picked ? "text-background/60" : "text-muted-foreground")}>{pathOf(raw)}</span>
              )
            )}
          </a>
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Remove ${domain}`}
            disabled={disabled}
            onClick={onRemove}
            className={cn(
              "relative ml-0.5 mr-0.5 grid size-6 shrink-0 cursor-pointer place-items-center rounded-md outline-none transition-colors duration-150",
              picked ? "text-background/70 hover:text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <svg aria-hidden width={10} height={10} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round">
              <path d="M2 2l6 6M8 2l-6 6" />
            </svg>
          </button>
        </span>
      </span>
    </span>
  );
}

// A small side-to-side shake each time `n` counts up: "already here" or "not a link".
function useNudge(ref: RefObject<HTMLElement | null>, n: number, reduced: boolean) {
  useEffect(() => {
    if (!n || reduced || !ref.current) return;
    const a = animate(ref.current, { x: [0, -3, 3, -2, 0] }, { duration: 0.3, ease: "easeOut" });
    return () => a.stop();
  }, [n, reduced, ref]);
}

// Image favicons that have loaded once, so a chip made later shows them at once.
const loadedIcons = new Set<string>();

// The favicon slot. A letter tile holds the place; a node icon shows at once,
// an image icon loads behind the tile and fades in when it's ready (and never
// if it fails), so the slot never blinks empty.
function Favicon({ icon, domain, picked }: { icon?: ReactNode; domain: string; picked: boolean }) {
  const src = typeof icon === "string" ? icon : null;
  const [ready, setReady] = useState(() => !src || loadedIcons.has(src));
  const [shownSrc, setShownSrc] = useState(src);
  if (src !== shownSrc) {
    setShownSrc(src);
    setReady(!src || loadedIcons.has(src));
  }
  const hasIcon = !!icon && ready;
  const letter = (
    <span
      aria-hidden
      className={cn(
        "absolute inset-0 grid place-items-center rounded-[4px] text-[10px] font-semibold uppercase leading-none transition-opacity duration-200",
        picked ? "bg-background/20 text-background" : "bg-muted text-muted-foreground",
        hasIcon ? "opacity-0" : "opacity-100",
      )}
    >
      {domain.charAt(0)}
    </span>
  );
  return (
    <span className="relative grid size-4 shrink-0 place-items-center">
      {letter}
      {src ? (
        <img
          src={src}
          alt=""
          width={16}
          height={16}
          decoding="async"
          onLoad={() => {
            loadedIcons.add(src);
            setReady(true);
          }}
          className={cn("relative size-4 rounded-[3px] transition-opacity duration-200", ready ? "opacity-100" : "opacity-0")}
        />
      ) : icon ? (
        <span className="relative grid size-4 place-items-center [&>svg]:size-4">{icon}</span>
      ) : null}
    </span>
  );
}
