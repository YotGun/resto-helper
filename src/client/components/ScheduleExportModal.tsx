import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Download, Share2, X } from "lucide-react";
import type { RoleDefinition, SheetConfig, Shift } from "../types";
import { formatWeekTitle } from "../lib/dates";
import { ensureScheduleFontsLoaded, renderScheduleToCanvas } from "../lib/scheduleCanvas";
import { ZoomableCanvasPreview } from "./ZoomableCanvasPreview";

interface ScheduleExportModalProps {
  weekStart: string;
  shifts: Shift[];
  roles: RoleDefinition[];
  sheetConfig: SheetConfig;
  /** Shifts whose employee is booked off that day */
  conflictCount?: number;
  onClose: () => void;
}

export function ScheduleExportModal({
  weekStart,
  shifts,
  roles,
  sheetConfig,
  conflictCount = 0,
  onClose,
}: ScheduleExportModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [fontsReady, setFontsReady] = useState(false);
  const [copied, setCopied] = useState(false);
  const [canShare, setCanShare] = useState(false);
  // Phones send the image on (Messages, WhatsApp) far more often than they save it
  const sharePrimary = canShare && window.matchMedia("(pointer: coarse)").matches;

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
      scale: 1.25,
    });
  }, [weekStart, shifts, roles, sheetConfig, fontsReady]);

  const getBlob = async (type: "image/jpeg" | "image/png" = "image/jpeg"): Promise<Blob | null> => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    renderScheduleToCanvas(canvas, { weekStart, shifts, roles, sheetConfig, scale: 1.25 });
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
      } catch (err) {
        // Closing the share sheet isn't a failure: don't download instead
        if (err instanceof DOMException && err.name === "AbortError") return;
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
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex flex-col p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-2 mb-3 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <span className="font-bold text-sm sm:text-base">
            Export / {formatWeekTitle(weekStart)}
          </span>
          {conflictCount > 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-red-500/25 text-red-200">
              <AlertTriangle className="w-3.5 h-3.5" />
              {conflictCount} shift{conflictCount === 1 ? "" : "s"} with someone booked off
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-100"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                <span className="hidden sm:inline">Copy</span>
              </>
            )}
          </button>

          {canShare && (
            <button
              type="button"
              onClick={handleShare}
              className={sharePrimary ? "inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950" : "inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-zinc-100"}
            >
              <Share2 className="w-4 h-4" />
              Share
            </button>
          )}

          <button
            type="button"
            onClick={handleDownload}
            className={sharePrimary ? "inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-zinc-100" : "inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950"}
          >
            <Download className="w-4 h-4" />
            Download JPG
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
            aria-label="Close export modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <ZoomableCanvasPreview
        canvasRef={canvasRef}
        ariaLabel="Exact schedule JPG export preview"
        measureKey={`${weekStart}-${shifts.length}-${fontsReady}`}
      />
    </div>
  );
}
