import { Hono } from "hono";

const inventoryRoutes = new Hono<{ Bindings: Env }>();

inventoryRoutes.get("/", async (c) => {
  const [catsRes, itemsRes, logsRes] = await Promise.all([
    c.env.DB.prepare(
      "SELECT id, name, sort_order FROM inventory_categories ORDER BY sort_order ASC, name COLLATE NOCASE ASC"
    ).all(),
    c.env.DB.prepare(
      `SELECT id, category_id, name, unit, quantity, par_level, sort_order, updated_at
       FROM inventory_items
       ORDER BY sort_order ASC, name COLLATE NOCASE ASC`
    ).all(),
    c.env.DB.prepare(
      `SELECT id, item_id, item_name, previous_qty, new_qty, created_at
       FROM inventory_logs
       ORDER BY id DESC
       LIMIT 30`
    ).all(),
  ]);

  return c.json({
    categories: catsRes.results ?? [],
    items: itemsRes.results ?? [],
    recentLogs: logsRes.results ?? [],
  });
});

inventoryRoutes.post("/categories", async (c) => {
  let body: { name?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }
  const name = body.name?.trim();
  if (!name || name.length > 40) {
    return c.json({ error: "Category name must be 1-40 characters." }, 400);
  }
  const maxOrder = await c.env.DB.prepare(
    "SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM inventory_categories"
  ).first<{ max_order: number }>();

  try {
    const category = await c.env.DB.prepare(
      "INSERT INTO inventory_categories (name, sort_order) VALUES (?, ?) RETURNING id, name, sort_order"
    )
      .bind(name, (maxOrder?.max_order ?? -1) + 1)
      .first();
    return c.json({ category }, 201);
  } catch {
    return c.json({ error: "Category already exists." }, 409);
  }
});

inventoryRoutes.patch("/categories/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);

  let body: { name?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }
  const name = body.name?.trim();
  if (!name || name.length > 40) {
    return c.json({ error: "Category name must be 1-40 characters." }, 400);
  }
  try {
    const category = await c.env.DB.prepare(
      "UPDATE inventory_categories SET name = ? WHERE id = ? RETURNING id, name, sort_order"
    )
      .bind(name, id)
      .first();
    if (!category) return c.json({ error: "Category not found." }, 404);
    return c.json({ category });
  } catch {
    return c.json({ error: "Another category has that name." }, 409);
  }
});

