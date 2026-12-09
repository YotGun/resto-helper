import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, Maximize2, Share2, X } from "lucide-react";
import type { RoleDefinition, SheetConfig, Shift } from "../types";
import { formatWeekTitle } from "../lib/dates";
import { ensureScheduleFontsLoaded, renderScheduleToCanvas } from "../lib/scheduleCanvas";

interface SchedulePreviewProps {
  weekStart: string;
  shifts: Shift[];
  roles: RoleDefinition[];
  sheetConfig: SheetConfig;
  compact?: boolean;
}

export function SchedulePreview({
  weekStart,
  shifts,
  roles,
  sheetConfig,
  compact = false,
}: SchedulePreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [fontsReady, setFontsReady] = useState(false);
  const [copied, setCopied] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [canShare, setCanShare] = useState(false);

  useEffect(() => {
    setCanShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
    ensureScheduleFontsLoaded().then(() => setFontsReady(true));
  }, []);

  useEffect(() => {
    if (!canvasRef.current) return;
    renderScheduleToCanvas(canvasRef.current, {
      weekStart,
      shifts,
      roles,
      sheetConfig,
    });
  }, [weekStart, shifts, roles, sheetConfig, fontsReady]);

  useEffect(() => {
    if (!zoomed || !modalCanvasRef.current) return;
    renderScheduleToCanvas(modalCanvasRef.current, {
      weekStart,
      shifts,
      roles,
      sheetConfig,
    });
  }, [zoomed, weekStart, shifts, roles, sheetConfig, fontsReady]);

  const getBlob = async (type: "image/jpeg" | "image/png" = "image/jpeg"): Promise<Blob | null> => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    // Re-render fresh at 2x resolution right before export
    renderScheduleToCanvas(canvas, { weekStart, shifts, roles, sheetConfig, scale: 2 });
    return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), type, 0.94));
  };

  const fileSlug = formatWeekTitle(weekStart).replace(/\s+/g, "-");

  const handleDownload = async () => {
    const blob = await getBlob("image/jpeg");
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Schedule-${fileSlug}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleShare = async () => {
    const blob = await getBlob("image/jpeg");
    if (!blob) return;
    const file = new File([blob], `Schedule-${fileSlug}.jpg`, { type: "image/jpeg" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          title: `Schedule ${formatWeekTitle(weekStart)}`,
          files: [file],
        });
        return;
      } catch {
        // User cancelled share or unsupported; fall back to download
      }
    }
    handleDownload();
  };

  const handleCopy = async () => {
    try {
      const blob = await getBlob("image/png");
      if (!blob || !navigator.clipboard || typeof ClipboardItem === "undefined") {
        handleDownload();
        return;
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      handleDownload();
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Live Export Preview
          </span>
          <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400">
            {formatWeekTitle(weekStart)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoomed(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-300/80 dark:hover:bg-zinc-700 transition-colors"
            title="Expand preview"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Expand</span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-300/80 dark:hover:bg-zinc-700 transition-colors"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-500" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Copy</span>
              </>
            )}
          </button>

          {canShare && (
            <button
              type="button"
              onClick={handleShare}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-300/80 dark:hover:bg-zinc-700 transition-colors"
            >
              <Share2 className="w-3.5 h-3.5" />
              Share
            </button>
          )}

          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 transition-colors shadow-sm"
          >
            <Download className="w-3.5 h-3.5" />
            Export JPG
          </button>
        </div>
      </div>

      {/* Canvas wrapper — always crisp white card representing exact exported image */}
      <div
        onClick={() => setZoomed(true)}
        className={`relative rounded-xl overflow-hidden border border-zinc-300 dark:border-zinc-700 bg-white shadow-md cursor-zoom-in ${
          compact ? "max-h-[420px]" : ""
        }`}
      >
        <canvas
          ref={canvasRef}
          className="w-full h-auto block"
          aria-label="Live schedule image preview"
        />
      </div>

      {/* Fullscreen modal for zooming on mobile/desktop */}
      {zoomed && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex flex-col p-3 sm:p-6"
          onClick={() => setZoomed(false)}
        >
          <div
            className="flex items-center justify-between mb-3 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="font-semibold text-sm sm:text-base">
              Schedule Preview — {formatWeekTitle(weekStart)}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950"
              >
                <Download className="w-4 h-4" />
                Download JPG
              </button>
              <button
                type="button"
                onClick={() => setZoomed(false)}
                className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                aria-label="Close preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
          <div
            className="flex-1 overflow-auto flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            <canvas
              ref={modalCanvasRef}
              className="max-w-full max-h-full w-auto h-auto rounded-lg shadow-2xl bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
}
