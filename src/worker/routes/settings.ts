import { Hono } from "hono";
import {
  CoverageRules,
  DEFAULT_COVERAGE,
  DEFAULT_ROLES,
  DEFAULT_SHEET_CONFIG,
  DEFAULT_TIME_PRESETS,
  getSetting,
  RoleDefinition,
  RoleGroup,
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

/** Older saved roles have no group: fall back to the original built-in codes */
function legacyGroup(code: string): RoleGroup {
  const c = code.trim().toUpperCase();
  if (c === "S" || c === "TS") return "server";
  if (c === "B") return "busser";
  return "other";
}

function cleanGroup(raw: unknown, code: string): RoleGroup {
  return raw === "server" || raw === "busser" || raw === "other" ? raw : legacyGroup(code);
}

function cleanCount(raw: unknown): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 20) : 0;
}

function cleanPresets(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    // Format is checked when a preset is added in Settings; here just tidy and de-duplicate
    const t = String(item).trim().replace(/\s+/g, "").replace(/c$/, "C").slice(0, 30);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

settingsRoutes.get("/", async (c) => {
  const [sheetRaw, rolesRaw, presetsRaw, coverageRaw] = await Promise.all([
    getSetting(c.env.DB, "sheet_config"),
    getSetting(c.env.DB, "roles"),
    getSetting(c.env.DB, "time_presets"),
    getSetting(c.env.DB, "coverage"),
  ]);

  const roles = safeJsonParse<RoleDefinition[]>(rolesRaw, DEFAULT_ROLES).map((r) => ({
    ...r,
    group: cleanGroup(r.group, r.code),
  }));

  return c.json({
    sheetConfig: safeJsonParse<SheetConfig>(sheetRaw, DEFAULT_SHEET_CONFIG),
    roles,
    timePresets: safeJsonParse<TimePresets>(presetsRaw, DEFAULT_TIME_PRESETS),
    coverage: { ...DEFAULT_COVERAGE, ...safeJsonParse<Partial<CoverageRules>>(coverageRaw, {}) },
  });
});

settingsRoutes.put("/", async (c) => {
  let body: {
    sheetConfig?: SheetConfig;
    roles?: RoleDefinition[];
    timePresets?: TimePresets;
    coverage?: CoverageRules;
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
      .map((r) => {
        const code = String(r.code ?? "").trim().slice(0, 12);
        return {
          code,
          label: String(r.label ?? "").trim().slice(0, 40),
          group: cleanGroup(r.group, code),
        };
      })
      .filter((r) => r.code && r.label);
    await setSetting(c.env.DB, "roles", JSON.stringify(cleanRoles));
  }

  if (body.timePresets) {
    const cleanTimes: TimePresets = {
      morning: cleanPresets(body.timePresets.morning, DEFAULT_TIME_PRESETS.morning),
      evening: cleanPresets(body.timePresets.evening, DEFAULT_TIME_PRESETS.evening),
    };
    await setSetting(c.env.DB, "time_presets", JSON.stringify(cleanTimes));
  }

  if (body.coverage) {
    const cov = body.coverage;
    const cleanCoverage: CoverageRules = {
      morning: { server: cleanCount(cov.morning?.server), busser: cleanCount(cov.morning?.busser) },
      evening: { server: cleanCount(cov.evening?.server), busser: cleanCount(cov.evening?.busser) },
    };
    await setSetting(c.env.DB, "coverage", JSON.stringify(cleanCoverage));
  }

  return c.json({ ok: true });
});

export { settingsRoutes };
