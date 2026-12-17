import { Hono } from "hono";
import { getSessionRole } from "./auth";

const timeOffRoutes = new Hono<{ Bindings: Env }>();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_TIME_OFF_DATES = 90;

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** Shifts the employee already has on any of these dates (so the client can offer to remove them) */
async function findShiftConflicts(db: D1Database, employeeId: number, dates: string[]) {
  if (dates.length === 0) return [];
  const sorted = [...dates].sort();
  const rows = await db
    .prepare(
      `SELECT id, week_start, day_index, section, time_str,
              date(week_start, '+' || day_index || ' days') AS date
       FROM shifts
       WHERE employee_id = ? AND week_start BETWEEN ? AND ?
       ORDER BY week_start ASC, day_index ASC, section ASC`
    )
    .bind(employeeId, addDays(sorted[0], -6), sorted[sorted.length - 1])
    .all<{ id: number; week_start: string; day_index: number; section: string; time_str: string; date: string }>();
  const wanted = new Set(dates);
  return (rows.results ?? []).filter((r) => wanted.has(r.date));
}

timeOffRoutes.get("/", async (c) => {
  const start = c.req.query("start");
  const end = c.req.query("end");

  if (start && end && DATE_RE.test(start) && DATE_RE.test(end)) {
    const rows = await c.env.DB.prepare(
      `SELECT t.id, t.employee_id, e.name AS employee_name, t.date, t.note
       FROM time_off t
       JOIN employees e ON e.id = t.employee_id AND e.active = 1
       WHERE t.date >= ? AND t.date <= ?
       ORDER BY t.date ASC, e.name COLLATE NOCASE ASC`
    )
      .bind(start, end)
      .all();
    return c.json({ timeOff: rows.results ?? [] });
  }

  const rows = await c.env.DB.prepare(
    `SELECT t.id, t.employee_id, e.name AS employee_name, t.date, t.note
     FROM time_off t
     JOIN employees e ON e.id = t.employee_id AND e.active = 1
     ORDER BY t.date ASC, e.name COLLATE NOCASE ASC`
  ).all();
  return c.json({ timeOff: rows.results ?? [] });
});

timeOffRoutes.post("/", async (c) => {
  let body: { employee_id?: number; dates?: string[]; note?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const employeeId = Number(body.employee_id);
  if (!Number.isInteger(employeeId)) {
    return c.json({ error: "Valid employee_id is required." }, 400);
  }

  const dates = Array.isArray(body.dates)
    ? body.dates.filter((d): d is string => typeof d === "string" && DATE_RE.test(d))
    : [];
  if (dates.length === 0 || dates.length > MAX_TIME_OFF_DATES) {
    return c.json(
      { error: `Provide between 1 and ${MAX_TIME_OFF_DATES} valid YYYY-MM-DD dates.` },
      400
    );
  }

  const note = (body.note ?? "").trim().slice(0, 120);
  const stmts = dates.map((d) =>
    c.env.DB.prepare(
      `INSERT INTO time_off (employee_id, date, note)
       VALUES (?, ?, ?)
       ON CONFLICT(employee_id, date) DO UPDATE SET note = excluded.note`
    ).bind(employeeId, d, note)
  );
  await c.env.DB.batch(stmts);

  const placeholders = dates.map(() => "?").join(",");
  const [inserted, conflicts] = await Promise.all([
    // At most 91 bound values, under D1's limit of 100 per query
    c.env.DB.prepare(
      `SELECT id, employee_id, date, note FROM time_off WHERE employee_id = ? AND date IN (${placeholders})`
    )
      .bind(employeeId, ...dates)
      .all(),
    // Staff sessions can't see the schedule, so don't tell them about scheduled shifts
    (await getSessionRole(c)) === "full" ? findShiftConflicts(c.env.DB, employeeId, dates) : Promise.resolve([]),
  ]);

  return c.json({ ok: true, count: dates.length, entries: inserted.results ?? [], conflicts }, 201);
});

timeOffRoutes.post("/remove", async (c) => {
  let body: { employee_id?: number; dates?: string[] };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const employeeId = Number(body.employee_id);
  const dates = Array.isArray(body.dates)
    ? body.dates.filter((d): d is string => typeof d === "string" && DATE_RE.test(d))
    : [];

  if (!Number.isInteger(employeeId) || dates.length === 0) {
    return c.json({ error: "employee_id and dates are required." }, 400);
  }

  const stmts = dates.map((d) =>
    c.env.DB.prepare("DELETE FROM time_off WHERE employee_id = ? AND date = ?").bind(employeeId, d)
  );
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Weekly recurring unavailability
// ---------------------------------------------------------------------------

timeOffRoutes.get("/availability", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT a.id, a.employee_id, e.name AS employee_name, a.day_index, a.section, a.note
     FROM availability_rules a
     JOIN employees e ON e.id = a.employee_id AND e.active = 1
     ORDER BY e.name COLLATE NOCASE ASC, a.day_index ASC`
  ).all();
  return c.json({ rules: rows.results ?? [] });
});

/** Replaces every rule for one employee */
timeOffRoutes.put("/availability/:employeeId", async (c) => {
  const employeeId = Number(c.req.param("employeeId"));
  if (!Number.isInteger(employeeId)) return c.json({ error: "Invalid ID" }, 400);

  let body: { rules?: Array<{ day_index: number; section: string; note?: string }> };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }
  if (!Array.isArray(body.rules)) return c.json({ error: "rules array is required." }, 400);

  const seen = new Set<string>();
  const clean: Array<{ day_index: number; section: string; note: string }> = [];
  for (const r of body.rules) {
    const day = Number(r.day_index);
    const section = r.section;
    if (!Number.isInteger(day) || day < 0 || day > 6) continue;
    if (section !== "all" && section !== "morning" && section !== "evening") continue;
    const key = `${day}:${section}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({ day_index: day, section, note: String(r.note ?? "").trim().slice(0, 80) });
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare("DELETE FROM availability_rules WHERE employee_id = ?").bind(employeeId),
    ...clean.map((r) =>
      c.env.DB.prepare(
        "INSERT INTO availability_rules (employee_id, day_index, section, note) VALUES (?, ?, ?, ?)"
      ).bind(employeeId, r.day_index, r.section, r.note)
    ),
  ];
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

timeOffRoutes.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);
  await c.env.DB.prepare("DELETE FROM time_off WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

export { timeOffRoutes };
