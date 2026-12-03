"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from "motion/react";
import { IconCheck, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import {
  AutoHeight,
  Button,
  CARD,
  Count,
  EASE,
  FOCUS,
  GREEN,
  PANEL,
  SPRING,
  Spinner,
} from "../_onboarding/onboarding-kit";

// Inline connect. A list of apps to link during setup. Pressing Connect opens
// that row in place into a short consent panel (what the app will be able to
// do, Authorize and Cancel) with no dialog in the way. Once it's authorized
// the button turns green, the row folds away and its logo flies up into the
// strip of connected apps at the top. Pressing a logo in the strip
// disconnects it and sends it back to its row.

export type ConnectApp = {
  id: string;
  name: string;
  /** One line under the name. */
  description?: string;
  /** The app's logo, drawn about 20px. */
  icon: ReactNode;
  /** A soft tile colour behind the logo, e.g. the brand colour. */
  color?: string;
  /** What connecting allows, listed in the consent panel. */
  scopes?: readonly string[];
};

export type InlineConnectProps = {
  apps: readonly ConnectApp[];
  /** Connected app ids, controlled. */
  value?: string[];
  /** Connected app ids on mount, uncontrolled. */
  defaultValue?: string[];
  onValueChange?: (connected: string[]) => void;
  /** Called by Authorize. Return a promise to show a spinner; if it rejects, the row stays open. */
  onConnect?: (id: string) => void | Promise<unknown>;
  onDisconnect?: (id: string) => void;
  title?: string;
  /** Seconds a logo takes to fly into the strip. */
  duration?: number;
  className?: string;
};

const TILE =
  "grid size-9 shrink-0 place-items-center rounded-xl [&_svg]:size-5";

export function InlineConnect({
  apps,
  value,
  defaultValue = [],
  onValueChange,
  onConnect,
  onDisconnect,
  title = "Connect your tools",
  duration = 0.55,
  className,
}: InlineConnectProps) {
  const reduce = !!useReducedMotion();
  const [inner, setInner] = useState(defaultValue);
  const connected = value ?? inner;
  const set = (next: string[]) => {
    if (value === undefined) setInner(next);
    onValueChange?.(next);
  };

  const [open, setOpen] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "busy" | "done">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const connectedApps = connected
    .map((id) => apps.find((a) => a.id === id))
    .filter((a) => !!a);
  const pending = apps.filter((a) => !connected.includes(a.id));

  const move = reduce ? { duration: 0 } : { ...SPRING, duration };
  const row = { duration: reduce ? 0 : 0.42, ease: EASE };

  const authorize = async (id: string) => {
    if (phase !== "idle") return;
    setPhase("busy");
    try {
      await onConnect?.(id);
    } catch {
      setPhase("idle");
      return;
    }
    setPhase("done");
    // Let the green check land before the row folds away.
    timer.current = setTimeout(
      () => {
        setOpen(null);
        setPhase("idle");
        set([...connected, id]);
      },
      reduce ? 0 : 520,
    );
  };

  const disconnect = (id: string) => {
    set(connected.filter((x) => x !== id));
    onDisconnect?.(id);
  };

  return (
    <div className={cn(CARD, "max-w-md", className)}>
      <LayoutGroup id="inline-connect">
        <div className="flex items-center justify-between gap-3 px-3 pt-2 pb-3">
          <p className="font-medium">{title}</p>
          <p className="text-[13px] text-foreground/50" aria-live="polite">
            <Count value={connected.length} reduce={reduce} /> connected
          </p>
        </div>

        {/* The strip of connected apps. */}
        <AutoHeight duration={reduce ? 0 : 0.4}>
          {connectedApps.length > 0 && (
            <ul
              className="flex flex-wrap gap-1.5 px-1.5 pb-2.5"
              aria-label="Connected"
            >
              {connectedApps.map((a) => (
                <li key={a.id} className="flex">
                  <motion.button
                    layoutId={`ic-${a.id}`}
                    layoutCrossfade={false}
                    transition={{ layout: move }}
                    type="button"
                    onClick={() => disconnect(a.id)}
                    aria-label={`Disconnect ${a.name}`}
                    title={`Disconnect ${a.name}`}
                    className={cn(
                      TILE,
                      "group relative z-10 cursor-pointer bg-(--ob-panel)",
                      FOCUS,
                      "focus-visible:ring-offset-(--ob-tint)",
                    )}
                    style={
                      a.color
                        ? {
                            backgroundColor: `color-mix(in oklab, ${a.color} 14%, var(--ob-panel))`,
                            color: a.color,
                          }
                        : undefined
                    }
                  >
                    {a.icon}
                    <span className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full bg-foreground text-background opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 [&_svg]:size-2.5">
                      <IconX stroke={3} />
                    </span>
                  </motion.button>
                </li>
              ))}
            </ul>
          )}
        </AutoHeight>

        <div className={cn(PANEL, "p-1.5")}>
          <ul className="relative flex flex-col gap-px">
            <AnimatePresence initial={false}>
              {pending.map((a) => {
                const isOpen = open === a.id;
                return (
                  <motion.li
                    key={a.id}
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={row}
                    className="overflow-clip"
                  >
                    <div
                      className={cn(
                        "rounded-2xl transition-colors duration-200",
                        isOpen ? "bg-(--ob-well)" : "hover:bg-(--ob-well)/60",
                      )}
                    >
                      <div className="flex items-center gap-3 p-2.5">
                        <motion.span
                          layoutId={`ic-${a.id}`}
                          layoutCrossfade={false}
                          transition={{ layout: move }}
                          className={cn(TILE, "relative z-10")}
                          style={{
                            backgroundColor: a.color
                              ? `color-mix(in oklab, ${a.color} 14%, var(--ob-panel))`
                              : "var(--ob-well)",
                            color: a.color,
                          }}
                        >
                          {a.icon}
                        </motion.span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{a.name}</p>
                          {a.description && (
                            <p className="truncate text-[13px] text-foreground/50">
                              {a.description}
                            </p>
                          )}
                        </div>
                        <AnimatePresence initial={false} mode="popLayout">
                          {!isOpen && (
                            <motion.span
                              key="connect"
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              transition={{ duration: reduce ? 0 : 0.15 }}
                            >
                              <Button
                                variant="quiet"
                                aria-expanded={false}
                                onClick={() => {
                                  if (phase === "idle") setOpen(a.id);
                                }}
                                className="h-8 bg-(--ob-well) px-3.5 text-foreground hover:bg-(--ob-well-hover)"
                              >
                                Connect
                              </Button>
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </div>

                      {/* The consent panel, opened in place. */}
                      <AnimatePresence initial={false}>
                        {isOpen && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={row}
                            className="overflow-clip"
                          >
                            <div className="px-2.5 pb-2.5">
                              {a.scopes && a.scopes.length > 0 && (
                                <>
                                  <p className="px-1 pt-1 text-[13px] text-foreground/50">
                                    {a.name} will be able to
                                  </p>
                                  <ul className="mt-2 flex flex-col gap-1.5 px-1">
                                    {a.scopes.map((s, i) => (
                                      <motion.li
                                        key={s}
                                        className="flex items-start gap-2 text-[13px]"
                                        initial={{
                                          opacity: 0,
                                          y: reduce ? 0 : 4,
                                        }}
                                        animate={{ opacity: 1, y: 0 }}
                                        transition={{
                                          duration: reduce ? 0 : 0.3,
                                          ease: EASE,
                                          delay: reduce ? 0 : 0.08 + i * 0.04,
                                        }}
                                      >
                                        <IconCheck
                                          size={14}
                                          stroke={2.2}
                                          className="mt-[3px] shrink-0 text-foreground/40"
                                        />
                                        {s}
                                      </motion.li>
                                    ))}
                                  </ul>
                                </>
                              )}
                              <div className="mt-3 flex items-center justify-end gap-1">
                                <Button
                                  variant="quiet"
                                  className="h-8"
                                  disabled={phase !== "idle"}
                                  onClick={() => setOpen(null)}
                                >
                                  Cancel
                                </Button>
                                <Button
                                  className={cn(
                                    "h-8 min-w-[6.5rem]",
                                    phase === "busy" &&
                                      "disabled:bg-foreground disabled:text-background",
                                    phase === "done" &&
                                      "disabled:bg-[#16a35a] disabled:text-white",
                                  )}
                                  disabled={phase !== "idle"}
                                  onClick={() => authorize(a.id)}
                                  aria-live="polite"
                                >
                                  {phase === "busy" ? (
                                    <Spinner />
                                  ) : phase === "done" ? (
                                    <motion.span
                                      className="flex items-center gap-1.5"
                                      initial={{
                                        opacity: 0,
                                        y: reduce ? 0 : 3,
                                      }}
                                      animate={{ opacity: 1, y: 0 }}
                                      transition={{
                                        duration: reduce ? 0 : 0.2,
                                      }}
                                    >
                                      <IconCheck size={14} stroke={2.6} />
                                      Connected
                                    </motion.span>
                                  ) : (
                                    "Authorize"
                                  )}
                                </Button>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </motion.li>
                );
              })}
            </AnimatePresence>
            {pending.length === 0 && (
              <motion.li
                className="flex items-center gap-2 px-3 py-3 text-[13px] text-foreground/50"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{
                  duration: reduce ? 0 : 0.3,
                  delay: reduce ? 0 : 0.3,
                }}
              >
                <IconCheck size={14} stroke={2.4} style={{ color: GREEN }} />
                Everything is connected
              </motion.li>
            )}
          </ul>
        </div>
      </LayoutGroup>
    </div>
  );
}
