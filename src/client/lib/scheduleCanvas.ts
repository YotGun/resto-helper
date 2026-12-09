import type { RoleDefinition, SheetConfig, Shift } from "../types";
import { DAY_NAMES, formatWeekTitle, getWeekDates } from "./dates";

export const TEMPLATE_WIDTH = 2373;
export const BASE_TEMPLATE_HEIGHT = 1039;
export const DEFAULT_RENDER_SCALE = 2; // 4746 x 2078 crisp high-res JPG output

const REGULAR_FONT_FAMILY = '"Century Gothic", "Questrial", "Jost", "Futura", sans-serif';
const BOLD_FONT_FAMILY = '"Century Gothic", "Jost", "Questrial", "Futura", sans-serif';

export function formatShiftCellText(shift: Shift): string {
  const name = (shift.employee_name || shift.custom_label || "").trim();
  const role = shift.role_code.trim();
  const time = shift.time_str.trim();
  if (role) {
    return `${name} (${role}) ${time}`.trim();
  }
  return `${name} ${time}`.trim();
}

function drawFittedCenteredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  maxWidth: number,
  baseSize: number,
  fontPrefix: string
) {
  let size = baseSize;
  ctx.font = `${fontPrefix} ${size}px ${REGULAR_FONT_FAMILY}`;
  while (ctx.measureText(text).width > maxWidth && size > 13) {
    size -= 1;
    ctx.font = `${fontPrefix} ${size}px ${REGULAR_FONT_FAMILY}`;
  }
  ctx.fillText(text, cx, cy);
}

export interface RenderScheduleOptions {
  weekStart: string;
  shifts: Shift[];
  roles: RoleDefinition[];
  sheetConfig: SheetConfig;
  scale?: number;
}

/**
 * Deterministic HTML5 Canvas 2D renderer reproducing template.jpg pixel-for-pixel.
 * Logical layout: 2373 x 1039, rendered at 2x (4746 x 2078) by default for sharp JPG exports.
 */
