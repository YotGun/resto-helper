import type { StockCountItem, StockSession } from "../types";
import { formatSessionTime, parseIsoDate } from "./dates";

const UI_FONT = '"Inter Variable", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

interface CategoryGroup {
  name: string;
  color: string;
  items: StockCountItem[];
}

function formatHeaderDate(iso: string): string {
  const dt = parseIsoDate(iso);
  return dt.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function groupByCategory(items: StockCountItem[]): CategoryGroup[] {
  const map = new Map<string, CategoryGroup>();
  for (const item of items) {
    const key = `${item.category_sort_order}:${item.category_name}`;
    let group = map.get(key);
    if (!group) {
      group = {
        name: item.category_name,
        color: item.category_color || "#3f3f46",
        items: [],
      };
      map.set(key, group);
    }
    group.items.push(item);
  }
  return Array.from(map.values());
}

/**
 * Splits category groups across 2 columns cleanly (balanced by total row height),
 * keeping categories intact and preserving natural top-to-bottom order.
 */
function splitIntoTwoColumns(groups: CategoryGroup[]): [CategoryGroup[], CategoryGroup[]] {
  if (groups.length <= 1) return [groups, []];

  const groupWeight = (g: CategoryGroup) => 1.8 + g.items.length;
  const total = groups.reduce((acc, g) => acc + groupWeight(g), 0);

  let bestSplit = 1;
  let bestDiff = Infinity;
  let running = 0;

  for (let i = 0; i < groups.length - 1; i++) {
    running += groupWeight(groups[i]);
    const diff = Math.abs(running - (total - running));
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = i + 1;
    }
  }

  return [groups.slice(0, bestSplit), groups.slice(bestSplit)];
}

export interface RenderStockOptions {
  session: StockSession;
  items: StockCountItem[];
  lowOnly?: boolean;
  scale?: number;
}

/**
 * Renders a crisp, ultra-readable PNG inventory sheet (2-column balanced layout,
 * color-coded category headers, bold counts, SKU numbers underneath, low-stock highlights).
 */
