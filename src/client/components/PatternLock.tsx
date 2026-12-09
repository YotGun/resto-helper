import React, { useCallback, useRef, useState } from "react";

interface PatternLockProps {
  onComplete: (pattern: number[]) => void;
  disabled?: boolean;
  status?: "idle" | "error" | "success";
  size?: number;
}

// 3x3 grid coordinates in 300x300 SVG viewBox (dots 1..9)
const DOTS: Array<{ id: number; x: number; y: number }> = [
  { id: 1, x: 55, y: 55 },
  { id: 2, x: 150, y: 55 },
  { id: 3, x: 245, y: 55 },
  { id: 4, x: 55, y: 150 },
  { id: 5, x: 150, y: 150 },
  { id: 6, x: 245, y: 150 },
  { id: 7, x: 55, y: 245 },
  { id: 8, x: 150, y: 245 },
  { id: 9, x: 245, y: 245 },
];

// Intermediate dots that must be connected if skipped straight over (standard Android behavior)
const SKIP_MAP: Record<string, number> = {
  "1-3": 2,
  "3-1": 2,
  "4-6": 5,
  "6-4": 5,
  "7-9": 8,
  "9-7": 8,
  "1-7": 4,
  "7-1": 4,
  "2-8": 5,
  "8-2": 5,
  "3-9": 6,
  "9-3": 6,
  "1-9": 5,
  "9-1": 5,
  "3-7": 5,
  "7-3": 5,
};

const HIT_RADIUS = 34;

export function PatternLock({
  onComplete,
  disabled = false,
  status = "idle",
  size = 280,
}: PatternLockProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [path, setPath] = useState<number[]>([]);
  const [isDrawing, setIsDrawing] = useState(false);
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number } | null>(null);
  const pathRef = useRef<number[]>([]);

  const toSvgCoords = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * 300,
      y: ((clientY - rect.top) / rect.height) * 300,
    };
  }, []);

  const findHitDot = useCallback((x: number, y: number): number | null => {
    for (const dot of DOTS) {
      const dx = dot.x - x;
      const dy = dot.y - y;
      if (Math.hypot(dx, dy) <= HIT_RADIUS) {
        return dot.id;
      }
    }
    return null;
  }, []);

  const appendDot = useCallback((dotId: number) => {
    const cur = pathRef.current;
    if (cur.includes(dotId)) return;
    const next = [...cur];
    if (next.length > 0) {
      const prev = next[next.length - 1];
      const middle = SKIP_MAP[`${prev}-${dotId}`];
      if (middle && !next.includes(middle)) {
        next.push(middle);
      }
    }
    next.push(dotId);
    pathRef.current = next;
    setPath(next);
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate(10);
      } catch {
        // Ignore on unsupported devices
      }
    }
  }, []);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toSvgCoords(e.clientX, e.clientY);
    if (!pt) return;
    pathRef.current = [];
    setPath([]);
    setIsDrawing(true);
    setPointerPos(pt);
    const hit = findHitDot(pt.x, pt.y);
    if (hit !== null) {
      appendDot(hit);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDrawing || disabled) return;
    const pt = toSvgCoords(e.clientX, e.clientY);
    if (!pt) return;
    setPointerPos(pt);
    const hit = findHitDot(pt.x, pt.y);
    if (hit !== null) {
      appendDot(hit);
    }
  };

  const finishDraw = () => {
    if (!isDrawing) return;
    setIsDrawing(false);
    setPointerPos(null);
    const finalPath = [...pathRef.current];
    if (finalPath.length > 0) {
      onComplete(finalPath);
      setTimeout(() => {
        pathRef.current = [];
        setPath([]);
      }, 450);
    }
  };

  const strokeColor =
    status === "error"
      ? "#ef4444"
      : status === "success"
        ? "#10b981"
        : "#f59e0b";

  const activeDots = path.map((id) => DOTS[id - 1]);

  return (
    <div className="flex flex-col items-center select-none">
      <svg
        ref={svgRef}
        viewBox="0 0 300 300"
        width={size}
        height={size}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDraw}
        onPointerCancel={finishDraw}
        className={`pattern-surface rounded-2xl bg-zinc-100/80 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 shadow-inner transition-opacity ${
          disabled ? "opacity-50 pointer-events-none" : "cursor-crosshair"
        }`}
        aria-label="3 by 3 pattern lock"
      >
        {/* Connected line segments */}
        {activeDots.length > 1 && (
          <polyline
            points={activeDots.map((d) => `${d.x},${d.y}`).join(" ")}
            fill="none"
            stroke={strokeColor}
            strokeWidth="8"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.85"
          />
        )}

        {/* Active trailing line to finger/cursor */}
        {isDrawing && activeDots.length > 0 && pointerPos && (
          <line
            x1={activeDots[activeDots.length - 1].x}
            y1={activeDots[activeDots.length - 1].y}
            x2={pointerPos.x}
            y2={pointerPos.y}
            stroke={strokeColor}
            strokeWidth="6"
            strokeLinecap="round"
            opacity="0.45"
          />
        )}

        {/* 9 Dots */}
        {DOTS.map((dot) => {
          const isSelected = path.includes(dot.id);
          return (
            <g key={dot.id}>
              {/* Outer halo */}
              <circle
                cx={dot.x}
                cy={dot.y}
                r={isSelected ? 26 : 22}
                fill={isSelected ? strokeColor : "transparent"}
                fillOpacity={isSelected ? 0.16 : 0}
                stroke={isSelected ? strokeColor : "currentColor"}
                strokeOpacity={isSelected ? 0.85 : 0.22}
                strokeWidth={isSelected ? 2.5 : 1.5}
                className="text-zinc-500 dark:text-zinc-400 transition-all duration-100"
              />
              {/* Inner core dot */}
              <circle
                cx={dot.x}
                cy={dot.y}
                r={isSelected ? 10 : 7}
                fill={isSelected ? strokeColor : "currentColor"}
                className={
                  isSelected ? "" : "text-zinc-400 dark:text-zinc-500"
                }
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
