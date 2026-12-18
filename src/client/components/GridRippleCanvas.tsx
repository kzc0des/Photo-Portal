import { useEffect, useRef } from "react";
import gsap from "gsap";

interface GridRippleCanvasProps {
  columns?: number;
  rows?: number;
  label?: string;
}

export function GridRippleCanvas({
  columns = 8,
  rows = 3,
  label = "TAP GRID // STANDBY"
}: GridRippleCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cellRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const ctxRef = useRef<gsap.Context | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    ctxRef.current = gsap.context(() => undefined, container);
    return () => {
      ctxRef.current?.revert();
    };
  }, []);

  const triggerRipple = (originIndex: number): void => {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const originRow = Math.floor(originIndex / columns);
    const originCol = originIndex % columns;
    const cells = cellRefs.current;

    ctxRef.current?.add(() => {
      cells.forEach((cell, idx) => {
        if (!cell) {
          return;
        }
        const row = Math.floor(idx / columns);
        const col = idx % columns;
        const distance = Math.abs(row - originRow) + Math.abs(col - originCol);
        const delay = distance * 0.035;
        gsap.killTweensOf(cell);
        gsap.fromTo(
          cell,
          {
            backgroundColor: distance === 0 ? "#FF3B00" : "#000000"
          },
          {
            backgroundColor: "#F5F5F2",
            duration: 0.42,
            delay,
            ease: "power2.out"
          }
        );
      });
    });
  };

  const total = columns * rows;

  return (
    <div ref={containerRef} className="border-t border-(--ink) bg-(--paper)">
      <div className="flex items-center justify-between border-b border-(--grid-hairline) px-4 py-2 text-xs font-mono uppercase tracking-wider text-(--muted)">
        <span>{label}</span>
        <span>{`${columns}x${rows}`}</span>
      </div>
      <div
        className="grid gap-px bg-(--grid-hairline)"
        style={{
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`
        }}
      >
        {Array.from({ length: total }, (_, idx) => (
          <button
            key={idx}
            ref={(el) => {
              cellRefs.current[idx] = el;
            }}
            type="button"
            aria-label={`Grid cell ${idx + 1}`}
            onPointerDown={() => triggerRipple(idx)}
            onClick={() => triggerRipple(idx)}
            className="h-10 bg-(--paper) transition-colors focus-visible:outline-2 focus-visible:outline-(--accent)"
          />
        ))}
      </div>
    </div>
  );
}