inventoryRoutes.delete("/categories/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);
  await c.env.DB.prepare("DELETE FROM inventory_categories WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

inventoryRoutes.post("/items", async (c) => {
  let body: {
    category_id?: number;
    name?: string;
    unit?: string;
    quantity?: number;
    par_level?: number;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  const categoryId = Number(body.category_id);
  const name = body.name?.trim();
  const unit = (body.unit ?? "bottles").trim().slice(0, 24) || "bottles";
  const quantity = Math.max(0, Math.round(Number(body.quantity ?? 0)));
  const parLevel = Math.max(0, Math.round(Number(body.par_level ?? 0)));

  if (!Number.isInteger(categoryId)) return c.json({ error: "Valid category_id required." }, 400);
  if (!name || name.length > 60) return c.json({ error: "Item name must be 1-60 chars." }, 400);

  const item = await c.env.DB.prepare(
    `INSERT INTO inventory_items (category_id, name, unit, quantity, par_level, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     RETURNING id, category_id, name, unit, quantity, par_level, sort_order, updated_at`
  )
    .bind(categoryId, name, unit, quantity, parLevel)
    .first();

  return c.json({ item }, 201);
});

inventoryRoutes.patch("/items/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);

  const existing = await c.env.DB.prepare(
    "SELECT id, category_id, name, unit, quantity, par_level FROM inventory_items WHERE id = ?"
  )
    .bind(id)
    .first<{
      id: number;
      category_id: number;
      name: string;
      unit: string;
      quantity: number;
      par_level: number;
    }>();

  if (!existing) return c.json({ error: "Item not found." }, 404);

  let body: {
    category_id?: number;
    name?: string;
    unit?: string;
    quantity?: number;
    par_level?: number;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  const categoryId =
    body.category_id !== undefined ? Number(body.category_id) : existing.category_id;
  const name = body.name !== undefined ? body.name.trim().slice(0, 60) : existing.name;
  const unit = body.unit !== undefined ? body.unit.trim().slice(0, 24) : existing.unit;
  const quantity =
    body.quantity !== undefined ? Math.max(0, Math.round(Number(body.quantity))) : existing.quantity;
  const parLevel =
    body.par_level !== undefined
      ? Math.max(0, Math.round(Number(body.par_level)))
      : existing.par_level;

  if (!name) return c.json({ error: "Item name is required." }, 400);

  const item = await c.env.DB.prepare(
    `UPDATE inventory_items
     SET category_id = ?, name = ?, unit = ?, quantity = ?, par_level = ?, updated_at = datetime('now')
     WHERE id = ?
     RETURNING id, category_id, name, unit, quantity, par_level, sort_order, updated_at`
  )
    .bind(categoryId, name, unit || "units", quantity, parLevel, id)
    .first();

  if (quantity !== existing.quantity) {
    await c.env.DB.prepare(
      "INSERT INTO inventory_logs (item_id, item_name, previous_qty, new_qty) VALUES (?, ?, ?, ?)"
    )
      .bind(id, name, existing.quantity, quantity)
      .run();
  }

  return c.json({ item });
});

inventoryRoutes.post("/items/:id/adjust", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);

  let body: { delta?: number };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  const delta = Math.round(Number(body.delta));
  if (!Number.isFinite(delta) || delta === 0) {
    return c.json({ error: "Non-zero integer delta required." }, 400);
  }

  const existing = await c.env.DB.prepare(
    "SELECT id, name, quantity FROM inventory_items WHERE id = ?"
  )
    .bind(id)
    .first<{ id: number; name: string; quantity: number }>();

  if (!existing) return c.json({ error: "Item not found." }, 404);

  const nextQty = Math.max(0, existing.quantity + delta);
  const item = await c.env.DB.prepare(
    `UPDATE inventory_items
     SET quantity = ?, updated_at = datetime('now')
     WHERE id = ?
     RETURNING id, category_id, name, unit, quantity, par_level, sort_order, updated_at`
  )
    .bind(nextQty, id)
    .first();

  if (nextQty !== existing.quantity) {
    await c.env.DB.prepare(
      "INSERT INTO inventory_logs (item_id, item_name, previous_qty, new_qty) VALUES (?, ?, ?, ?)"
    )
      .bind(id, existing.name, existing.quantity, nextQty)
      .run();
  }

  return c.json({ item });
});

inventoryRoutes.post("/bulk-count", async (c) => {
  let body: { counts?: Array<{ id: number; quantity: number }> };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  if (!Array.isArray(body.counts) || body.counts.length === 0) {
    return c.json({ error: "counts array required." }, 400);
  }

  const allItems = await c.env.DB.prepare("SELECT id, name, quantity FROM inventory_items").all<{
    id: number;
    name: string;
    quantity: number;
  }>();
  const byId = new Map((allItems.results ?? []).map((i) => [i.id, i]));

  const stmts: D1PreparedStatement[] = [];
  let updated = 0;

  for (const entry of body.counts) {
    const existing = byId.get(Number(entry.id));
    if (!existing) continue;
    const qty = Math.max(0, Math.round(Number(entry.quantity)));
    if (!Number.isFinite(qty)) continue;
    stmts.push(
      c.env.DB.prepare(
        "UPDATE inventory_items SET quantity = ?, updated_at = datetime('now') WHERE id = ?"
      ).bind(qty, existing.id)
    );
    if (qty !== existing.quantity) {
      stmts.push(
        c.env.DB.prepare(
          "INSERT INTO inventory_logs (item_id, item_name, previous_qty, new_qty) VALUES (?, ?, ?, ?)"
        ).bind(existing.id, existing.name, existing.quantity, qty)
      );
    }
    updated++;
  }

  if (stmts.length > 0) await c.env.DB.batch(stmts);
  return c.json({ ok: true, updated });
});

inventoryRoutes.delete("/items/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);
  await c.env.DB.prepare("DELETE FROM inventory_items WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

export { inventoryRoutes };
