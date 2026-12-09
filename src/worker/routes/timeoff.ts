import { Hono } from "hono";

const timeOffRoutes = new Hono<{ Bindings: Env }>();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

timeOffRoutes.get("/", async (c) => {
  const start = c.req.query("start");
  const end = c.req.query("end");

  if (start && end && DATE_RE.test(start) && DATE_RE.test(end)) {
    const rows = await c.env.DB.prepare(
      `SELECT t.id, t.employee_id, e.name AS employee_name, t.date, t.note
       FROM time_off t
       JOIN employees e ON e.id = t.employee_id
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
     JOIN employees e ON e.id = t.employee_id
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
  if (dates.length === 0 || dates.length > 90) {
    return c.json({ error: "Provide between 1 and 90 valid YYYY-MM-DD dates." }, 400);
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
  return c.json({ ok: true, count: dates.length }, 201);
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

timeOffRoutes.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);
  await c.env.DB.prepare("DELETE FROM time_off WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

export { timeOffRoutes };
