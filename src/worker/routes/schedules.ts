import { Hono } from "hono";

const schedulesRoutes = new Hono<{ Bindings: Env }>();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

async function isBookedOff(
  db: D1Database,
  employeeId: number,
  date: string
): Promise<{ bookedOff: boolean; note: string }> {
  const row = await db
    .prepare("SELECT note FROM time_off WHERE employee_id = ? AND date = ?")
    .bind(employeeId, date)
    .first<{ note: string }>();
  return { bookedOff: Boolean(row), note: row?.note ?? "" };
}

schedulesRoutes.get("/:weekStart", async (c) => {
  const weekStart = c.req.param("weekStart");
  if (!DATE_RE.test(weekStart)) {
    return c.json({ error: "Invalid weekStart date (YYYY-MM-DD)." }, 400);
  }
  const weekEnd = addDays(weekStart, 6);

  const [shiftsRes, timeOffRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT s.id, s.week_start, s.day_index, s.section, s.slot_order,
              s.employee_id, e.name AS employee_name,
              s.custom_label, s.role_code, s.time_str
       FROM shifts s
       LEFT JOIN employees e ON e.id = s.employee_id
       WHERE s.week_start = ?
       ORDER BY s.day_index ASC, s.section ASC, s.slot_order ASC, s.id ASC`
    )
      .bind(weekStart)
      .all(),
    c.env.DB.prepare(
      `SELECT t.id, t.employee_id, e.name AS employee_name, t.date, t.note
       FROM time_off t
       JOIN employees e ON e.id = t.employee_id
       WHERE t.date >= ? AND t.date <= ?
       ORDER BY t.date ASC, e.name COLLATE NOCASE ASC`
    )
      .bind(weekStart, weekEnd)
      .all(),
  ]);

  return c.json({
    weekStart,
    weekEnd,
    shifts: shiftsRes.results ?? [],
    timeOff: timeOffRes.results ?? [],
  });
});

schedulesRoutes.post("/:weekStart/shifts", async (c) => {
  const weekStart = c.req.param("weekStart");
  if (!DATE_RE.test(weekStart)) {
    return c.json({ error: "Invalid weekStart date." }, 400);
  }

  let body: {
    day_index?: number;
    section?: "morning" | "evening";
    employee_id?: number | null;
    custom_label?: string;
    role_code?: string;
    time_str?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const dayIndex = Number(body.day_index);
  if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex > 6) {
    return c.json({ error: "day_index must be 0-6." }, 400);
  }
  const section = body.section;
  if (section !== "morning" && section !== "evening") {
    return c.json({ error: "section must be 'morning' or 'evening'." }, 400);
  }

  const employeeId = body.employee_id ? Number(body.employee_id) : null;
  const customLabel = (body.custom_label ?? "").trim().slice(0, 40);
  const roleCode = (body.role_code ?? "").trim().slice(0, 12);
  const timeStr = (body.time_str ?? "").trim().slice(0, 30);

  if (!employeeId && !customLabel) {
    return c.json({ error: "Select an employee or enter a custom label." }, 400);
  }
  if (!timeStr) {
    return c.json({ error: "Time is required." }, 400);
  }

  if (employeeId) {
    const shiftDate = addDays(weekStart, dayIndex);
    const check = await isBookedOff(c.env.DB, employeeId, shiftDate);
    if (check.bookedOff) {
      return c.json(
        {
          error: `Employee is booked off on ${shiftDate}${check.note ? ` (${check.note})` : ""}.`,
        },
        409
      );
    }
  }

  const maxRow = await c.env.DB.prepare(
    "SELECT COALESCE(MAX(slot_order), -1) AS max_order FROM shifts WHERE week_start = ? AND day_index = ? AND section = ?"
  )
    .bind(weekStart, dayIndex, section)
    .first<{ max_order: number }>();

  const nextOrder = (maxRow?.max_order ?? -1) + 1;

  const inserted = await c.env.DB.prepare(
    `INSERT INTO shifts (week_start, day_index, section, slot_order, employee_id, custom_label, role_code, time_str)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING id`
  )
    .bind(weekStart, dayIndex, section, nextOrder, employeeId, customLabel, roleCode, timeStr)
    .first<{ id: number }>();

  const shift = await c.env.DB.prepare(
    `SELECT s.id, s.week_start, s.day_index, s.section, s.slot_order,
            s.employee_id, e.name AS employee_name,
            s.custom_label, s.role_code, s.time_str
     FROM shifts s
     LEFT JOIN employees e ON e.id = s.employee_id
     WHERE s.id = ?`
  )
    .bind(inserted!.id)
    .first();

  return c.json({ shift }, 201);
});

schedulesRoutes.patch("/shifts/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);

  const existing = await c.env.DB.prepare(
    "SELECT id, week_start, day_index, section, slot_order, employee_id, custom_label, role_code, time_str FROM shifts WHERE id = ?"
  )
    .bind(id)
    .first<{
      id: number;
      week_start: string;
      day_index: number;
      section: string;
      slot_order: number;
      employee_id: number | null;
      custom_label: string;
      role_code: string;
      time_str: string;
    }>();

  if (!existing) return c.json({ error: "Shift not found." }, 404);

  let body: {
    day_index?: number;
    section?: "morning" | "evening";
    employee_id?: number | null;
    custom_label?: string;
    role_code?: string;
    time_str?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const dayIndex = body.day_index !== undefined ? Number(body.day_index) : existing.day_index;
  const section = body.section ?? existing.section;
  const employeeId =
    body.employee_id !== undefined
      ? body.employee_id
        ? Number(body.employee_id)
        : null
      : existing.employee_id;
  const customLabel =
    body.custom_label !== undefined
      ? body.custom_label.trim().slice(0, 40)
      : existing.custom_label;
  const roleCode =
    body.role_code !== undefined ? body.role_code.trim().slice(0, 12) : existing.role_code;
  const timeStr =
    body.time_str !== undefined ? body.time_str.trim().slice(0, 30) : existing.time_str;

  if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex > 6) {
    return c.json({ error: "day_index must be 0-6." }, 400);
  }
  if (section !== "morning" && section !== "evening") {
    return c.json({ error: "Invalid section." }, 400);
  }
  if (!employeeId && !customLabel) {
    return c.json({ error: "Select an employee or enter a custom label." }, 400);
  }
  if (!timeStr) {
    return c.json({ error: "Time is required." }, 400);
  }

  if (employeeId) {
    const shiftDate = addDays(existing.week_start, dayIndex);
    const check = await isBookedOff(c.env.DB, employeeId, shiftDate);
    if (check.bookedOff) {
      return c.json(
        {
          error: `Employee is booked off on ${shiftDate}${check.note ? ` (${check.note})` : ""}.`,
        },
        409
      );
    }
  }

  await c.env.DB.prepare(
    `UPDATE shifts
     SET day_index = ?, section = ?, employee_id = ?, custom_label = ?, role_code = ?, time_str = ?
     WHERE id = ?`
  )
    .bind(dayIndex, section, employeeId, customLabel, roleCode, timeStr, id)
    .run();

  const shift = await c.env.DB.prepare(
    `SELECT s.id, s.week_start, s.day_index, s.section, s.slot_order,
            s.employee_id, e.name AS employee_name,
            s.custom_label, s.role_code, s.time_str
     FROM shifts s
     LEFT JOIN employees e ON e.id = s.employee_id
     WHERE s.id = ?`
  )
    .bind(id)
    .first();

  return c.json({ shift });
});

schedulesRoutes.delete("/shifts/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);
  await c.env.DB.prepare("DELETE FROM shifts WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

schedulesRoutes.post("/:weekStart/reorder", async (c) => {
  const weekStart = c.req.param("weekStart");
  if (!DATE_RE.test(weekStart)) return c.json({ error: "Invalid weekStart" }, 400);

  let body: { day_index?: number; section?: string; orderedIds?: number[] };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  if (!Array.isArray(body.orderedIds)) {
    return c.json({ error: "orderedIds array is required" }, 400);
  }

  const stmts = body.orderedIds
    .filter((id) => Number.isInteger(id))
    .map((id, idx) =>
      c.env.DB.prepare("UPDATE shifts SET slot_order = ? WHERE id = ? AND week_start = ?").bind(
        idx,
        id,
        weekStart
      )
    );

  if (stmts.length > 0) await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

schedulesRoutes.post("/:weekStart/copy-from", async (c) => {
  const targetWeek = c.req.param("weekStart");
  if (!DATE_RE.test(targetWeek)) return c.json({ error: "Invalid weekStart" }, 400);

  let body: { sourceWeekStart?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  const sourceWeek = body.sourceWeekStart;
  if (!sourceWeek || !DATE_RE.test(sourceWeek)) {
    return c.json({ error: "Valid sourceWeekStart is required." }, 400);
  }

  const sourceShifts = await c.env.DB.prepare(
    `SELECT s.day_index, s.section, s.slot_order, s.employee_id, e.name AS employee_name,
            s.custom_label, s.role_code, s.time_str
     FROM shifts s
     LEFT JOIN employees e ON e.id = s.employee_id
     WHERE s.week_start = ?
     ORDER BY s.day_index ASC, s.section ASC, s.slot_order ASC, s.id ASC`
  )
    .bind(sourceWeek)
    .all<{
      day_index: number;
      section: string;
      slot_order: number;
      employee_id: number | null;
      employee_name: string | null;
      custom_label: string;
      role_code: string;
      time_str: string;
    }>();

  const targetEnd = addDays(targetWeek, 6);
  const timeOffRes = await c.env.DB.prepare(
    "SELECT employee_id, date FROM time_off WHERE date >= ? AND date <= ?"
  )
    .bind(targetWeek, targetEnd)
    .all<{ employee_id: number; date: string }>();

  const bookedOffSet = new Set(
    (timeOffRes.results ?? []).map((r) => `${r.employee_id}:${r.date}`)
  );

  // Clear existing target week first so copy is clean and predictable
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare("DELETE FROM shifts WHERE week_start = ?").bind(targetWeek),
  ];

  const skipped: Array<{ employeeName: string; date: string; timeStr: string }> = [];
  let copied = 0;

  for (const s of sourceShifts.results ?? []) {
    const targetDate = addDays(targetWeek, s.day_index);
    if (s.employee_id && bookedOffSet.has(`${s.employee_id}:${targetDate}`)) {
      skipped.push({
        employeeName: s.employee_name ?? "Employee",
        date: targetDate,
        timeStr: s.time_str,
      });
      continue;
    }
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO shifts (week_start, day_index, section, slot_order, employee_id, custom_label, role_code, time_str)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        targetWeek,
        s.day_index,
        s.section,
        s.slot_order,
        s.employee_id,
        s.custom_label,
        s.role_code,
        s.time_str
      )
    );
    copied++;
  }

  await c.env.DB.batch(stmts);
  return c.json({ ok: true, copied, skipped });
});

schedulesRoutes.delete("/:weekStart", async (c) => {
  const weekStart = c.req.param("weekStart");
  if (!DATE_RE.test(weekStart)) return c.json({ error: "Invalid weekStart" }, 400);
  await c.env.DB.prepare("DELETE FROM shifts WHERE week_start = ?").bind(weekStart).run();
  return c.json({ ok: true });
});

export { schedulesRoutes };
