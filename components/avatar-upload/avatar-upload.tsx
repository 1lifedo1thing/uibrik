"use client";

import { useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useSpring,
  useTransform,
} from "motion/react";
import { IconCameraFilled, IconCheck, IconUserFilled } from "@tabler/icons-react";
import { cn } from "@/lib/utils";

// Avatar Upload. Pick, drop or paste a photo and it shows at once, blurred,
// inside the avatar, while a ring around the edge fills with the upload's
// progress. The blur clears as the ring fills, so at 100% the photo is
// already sharp: the picture you end on is the one you saw arrive, never a
// swap to a fresh copy.
//
// The blur isn't a CSS filter: WebKit splits filtered layers into tiles (a
// seam flickers down the middle) and can leave the photo soft after the
// filter clears. Instead two blurred copies are made once, in a canvas, and
// laid over the untouched photo; they fade out as the upload runs. Pressing the avatar while it uploads cancels and
// puts the old photo back; a failed upload keeps the photo blurred with a
// red ring and a Retry.

export type AvatarUploadProps = {
  /** Image URL (controlled). Pair with `onChange`. */
  value?: string | null;
  /** Image URL on mount (uncontrolled). */
  defaultValue?: string | null;
  /** Called with the new image URL, or null when removed. `file` is the picked file. */
  onChange?: (src: string | null, file?: File) => void;
  /**
   * Uploads the file. Report progress from 0 to 1 and resolve with the stored
   * image's URL (or nothing to keep the local preview). Throw to fail. Leave
   * out to accept the file locally with no upload.
   */
  onUpload?: (file: File, ctx: { onProgress: (p: number) => void; signal: AbortSignal }) => Promise<string | void>;
  /** Name for the initials shown with no photo, and for screen readers. */
  name?: string;
  /** Diameter in px. */
  size?: number;
  shape?: "circle" | "rounded";
  /** Blur on the photo at 0%, in px. It clears as the upload runs. */
  blur?: number;
  /** Largest file accepted, in MB. */
  maxSizeMb?: number;
  /** Show a Remove action under a set photo. */
  removable?: boolean;
  /** Show the line of status and hints under the avatar. */
  showStatus?: boolean;
  /** Which files to take, as an <input accept> string. */
  accept?: string;
  disabled?: boolean;
  className?: string;
};

type Phase = "idle" | "uploading" | "done" | "error";

const GAP = 3; // space between the avatar and the ring, px
const STROKE = 2.5;

const initials = (name?: string) =>
  name
    ?.trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") ?? "";

// The ring's path, starting at top centre and running clockwise, so a
// dash offset of 1 - p draws p of it. A circle, or a rounded square whose
// corners stay concentric with the avatar's.
function ringPath(size: number, shape: "circle" | "rounded") {
  const o = STROKE / 2;
  const s = size + (GAP + STROKE) * 2;
  const c = s / 2;
  if (shape === "circle") {
    const r = c - o;
    return `M ${c} ${o} A ${r} ${r} 0 1 1 ${c} ${s - o} A ${r} ${r} 0 1 1 ${c} ${o}`;
  }
  const a = o;
  const b = s - o;
  const r = size * 0.28 + GAP + STROKE / 2;
  return [
    `M ${c} ${a}`,
    `H ${b - r} A ${r} ${r} 0 0 1 ${b} ${a + r}`,
    `V ${b - r} A ${r} ${r} 0 0 1 ${b - r} ${b}`,
    `H ${a + r} A ${r} ${r} 0 0 1 ${a} ${b - r}`,
    `V ${a + r} A ${r} ${r} 0 0 1 ${a + r} ${a}`,
    "Z",
  ].join(" ");
}

type Blurs = { heavy: string; light: string };

// Box blur, three passes (close to a Gaussian), on RGBA pixels. Edges clamp,
// so the blur never pulls in a dark or transparent rim.
function boxBlur(data: Uint8ClampedArray, w: number, h: number, r: number) {
  if (r < 1) return;
  const tmp = new Float32Array(data.length);
  const pass = (src: ArrayLike<number>, dst: Float32Array | Uint8ClampedArray, horizontal: boolean) => {
    const len = horizontal ? w : h;
    const lines = horizontal ? h : w;
    const span = r * 2 + 1;
    for (let line = 0; line < lines; line++) {
      const at = (i: number) => {
        const c = Math.min(len - 1, Math.max(0, i));
        return ((horizontal ? line * w + c : c * w + line) * 4) | 0;
      };
      for (let ch = 0; ch < 4; ch++) {
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += src[at(i) + ch];
        for (let i = 0; i < len; i++) {
          dst[at(i) + ch] = sum / span;
          sum += src[at(i + r + 1) + ch] - src[at(i - r) + ch];
        }
      }
    }
  };
  for (let k = 0; k < 3; k++) {
    pass(data, tmp, true);
    pass(tmp, data, false);
  }
}

