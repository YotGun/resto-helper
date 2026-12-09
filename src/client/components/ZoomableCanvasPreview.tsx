import React, { useEffect, useRef, useState } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";

interface ZoomableCanvasPreviewProps {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  ariaLabel: string;
  /** Re-measure fit size whenever this key changes (e.g. toggling All vs Low Only) */
  measureKey?: string | number;
}

export function ZoomableCanvasPreview({
  canvasRef,
  ariaLabel,
  measureKey,
}: ZoomableCanvasPreviewProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [baseSize, setBaseSize] = useState<{ w: number; h: number }>({ w: 800, h: 400 });
  const [dragging, setDragging] = useState(false);
  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null);
  const lastTapRef = useRef<number>(0);

  useEffect(() => {
    const vp = viewportRef.current;
    const canvas = canvasRef.current;
    if (!vp || !canvas) return;

    const computeFit = () => {
      const cw = canvas.width || 1000;
      const ch = canvas.height || 500;
      const maxW = Math.max(240, vp.clientWidth - 16);
      const maxH = Math.max(200, vp.clientHeight - 16);
      // Fit width on portrait/mobile, or fit within viewport on landscape
      const scale = Math.min(maxW / cw, maxH / ch);
      setBaseSize({
        w: Math.round(cw * scale),
        h: Math.round(ch * scale),
      });
    };

    // Wait a frame so parent canvas render finishes sizing canvas.width/height
    const raf = requestAnimationFrame(computeFit);
    const ro = new ResizeObserver(computeFit);
    ro.observe(vp);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [canvasRef, measureKey]);

  const clampZoom = (z: number) => Math.min(4, Math.max(1, Math.round(z * 100) / 100));

  // Google-Maps-style scrollwheel zoom (plain scroll zooms in/out around cursor)
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const baseSizeRef = useRef(baseSize);
  baseSizeRef.current = baseSize;

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const prevZoom = zoomRef.current;
      // Smooth multiplicative zoom per scroll notch
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nextZoom = clampZoom(prevZoom * factor);
      if (nextZoom === prevZoom) return;

      const rect = vp.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;

      // Anchor scroll around cursor position so zooming feels like Google Maps
      const contentX = (vp.scrollLeft + cursorX) / prevZoom;
      const contentY = (vp.scrollTop + cursorY) / prevZoom;

      setZoom(nextZoom);
      requestAnimationFrame(() => {
        vp.scrollLeft = Math.max(0, contentX * nextZoom - cursorX);
        vp.scrollTop = Math.max(0, contentY * nextZoom - cursorY);
      });
    };

    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, []);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = { startDist: Math.hypot(dx, dy), startZoom: zoom };
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        setZoom((z) => (z > 1.2 ? 1 : 2.2));
        lastTapRef.current = 0;
      } else {
        lastTapRef.current = now;
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchRef.current && pinchRef.current.startDist > 0) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      setZoom(clampZoom(pinchRef.current.startZoom * (dist / pinchRef.current.startDist)));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchRef.current = null;
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (zoom <= 1.01) return;
    const vp = viewportRef.current;
    if (!vp) return;
    setDragging(true);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: vp.scrollLeft,
      scrollTop: vp.scrollTop,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const vp = viewportRef.current;
    if (!vp) return;
    vp.scrollLeft = dragRef.current.scrollLeft - (e.clientX - dragRef.current.startX);
    vp.scrollTop = dragRef.current.scrollTop - (e.clientY - dragRef.current.startY);
  };

  const stopDrag = () => {
    dragRef.current = null;
    setDragging(false);
  };

  const displayW = Math.round(baseSize.w * zoom);
  const displayH = Math.round(baseSize.h * zoom);

  return (
    <div
      className="flex-1 min-h-0 flex flex-col gap-2"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Scrollable / Pinch-Zoomable / Drag-to-Pan Viewport (scrollbars hidden) */}
      <div
        ref={viewportRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={stopDrag}
        onMouseLeave={stopDrag}
        onDoubleClick={() => setZoom((z) => (z > 1.2 ? 1 : 2.2))}
        style={{ touchAction: "pan-x pan-y" }}
        className={`no-scrollbar flex-1 min-h-0 overflow-auto rounded-xl bg-zinc-950/50 border border-white/10 flex p-2 select-none ${
          zoom > 1.01 ? (dragging ? "cursor-grabbing" : "cursor-grab") : ""
        }`}
      >
        <div
          className="m-auto shrink-0"
          style={{
            width: `${displayW}px`,
            height: `${displayH}px`,
          }}
        >
          <canvas
            ref={canvasRef}
            aria-label={ariaLabel}
            className="w-full h-full block rounded-lg shadow-2xl bg-white"
          />
        </div>
      </div>

      {/* Bottom Zoom Controls Bar */}
      <div className="flex items-center justify-center gap-2">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-900/95 border border-zinc-700/80 text-white shadow-lg">
          <button
            type="button"
            onClick={() => setZoom((z) => clampZoom(z - 0.5))}
            disabled={zoom <= 1.01}
            className="p-2 rounded-lg hover:bg-zinc-800 disabled:opacity-35 transition-colors"
            aria-label="Zoom out"
            title="Zoom out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setZoom(1)}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold min-w-[60px] text-center hover:bg-zinc-800 transition-colors"
            title="Reset zoom to fit"
          >
            {Math.round(zoom * 100)}%
          </button>

          <button
            type="button"
            onClick={() => setZoom((z) => clampZoom(z + 0.5))}
            disabled={zoom >= 3.99}
            className="p-2 rounded-lg hover:bg-zinc-800 disabled:opacity-35 transition-colors"
            aria-label="Zoom in"
            title="Zoom in"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          {zoom > 1.01 && (
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-amber-400"
              title="Fit to screen"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Fit
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
