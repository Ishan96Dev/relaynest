"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Headline that reveals word by word (blur and rise).
 * - With `immediate` (hero / page titles), plays purely via CSS on first paint so it is never hidden
 *   waiting for JS hydration.
 * - Without `immediate` (below-the-fold headings), stays visible in SSR HTML and only arms the hidden
 *   pre-reveal state client-side if the element is actually below the viewport, revealing on scroll.
 */
export function SplitText({
  text,
  rainbow,
  delay = 0,
  immediate = false,
  as: Tag = "span",
  className,
}: {
  text: string;
  rainbow?: boolean;
  delay?: number;
  immediate?: boolean;
  as?: React.ElementType;
  className?: string;
}) {
  const ref = React.useRef<HTMLElement>(null);
  const [phase, setPhase] = React.useState<"idle" | "armed" | "in">("idle");

  React.useEffect(() => {
    if (immediate) return;
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setPhase("in");
      return;
    }

    const rect = el.getBoundingClientRect();
    // Already in or above the viewport on mount -> reveal without hiding first.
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
  }, [immediate]);

  const words = text.split(" ");
  return (
    <Tag
      ref={ref}
      aria-label={text}
      style={{ "--base": `${delay}ms` } as React.CSSProperties}
      className={cn(
        "split",
        immediate && "split-immediate",
        !immediate && phase === "armed" && "split-armed",
        !immediate && phase === "in" && "in",
        className,
      )}
    >
      {words.map((w, i) => (
        <React.Fragment key={i}>
          <span aria-hidden className={cn("word", rainbow && "rw")} style={{ "--i": i } as React.CSSProperties}>{w}</span>
          {i < words.length - 1 && " "}
        </React.Fragment>
      ))}
    </Tag>
  );
}

/** Page title: words reveal immediately in turn and the last word gets the rainbow gradient. */
export function PageTitle({ text }: { text: string }) {
  const words = text.split(" ");
  const last = words.pop() ?? text;
  return (
    <>
      {words.length > 0 && <><SplitText text={words.join(" ")} immediate /> </>}
      <SplitText text={last} rainbow immediate delay={words.length ? 160 : 0} />
    </>
  );
}