export function renderScheduleToCanvas(
  canvas: HTMLCanvasElement,
  { weekStart, shifts, roles, sheetConfig, scale = DEFAULT_RENDER_SCALE }: RenderScheduleOptions
): { width: number; height: number } {
  // Organize shifts into 7 days x morning/evening
  const morningGrid: Shift[][] = Array.from({ length: 7 }, () => []);
  const eveningGrid: Shift[][] = Array.from({ length: 7 }, () => []);

  for (const s of shifts) {
    if (s.day_index < 0 || s.day_index > 6) continue;
    if (s.section === "morning") morningGrid[s.day_index].push(s);
    else eveningGrid[s.day_index].push(s);
  }

  for (let d = 0; d < 7; d++) {
    morningGrid[d].sort((a, b) => a.slot_order - b.slot_order || a.id - b.id);
    eveningGrid[d].sort((a, b) => a.slot_order - b.slot_order || a.id - b.id);
  }

  const morningRows = Math.max(5, ...morningGrid.map((col) => col.length));
  const eveningRows = Math.max(5, ...eveningGrid.map((col) => col.length));
  const extraRows = morningRows - 5 + (eveningRows - 5);

  const rowH = 51;
  const tableLeft = 122;
  const tableRight = 2251;
  const tableWidth = tableRight - tableLeft; // 2129
  const colW = tableWidth / 7; // 304.1428

  const dateRowTop = 107;
  const dayRowTop = 158;
  const morningTop = 209;
  const dividerTop = morningTop + morningRows * rowH;
  const dividerH = 33;
  const eveningTop = dividerTop + dividerH;
  const yellowTop = eveningTop + eveningRows * rowH;
  const yellowH = 35;
  const tableBottom = yellowTop + yellowH;

  const extraLegendLines = Math.max(0, roles.length - 5);
  const width = TEMPLATE_WIDTH;
  const height = BASE_TEMPLATE_HEIGHT + extraRows * rowH + extraLegendLines * 32;

  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);

  const ctx = canvas.getContext("2d");
  if (!ctx) return { width: canvas.width, height: canvas.height };

  ctx.save();
  ctx.scale(scale, scale);

  // 1. Pure white background
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  // 2. Top week title ("Dec 7 - 13")
  ctx.fillStyle = "#000000";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 38px ${BOLD_FONT_FAMILY}`;
  ctx.fillText(formatWeekTitle(weekStart), width / 2, 79);

  // 3. Band fills inside table
  // Grey weekday row (#cccccc)
  ctx.fillStyle = "#cccccc";
  ctx.fillRect(tableLeft, dayRowTop, tableWidth, rowH);

  // Subtle light-grey divider row (#f3f3f3)
  ctx.fillStyle = "#f3f3f3";
  ctx.fillRect(tableLeft, dividerTop, tableWidth, dividerH);

  // Bright yellow duties banner (#ffff00)
  ctx.fillStyle = "#ffff00";
  ctx.fillRect(tableLeft, yellowTop, tableWidth, yellowH);

  // 4. Gridlines (crisp 1.4px dark charcoal lines matching Google Sheets)
  ctx.strokeStyle = "#222222";
  ctx.lineWidth = 1.4;

  const drawHLine = (y: number) => {
    ctx.beginPath();
    ctx.moveTo(tableLeft, Math.round(y) + 0.5);
    ctx.lineTo(tableRight, Math.round(y) + 0.5);
    ctx.stroke();
  };

  const drawVLine = (x: number, y1: number, y2: number) => {
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, y1);
    ctx.lineTo(Math.round(x) + 0.5, y2);
    ctx.stroke();
  };

  // Outer rectangle border
  ctx.strokeRect(
    tableLeft + 0.5,
    dateRowTop + 0.5,
    tableWidth,
    tableBottom - dateRowTop
  );

  // Horizontal line below weekday row (morning start)
  drawHLine(morningTop);

  // Morning row horizontal dividers
  for (let r = 1; r <= morningRows; r++) {
    drawHLine(morningTop + r * rowH);
  }

  // Evening start & row dividers
  drawHLine(eveningTop);
  for (let r = 1; r <= eveningRows; r++) {
    drawHLine(eveningTop + r * rowH);
  }

  // Inner vertical column dividers (only inside Morning block and Evening block, NOT in date/weekday/divider/yellow rows)
  for (let c = 1; c < 7; c++) {
    const x = tableLeft + c * colW;
    drawVLine(x, morningTop, dividerTop);
    drawVLine(x, eveningTop, yellowTop);
  }

  // 5. Header row text: dates & weekday names
  const weekDates = getWeekDates(weekStart);
  ctx.fillStyle = "#000000";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (let c = 0; c < 7; c++) {
    const cx = tableLeft + c * colW + colW / 2;
    // Date number (bold)
    ctx.font = `700 25px ${BOLD_FONT_FAMILY}`;
    ctx.fillText(String(weekDates[c].dayNum), cx, dateRowTop + rowH / 2 + 1);

    // Day name (bold)
    ctx.font = `700 25px ${BOLD_FONT_FAMILY}`;
    ctx.fillText(DAY_NAMES[c], cx, dayRowTop + rowH / 2 + 1);
  }

  // 6. Shift cell text (Morning & Evening)
  ctx.fillStyle = "#000000";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const maxCellTextWidth = colW - 22;

  for (let c = 0; c < 7; c++) {
    const cx = tableLeft + c * colW + colW / 2;

    for (let r = 0; r < morningGrid[c].length; r++) {
      const cy = morningTop + r * rowH + rowH / 2 + 1;
      const text = formatShiftCellText(morningGrid[c][r]);
      drawFittedCenteredText(ctx, text, cx, cy, maxCellTextWidth, 22, "400");
    }

    for (let r = 0; r < eveningGrid[c].length; r++) {
      const cy = eveningTop + r * rowH + rowH / 2 + 1;
      const text = formatShiftCellText(eveningGrid[c][r]);
      drawFittedCenteredText(ctx, text, cx, cy, maxCellTextWidth, 22, "400");
    }
  }

  // 7. Yellow banner text
  if (sheetConfig.bannerText) {
    ctx.fillStyle = "#000000";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 22px ${BOLD_FONT_FAMILY}`;
    ctx.fillText(sheetConfig.bannerText, width / 2, yellowTop + yellowH / 2 + 1);
  }

  // 8. Footer: Bottom-left role legend (exact position matching template.jpg)
  ctx.fillStyle = "#000000";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `700 23px ${BOLD_FONT_FAMILY}`;
  const legendStartX = tableLeft + 6;
  const legendStartY = tableBottom + 16;
  const legendLineHeight = 32;

  roles.forEach((role, idx) => {
    ctx.fillText(
      `${role.code} - ${role.label}`,
      legendStartX,
      legendStartY + idx * legendLineHeight
    );
  });

  // 9. Footer: Bottom-center red store notice
  ctx.fillStyle = "#ba1126";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = `700 26px ${BOLD_FONT_FAMILY}`;
  const noticeStartY = tableBottom + 18;
  if (sheetConfig.noticeLine1) {
    ctx.fillText(sheetConfig.noticeLine1, width / 2, noticeStartY);
  }
  if (sheetConfig.noticeLine2) {
    ctx.fillText(sheetConfig.noticeLine2, width / 2, noticeStartY + 42);
  }

  ctx.restore();
  return { width: canvas.width, height: canvas.height };
}

export async function ensureScheduleFontsLoaded(): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) return;
  try {
    await Promise.allSettled([
      document.fonts.load(`400 22px "Jost"`),
      document.fonts.load(`700 26px "Jost"`),
      document.fonts.load(`italic 700 25px "Jost"`),
      document.fonts.load(`400 22px "Questrial"`),
    ]);
    await document.fonts.ready;
  } catch {
    // Fallback font still renders crisply
  }
}
