import { Hono } from "hono";

const employeesRoutes = new Hono<{ Bindings: Env }>();

employeesRoutes.get("/", async (c) => {
  const includeInactive = c.req.query("includeInactive") === "1";
  const query = includeInactive
    ? "SELECT id, name, active, sort_order FROM employees ORDER BY active DESC, name COLLATE NOCASE ASC"
    : "SELECT id, name, active, sort_order FROM employees WHERE active = 1 ORDER BY name COLLATE NOCASE ASC";

  const rows = await c.env.DB.prepare(query).all();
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

  try {
    const res = await c.env.DB.prepare(
      "INSERT INTO employees (name, active) VALUES (?, 1) RETURNING id, name, active, sort_order"
    )
      .bind(name)
      .first();
    return c.json({ employee: res }, 201);
  } catch {
    return c.json({ error: "An employee with that name already exists." }, 409);
  }
});

employeesRoutes.patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);

  let body: { name?: string; active?: number | boolean };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const updates: string[] = [];
  const params: unknown[] = [];

  if (typeof body.name === "string") {
    const trimmed = body.name.trim();
    if (!trimmed || trimmed.length > 40) {
      return c.json({ error: "Name must be 1-40 characters." }, 400);
    }
    updates.push("name = ?");
    params.push(trimmed);
  }

  if (body.active !== undefined) {
    updates.push("active = ?");
    params.push(body.active ? 1 : 0);
  }

  if (updates.length === 0) {
    return c.json({ error: "Nothing to update." }, 400);
  }

  params.push(id);
  try {
    const updated = await c.env.DB.prepare(
      `UPDATE employees SET ${updates.join(", ")} WHERE id = ? RETURNING id, name, active, sort_order`
    )
      .bind(...params)
      .first();

    if (!updated) return c.json({ error: "Employee not found." }, 404);
    return c.json({ employee: updated });
  } catch {
    return c.json({ error: "Another employee already has that name." }, 409);
  }
});

employeesRoutes.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);

  await c.env.DB.prepare("DELETE FROM employees WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

export { employeesRoutes };
