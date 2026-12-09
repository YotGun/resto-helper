import { Hono } from "hono";
import {
  DEFAULT_ROLES,
  DEFAULT_SHEET_CONFIG,
  DEFAULT_TIME_PRESETS,
  getSetting,
  RoleDefinition,
  setSetting,
  SheetConfig,
  TimePresets,
} from "../seed";

const settingsRoutes = new Hono<{ Bindings: Env }>();

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

settingsRoutes.get("/", async (c) => {
  const [sheetRaw, rolesRaw, presetsRaw] = await Promise.all([
    getSetting(c.env.DB, "sheet_config"),
    getSetting(c.env.DB, "roles"),
    getSetting(c.env.DB, "time_presets"),
  ]);

  return c.json({
    sheetConfig: safeJsonParse<SheetConfig>(sheetRaw, DEFAULT_SHEET_CONFIG),
    roles: safeJsonParse<RoleDefinition[]>(rolesRaw, DEFAULT_ROLES),
    timePresets: safeJsonParse<TimePresets>(presetsRaw, DEFAULT_TIME_PRESETS),
  });
});

settingsRoutes.put("/", async (c) => {
  let body: {
    sheetConfig?: SheetConfig;
    roles?: RoleDefinition[];
    timePresets?: TimePresets;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  if (body.sheetConfig) {
    const cleanSheet: SheetConfig = {
      bannerText: String(body.sheetConfig.bannerText ?? "").trim().slice(0, 140),
      noticeLine1: String(body.sheetConfig.noticeLine1 ?? "").trim().slice(0, 140),
      noticeLine2: String(body.sheetConfig.noticeLine2 ?? "").trim().slice(0, 140),
    };
    await setSetting(c.env.DB, "sheet_config", JSON.stringify(cleanSheet));
  }

  if (Array.isArray(body.roles)) {
    const cleanRoles = body.roles
      .map((r) => ({
        code: String(r.code ?? "").trim().slice(0, 12),
        label: String(r.label ?? "").trim().slice(0, 40),
      }))
      .filter((r) => r.code && r.label);
    await setSetting(c.env.DB, "roles", JSON.stringify(cleanRoles));
  }

  if (body.timePresets) {
    const cleanPresets: TimePresets = {
      morning: Array.isArray(body.timePresets.morning)
        ? body.timePresets.morning.map((t) => String(t).trim()).filter(Boolean)
        : DEFAULT_TIME_PRESETS.morning,
      evening: Array.isArray(body.timePresets.evening)
        ? body.timePresets.evening.map((t) => String(t).trim()).filter(Boolean)
        : DEFAULT_TIME_PRESETS.evening,
    };
    await setSetting(c.env.DB, "time_presets", JSON.stringify(cleanPresets));
  }

  return c.json({ ok: true });
});

export { settingsRoutes };