// Two blurred copies of the photo, cropped like object-fit: cover: a heavy
// one drawn small (it's soft anyway, and cheap) and a light one at full size.
function makeBlurs(img: HTMLImageElement, size: number, blur: number): Blurs {
  const draw = (n: number, radius: number) => {
    const c = document.createElement("canvas");
    c.width = c.height = n;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("no canvas");
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const side = Math.min(iw, ih);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (iw - side) / 2, (ih - side) / 2, side, side, 0, 0, n, n);
    const px = ctx.getImageData(0, 0, n, n);
    boxBlur(px.data, n, n, Math.round(radius));
    ctx.putImageData(px, 0, 0);
    return c.toDataURL();
  };
  const full = Math.min(256, Math.round(size * Math.min(window.devicePixelRatio || 1, 2)));
  return {
    heavy: draw(40, (blur * 40) / size),
    light: draw(full, (blur * 0.35 * full) / size),
  };
}

export function AvatarUpload({
  value,
  defaultValue = null,
  onChange,
  onUpload,
  name,
  size = 96,
  shape = "circle",
  blur = 10,
  maxSizeMb = 5,
  removable = true,
  showStatus = true,
  accept = "image/png,image/jpeg,image/webp,image/gif,image/avif",
  disabled = false,
  className,
}: AvatarUploadProps) {
  const id = useId();
  const reduced = useReducedMotion() ?? false;
  const [inner, setInner] = useState<string | null>(defaultValue);
  const committed = value === undefined ? inner : value;
  // The local copy of a picked photo, shown from the moment it's decoded until
  // the parent hands us a different image.
  const [local, setLocal] = useState<{ url: string; committed: string | null; blurs?: Blurs } | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pct, setPct] = useState(0);
  // Whether a failed upload can be retried (mirrors job.current for render).
  const [canRetry, setCanRetry] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const job = useRef<{ file: File; url: string; abort: AbortController } | null>(null);
  const doneTimer = useRef<number | undefined>(undefined);

  // Progress: the raw value from the upload, eased so jumps glide.
  const raw = useMotionValue(0);
  const eased = useSpring(raw, { stiffness: 140, damping: 26, restDelta: 0.001 });
  const dash = useTransform(eased, (p) => 1 - p);
  const ringOpacity = useMotionValue(0);
  // Heavy blur gives way to light blur over the first half, light blur to the
  // sharp photo over the second.
  const heavyOpacity = useTransform(eased, [0, 0.55], [1, 0]);
  const lightOpacity = useTransform(eased, [0.4, 1], [1, 0]);
  useMotionValueEvent(eased, "change", (p) => setPct(Math.round(p * 100)));

  useEffect(
    () => () => {
      job.current?.abort.abort();
      window.clearTimeout(doneTimer.current);
    },
    [],
  );

  // A new image from the parent replaces our local copy.
  const shown = local && (phase === "uploading" || phase === "error" || committed === local.committed) ? local.url : committed;

  const commit = (src: string | null, file?: File) => {
    if (value === undefined) setInner(src);
    onChange?.(src, file);
  };

  const fail = (message: string) => {
    setError(message);
    setPhase("error");
  };

  // A file turned away before upload: say why, then go back to rest.
  const reject = (message: string) => {
    if (job.current && phase !== "error") return;
    job.current = null;
    setCanRetry(false);
    fail(message);
    window.clearTimeout(doneTimer.current);
    doneTimer.current = window.setTimeout(() => {
      setPhase((p) => (p === "error" ? "idle" : p));
      setError(null);
    }, 2400);
  };

  const run = async (file: File, url: string) => {
    const abort = new AbortController();
    job.current = { file, url, abort };
    setCanRetry(true);
    setError(null);
    setPhase("uploading");
    raw.jump(0);
    eased.jump(0);
    ringOpacity.set(1);
    try {
      let result: string | void = undefined;
      if (onUpload) {
        result = await onUpload(file, {
          onProgress: (p) => {
            if (!abort.signal.aborted) raw.set(Math.max(raw.get(), Math.min(1, Math.max(0, p)) * 0.98));
          },
          signal: abort.signal,
        });
      }
      if (abort.signal.aborted) return;
      raw.set(1);
      // Wait for the ring to close and the blur to clear before settling.
      await new Promise<void>((done) => {
        if (reduced || eased.get() > 0.995) return done();
        const off = eased.on("change", (p) => {
          if (p > 0.995) {
            off();
            done();
          }
        });
      });
      if (abort.signal.aborted) return;
      eased.jump(1);
      const src = result || url;
      setLocal({ url, committed: src });
      commit(src, file);
      job.current = null;
      setCanRetry(false);
      setPhase("done");
      animate(ringOpacity, 0, { duration: 0.3, ease: "easeOut", delay: 0.15 });
      window.clearTimeout(doneTimer.current);
      doneTimer.current = window.setTimeout(() => setPhase((p) => (p === "done" ? "idle" : p)), 1600);
    } catch {
      if (abort.signal.aborted) return;
      fail("Upload failed");
    }
  };

  const take = async (file: File | undefined | null) => {
    if (!file || disabled) return;
    if (!file.type.startsWith("image/")) return reject("Not an image");
    if (file.size > maxSizeMb * 1024 * 1024) return reject(`Over ${maxSizeMb} MB`);
    job.current?.abort.abort();
    window.clearTimeout(doneTimer.current);
    const url = URL.createObjectURL(file);
    // Decode first so the photo appears whole, never painting in.
    const img = new Image();
    try {
      img.src = url;
      await img.decode();
    } catch {
      URL.revokeObjectURL(url);
      return reject("Couldn't read that image");
    }
    let blurs: Blurs | undefined;
    if (blur > 0) {
      try {
        blurs = makeBlurs(img, size, blur);
      } catch {
        blurs = undefined;
      }
    }
    raw.jump(0);
    eased.jump(0);
    setLocal({ url, committed, blurs });
    run(file, url);
  };

  const cancel = () => {
    const j = job.current;
    if (!j) return;
    j.abort.abort();
    job.current = null;
    setCanRetry(false);
    URL.revokeObjectURL(j.url);
    setLocal(null);
    setPhase("idle");
    animate(ringOpacity, 0, { duration: 0.2 });
    raw.jump(1);
    eased.jump(1);
  };

  const retry = () => {
    const j = job.current;
    if (j) run(j.file, j.url);
  };

  const remove = () => {
    job.current = null;
    setCanRetry(false);
    setLocal(null);
    setError(null);
    setPhase("idle");
    commit(null);
  };

  const onPress = () => {
    if (disabled) return;
    if (phase === "uploading") return cancel();
    if (phase === "error" && job.current) return retry();
    fileInput.current?.click();
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    take(e.dataTransfer.files?.[0]);
  };

  const onPaste = (e: ClipboardEvent) => {
    const file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith("image/"));
    if (!file) return;
    e.preventDefault();
    take(file);
  };

  const act = (a?: "cancel" | "retry" | "remove") => {
    if (a === "cancel") cancel();
    else if (a === "retry") retry();
    else if (a === "remove") remove();
  };

  const uploading = phase === "uploading";
  const failed = phase === "error";
  const outer = size + (GAP + STROKE) * 2;
  const radius = shape === "circle" ? "50%" : size * 0.28;
  // While a photo is uploading or failed, the blur and ring follow progress;
  // otherwise the photo rests sharp.
  const live = uploading || (failed && canRetry);

  const status = (() => {
    if (uploading) return { key: "up", text: "Uploading", pct, action: { label: "Cancel", id: "cancel" as const } };
    if (failed) return { key: `err-${error}`, text: error ?? "Upload failed", tone: "error" as const, action: canRetry ? { label: "Retry", id: "retry" as const } : undefined };
    if (phase === "done") return { key: "done", text: "Saved", icon: true };
    if (shown && removable) return { key: "set", text: "", action: { label: "Remove photo", id: "remove" as const } };
    if (!shown) return { key: "hint", text: `PNG, JPG or WebP up to ${maxSizeMb} MB` };
    return null;
  })();

  return (
    <div className={cn("inline-flex flex-col items-center gap-3", className)}>
      <div
        className="relative"
        style={{ width: outer, height: outer }}
        onDragEnter={(e) => {
          if (disabled || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragOver={(e) => {
          if (disabled) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={onDrop}
      >
        {/* Ring: a faint track while a drop hovers or an upload runs, and the progress over it. */}
        <svg aria-hidden width={outer} height={outer} className="pointer-events-none absolute inset-0 overflow-visible">
          <motion.path
            d={ringPath(size, shape)}
            fill="none"
            strokeWidth={STROKE}
            className="stroke-foreground/10"
            initial={false}
            animate={{ opacity: dragging || live ? 1 : 0 }}
            transition={{ duration: 0.2 }}
          />
          <motion.path
            d={ringPath(size, shape)}
            fill="none"
            strokeWidth={STROKE}
            strokeLinecap="round"
            pathLength={1}
            strokeDasharray="1 1"
            className={cn("transition-[stroke] duration-200", failed ? "stroke-red-500" : "stroke-foreground")}
            style={{ strokeDashoffset: dash, opacity: ringOpacity }}
          />
        </svg>

        <motion.button
          type="button"
          onClick={onPress}
          onPaste={onPaste}
          disabled={disabled}
          aria-label={
            uploading ? `Uploading photo, ${pct}%. Press to cancel` : failed && canRetry ? "Upload failed. Press to retry" : shown ? `Change photo${name ? ` for ${name}` : ""}` : `Add photo${name ? ` for ${name}` : ""}`
          }
          aria-describedby={showStatus ? `${id}-status` : undefined}
          animate={{ scale: dragging && !reduced ? 1.04 : 1 }}
          transition={{ type: "spring", duration: 0.3, bounce: 0 }}
          className={cn(
            "group/avatar absolute grid cursor-pointer place-items-center overflow-hidden bg-muted text-muted-foreground outline-none transition-colors duration-200",
            "focus-visible:ring-2 focus-visible:ring-foreground/20 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            dragging && "bg-foreground/10",
            disabled && "cursor-not-allowed opacity-50",
          )}
          style={{ width: size, height: size, left: GAP + STROKE, top: GAP + STROKE, borderRadius: radius }}
        >
          {shown ? (
            <>
              <img
                key={shown}
                src={shown}
                alt=""
                draggable={false}
                decoding="async"
                width={size}
                height={size}
                className="absolute inset-0 size-full object-cover"
              />
              {live && local?.blurs && (
                <>
                  <motion.img aria-hidden alt="" src={local.blurs.light} draggable={false} className="absolute inset-0 size-full" style={{ opacity: lightOpacity }} />
                  <motion.img aria-hidden alt="" src={local.blurs.heavy} draggable={false} className="absolute inset-0 size-full" style={{ opacity: heavyOpacity }} />
                </>
              )}
            </>
          ) : name ? (
            <span className="select-none font-medium tracking-tight" style={{ fontSize: size * 0.34 }}>
              {initials(name)}
            </span>
          ) : (
            <IconUserFilled aria-hidden style={{ width: size * 0.42, height: size * 0.42 }} />
          )}

          {/* Hover wash with a camera on a set photo: says "press to change". */}
          {shown && !live && (
            <span
              aria-hidden
              className="absolute inset-0 grid place-items-center bg-black/40 text-white opacity-0 transition-opacity duration-150 group-hover/avatar:opacity-100 group-focus-visible/avatar:opacity-100"
            >
              <IconCameraFilled style={{ width: Math.max(18, size * 0.22), height: Math.max(18, size * 0.22) }} />
            </span>
          )}
        </motion.button>

        {/* Camera badge: says "add a photo" while there's none. Once a photo is
            set, the hover wash with its camera says "change" instead. */}
        <AnimatePresence initial={false}>
          {!shown && !live && (
            <motion.span
              aria-hidden
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={{ type: "spring", duration: 0.3, bounce: 0 }}
              className="pointer-events-none absolute grid place-items-center rounded-full bg-foreground text-background outline-[3px] outline-background [outline-style:solid]"
              style={{
                width: Math.max(24, size * 0.28),
                height: Math.max(24, size * 0.28),
                right: shape === "circle" ? GAP + STROKE + size * 0.02 : GAP + STROKE - 4,
                bottom: shape === "circle" ? GAP + STROKE + size * 0.02 : GAP + STROKE - 4,
              }}
            >
              <IconCameraFilled style={{ width: Math.max(13, size * 0.15), height: Math.max(13, size * 0.15) }} />
            </motion.span>
          )}
        </AnimatePresence>

        <input
          ref={fileInput}
          type="file"
          accept={accept}
          tabIndex={-1}
          aria-hidden
          className="hidden"
          onChange={(e) => {
            take(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      {showStatus && (
        <div id={`${id}-status`} aria-live="polite" className="relative flex h-5 items-center justify-center text-[13px]">
          <AnimatePresence initial={false} mode="popLayout">
            {status && (
              <motion.span
                key={status.key}
                initial={{ opacity: 0, y: 4, filter: "blur(2px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                exit={{ opacity: 0, y: -4, filter: "blur(2px)" }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                className={cn(
                  "flex items-center gap-1.5 whitespace-nowrap",
                  status.tone === "error" ? "text-red-600 dark:text-red-400" : "text-muted-foreground",
                )}
              >
                {status.icon && <IconCheck aria-hidden className="size-3.5 text-foreground" stroke={2.25} />}
                {status.text && <span>{status.text}</span>}
                {"pct" in status && (
                  // Fixed width, so Cancel doesn't shift as the digits change.
                  <span className="-ml-0.5 inline-block w-[4ch] text-left tabular-nums">{status.pct}%</span>
                )}
                {status.action && (
                  <button
                    type="button"
                    onClick={() => act(status.action?.id)}
                    className="cursor-pointer rounded font-medium text-foreground outline-none transition-opacity hover:opacity-70 focus-visible:ring-2 focus-visible:ring-foreground/20"
                  >
                    {status.action.label}
                  </button>
                )}
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
