"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Fades/slides content in when it scrolls into view (once).
 * Content is always visible on SSR first paint (never trapped at opacity: 0 while JS is loading)
 * and only arms its off-screen entrance animation client-side when positioned below the fold.
 */
export function Reveal({
  as: Tag = "div",
  variant = "up",
  delay = 0,
  className,
  children,
  ...rest
}: {
  as?: React.ElementType;
  variant?: "up" | "left" | "right" | "zoom" | "draw";
  delay?: number;
  className?: string;
  children?: React.ReactNode;
} & Record<string, unknown>) {
  const ref = React.useRef<HTMLElement>(null);
  const [phase, setPhase] = React.useState<"idle" | "armed" | "in">("idle");

  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setPhase("in");
      return;
    }

    const rect = el.getBoundingClientRect();
    if (rect.top <= window.innerHeight * 0.96) {
      setPhase("in");
      return;
    }

    setPhase("armed");
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setPhase("in");
          io.disconnect();
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -4% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <Tag
      ref={ref}
      style={{ "--d": `${delay}ms` } as React.CSSProperties}
      className={cn(
        variant === "draw" ? "draw-line" : "reveal",
        variant === "left" && "reveal-left",
        variant === "right" && "reveal-right",
        variant === "zoom" && "reveal-zoom",
        phase === "armed" && "reveal-armed",
        phase === "in" && "in",
        className,
      )}
      {...rest}
    >
      {children}
    </Tag>
  );
}
