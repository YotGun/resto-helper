import { Hono } from "hono";

const employeesRoutes = new Hono<{ Bindings: Env }>();

// Removing an employee only deactivates them, so past schedules keep their name and their
// booked-off history survives. The app treats inactive employees as gone. Adding the same
// name again reactivates the original record instead of creating a new one.

employeesRoutes.get("/", async (c) => {
  const rows = await c.env.DB.prepare(
    "SELECT id, name, active, sort_order FROM employees WHERE active = 1 ORDER BY name COLLATE NOCASE ASC"
  ).all();
  return c.json({ employees: rows.results ?? [] });
});

employeesRoutes.post("/", async (c) => {
  let body: { name?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const name = body.name?.trim();
  if (!name || name.length > 40) {
    return c.json({ error: "Name must be 1-40 characters." }, 400);
  }

  // Names are unique ignoring case (COLLATE NOCASE)
  const existing = await c.env.DB.prepare("SELECT id, active FROM employees WHERE name = ?")
    .bind(name)
    .first<{ id: number; active: number }>();

  if (existing) {
    if (existing.active) {
      return c.json({ error: "An employee with that name already exists." }, 409);
    }
    const employee = await c.env.DB.prepare(
      "UPDATE employees SET active = 1, name = ? WHERE id = ? RETURNING id, name, active, sort_order"
    )
      .bind(name, existing.id)
      .first();
    return c.json({ employee }, 200);
  }

  try {
    const employee = await c.env.DB.prepare(
      "INSERT INTO employees (name, active) VALUES (?, 1) RETURNING id, name, active, sort_order"
    )
      .bind(name)
      .first();
    return c.json({ employee }, 201);
  } catch {
    return c.json({ error: "An employee with that name already exists." }, 409);
  }
});

employeesRoutes.patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);

  let body: { name?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const trimmed = typeof body.name === "string" ? body.name.trim() : "";
  if (!trimmed || trimmed.length > 40) {
    return c.json({ error: "Name must be 1-40 characters." }, 400);
  }

  try {
    const updated = await c.env.DB.prepare(
      "UPDATE employees SET name = ? WHERE id = ? AND active = 1 RETURNING id, name, active, sort_order"
    )
      .bind(trimmed, id)
      .first();

    if (!updated) return c.json({ error: "Employee not found." }, 404);
    return c.json({ employee: updated });
  } catch {
    return c.json({ error: "That name is already used." }, 409);
  }
});

employeesRoutes.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);

  await c.env.DB.prepare("UPDATE employees SET active = 0 WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

export { employeesRoutes };