export function renderStockToCanvas(
  canvas: HTMLCanvasElement,
  { session, items, lowOnly = false, scale = 1.5 }: RenderStockOptions
): { width: number; height: number } {
  const visibleItems = lowOnly
    ? items.filter((i) => i.low_stock_threshold > 0 && i.quantity < i.low_stock_threshold)
    : items;

  const lowCount = items.filter(
    (i) => i.low_stock_threshold > 0 && i.quantity < i.low_stock_threshold
  ).length;

  const allGroups = groupByCategory(items);
  const [allLeft, allRight] = splitIntoTwoColumns(allGroups);

  const groups = groupByCategory(visibleItems);
  const [leftGroups, rightGroups] = splitIntoTwoColumns(groups);

  // Always use identical standard 2-column dimensions & font sizes for both exports
  const padX = 56;
  const padTop = 48;
  const padBottom = 48;
  const headerH = 92;
  const colGap = 48;
  const colW = 540;
  const logicalWidth = padX * 2 + colW * 2 + colGap;

  const catHeaderH = 38;
  const rowH = 54;
  const groupGap = 24;

  const calcColHeight = (colGroups: CategoryGroup[]) =>
    colGroups.reduce(
      (sum, g, idx) =>
        sum + catHeaderH + g.items.length * rowH + (idx < colGroups.length - 1 ? groupGap : 0),
      0
    );

  const fullSheetBodyH = Math.max(800, calcColHeight(allLeft), calcColHeight(allRight));
  const visibleBodyH = Math.max(calcColHeight(leftGroups), calcColHeight(rightGroups));
  const bodyH = Math.max(fullSheetBodyH, visibleBodyH);
  const logicalHeight = padTop + headerH + bodyH + padBottom;

  canvas.width = Math.round(logicalWidth * scale);
  canvas.height = Math.round(logicalHeight * scale);

  const ctx = canvas.getContext("2d");
  if (!ctx) return { width: canvas.width, height: canvas.height };

  ctx.save();
  ctx.scale(scale, scale);

  // Clean white paper background
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, logicalWidth, logicalHeight);

  // Top Header
  ctx.fillStyle = "#09090b";
  ctx.font = `800 30px ${UI_FONT}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const title = lowOnly ? "Tansen Order Sheet" : "Tansen Alcohol Inventory";
  ctx.fillText(title, padX, padTop);

  // Subtitle: Date + optional time + optional note
  ctx.fillStyle = "#52525b";
  ctx.font = `600 16px ${UI_FONT}`;
  const timeStr = formatSessionTime(session.count_time, session.created_at);
  const subtitleParts = [formatHeaderDate(session.count_date)];
  if (timeStr) subtitleParts.push(timeStr);
  if (session.note) subtitleParts.push(session.note);
  ctx.fillText(subtitleParts.join("  •  "), padX, padTop + 40);

  // Right-aligned summary pill
  const showLowPill = !lowOnly && lowCount > 0;
  const summaryText = showLowPill
    ? `${visibleItems.length} drinks  •  ${lowCount} low stock`
    : `${visibleItems.length} drink${visibleItems.length === 1 ? "" : "s"}`;
  ctx.font = `700 14px ${UI_FONT}`;
  const pillTextW = ctx.measureText(summaryText).width;
  const pillW = pillTextW + 28;
  const pillH = 32;
  const pillX = logicalWidth - padX - pillW;
  const pillY = padTop + 6;
  roundRect(ctx, pillX, pillY, pillW, pillH, 16);
  ctx.fillStyle = showLowPill ? "#fef2f2" : "#f4f4f5";
  ctx.fill();
  ctx.strokeStyle = showLowPill ? "#fecaca" : "#e4e4e7";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = showLowPill ? "#b91c1c" : "#3f3f46";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(summaryText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);

  // Header divider line
  ctx.strokeStyle = "#e4e4e7";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, padTop + headerH - 16);
  ctx.lineTo(logicalWidth - padX, padTop + headerH - 16);
  ctx.stroke();

  // Empty state if lowOnly has 0 items
  if (visibleItems.length === 0) {
    ctx.fillStyle = "#71717a";
    ctx.font = `600 18px ${UI_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      lowOnly ? "All drinks are above low-stock levels." : "No drinks listed.",
      logicalWidth / 2,
      padTop + headerH + 70
    );
    ctx.restore();
    return { width: canvas.width, height: canvas.height };
  }

  const drawColumn = (colGroups: CategoryGroup[], startX: number) => {
    let y = padTop + headerH;

    for (const group of colGroups) {
      // Category header bar (tinted band + bold accent stripe)
      roundRect(ctx, startX, y, colW, catHeaderH, 8);
      ctx.fillStyle = `${group.color}18`;
      ctx.fill();

      // Left color accent pill
      roundRect(ctx, startX, y, 6, catHeaderH, 3);
      ctx.fillStyle = group.color;
      ctx.fill();

      // Category title
      ctx.fillStyle = group.color;
      ctx.font = `800 16px ${UI_FONT}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(group.name.toUpperCase(), startX + 18, y + catHeaderH / 2 + 0.5);

      // Column label on right ("QTY")
      ctx.fillStyle = "#71717a";
      ctx.font = `700 11px ${UI_FONT}`;
      ctx.textAlign = "right";
      ctx.fillText("COUNT", startX + colW - 14, y + catHeaderH / 2 + 0.5);

      y += catHeaderH;

      // Drink rows
      group.items.forEach((item, idx) => {
        const isLow =
          item.low_stock_threshold > 0 && item.quantity < item.low_stock_threshold;
        // On Order Sheet, every drink is low by default so render cleanly like standard rows
        const highlightLow = !lowOnly && isLow;

        // Subtle alternating zebra or low-stock tint
        if (highlightLow) {
          ctx.fillStyle = "#fff5f5";
          ctx.fillRect(startX, y, colW, rowH);
        } else if (idx % 2 === 1) {
          ctx.fillStyle = "#fafafa";
          ctx.fillRect(startX, y, colW, rowH);
        }

        // Bottom hairline divider
        ctx.strokeStyle = "#ececef";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(startX + 4, y + rowH - 0.5);
        ctx.lineTo(startX + colW - 4, y + rowH - 0.5);
        ctx.stroke();

        // Count pill on the right
        const qtyStr = String(Math.round(item.quantity * 100) / 100);
        const badgeW = Math.max(58, qtyStr.length * 13 + 26);
        const badgeH = 32;
        const badgeX = startX + colW - badgeW - 8;
        const badgeY = y + (rowH - badgeH) / 2;

        roundRect(ctx, badgeX, badgeY, badgeW, badgeH, 8);
        ctx.fillStyle = highlightLow ? "#fee2e2" : "#f4f4f5";
        ctx.fill();
        ctx.strokeStyle = highlightLow ? "#ef4444" : "#d4d4d8";
        ctx.lineWidth = highlightLow ? 1.5 : 1;
        ctx.stroke();

        ctx.fillStyle = highlightLow ? "#b91c1c" : "#18181b";
        ctx.font = `800 18px ${UI_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(qtyStr, badgeX + badgeW / 2, badgeY + badgeH / 2 + 0.5);

        // Drink Name (auto-fit width)
        const maxTextW = badgeX - (startX + 14) - 12;
        const hasSubLine = Boolean(item.sku) || highlightLow;
        const nameY = hasSubLine ? y + 19 : y + rowH / 2;

        let nameSize = 15.5;
        ctx.font = `700 ${nameSize}px ${UI_FONT}`;
        while (ctx.measureText(item.name).width > maxTextW && nameSize > 12) {
          nameSize -= 0.5;
          ctx.font = `700 ${nameSize}px ${UI_FONT}`;
        }
        ctx.fillStyle = "#18181b";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(item.name, startX + 14, nameY);

        // Subline: SKU (+ Low stock min note on full export only)
        if (hasSubLine) {
          let subX = startX + 14;
          const subY = y + 38;
          if (item.sku) {
            ctx.fillStyle = "#52525b";
            ctx.font = `600 12px ${MONO_FONT}`;
            const skuText = `SKU ${item.sku}`;
            ctx.fillText(skuText, subX, subY);
            subX += ctx.measureText(skuText).width + 12;
          }
          if (highlightLow) {
            ctx.fillStyle = "#dc2626";
            ctx.font = `700 11.5px ${UI_FONT}`;
            ctx.fillText(`LOW (min ${item.low_stock_threshold})`, subX, subY);
          }
        }

        y += rowH;
      });

      y += groupGap;
    }
  };

  drawColumn(leftGroups, padX);
  if (rightGroups.length > 0) {
    drawColumn(rightGroups, padX + colW + colGap);
  }

  ctx.restore();
  return { width: canvas.width, height: canvas.height };
}
