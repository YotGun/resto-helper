import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, Share2, X } from "lucide-react";
import type { StockCountItem, StockSession } from "../types";
import { renderStockToCanvas } from "../lib/stockCanvas";

interface StockExportModalProps {
  session: StockSession;
  items: StockCountItem[];
  initialLowOnly?: boolean;
  onClose: () => void;
}

export function StockExportModal({
  session,
  items,
  initialLowOnly = false,
  onClose,
}: StockExportModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [lowOnly, setLowOnly] = useState(initialLowOnly);
  const [copied, setCopied] = useState(false);
  const [canShare, setCanShare] = useState(false);

  const lowCount = items.filter(
    (i) => i.low_stock_threshold > 0 && i.quantity < i.low_stock_threshold
  ).length;

  useEffect(() => {
    setCanShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
  }, []);

  useEffect(() => {
    if (!canvasRef.current) return;
    renderStockToCanvas(canvasRef.current, { session, items, lowOnly, scale: 2 });
  }, [session, items, lowOnly]);

  const getPngBlob = async (): Promise<Blob | null> => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    renderStockToCanvas(canvas, { session, items, lowOnly, scale: 2 });
    return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
  };

  const fileName = lowOnly
    ? `Tansen-Restock-${session.count_date}.png`
    : `Tansen-Stock-${session.count_date}.png`;

  const handleDownload = async () => {
    const blob = await getPngBlob();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleShare = async () => {
    const blob = await getPngBlob();
    if (!blob) return;
    const file = new File([blob], fileName, { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          title: `Tansen Stock (${session.count_date})`,
          files: [file],
        });
        return;
      } catch {
        // Cancelled or unsupported; fallback to download
      }
    }
    handleDownload();
  };

  const handleCopy = async () => {
    try {
      const blob = await getPngBlob();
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
      {/* Top Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 mb-3 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <span className="font-bold text-sm sm:text-base">Export Stock PNG</span>
          <div className="inline-flex rounded-lg bg-zinc-800 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setLowOnly(false)}
              className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                !lowOnly ? "bg-amber-500 text-zinc-950" : "text-zinc-300"
              }`}
            >
              All ({items.length})
            </button>
            <button
              type="button"
              onClick={() => setLowOnly(true)}
              className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                lowOnly ? "bg-red-500 text-white" : "text-zinc-300"
              }`}
            >
              Low Only ({lowCount})
            </button>
          </div>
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
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-zinc-100"
            >
              <Share2 className="w-4 h-4" />
              Share
            </button>
          )}

          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950"
          >
            <Download className="w-4 h-4" />
            Save PNG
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

      {/* Scrollable Preview Canvas */}
      <div
        className="flex-1 overflow-auto flex items-start justify-center py-2"
        onClick={(e) => e.stopPropagation()}
      >
        <canvas
          ref={canvasRef}
          className="max-w-full w-auto h-auto rounded-xl shadow-2xl bg-white"
          aria-label="Stock list PNG preview"
        />
      </div>
    </div>
  );
}
