import { Hono } from "hono";

const inventoryRoutes = new Hono<{ Bindings: Env }>();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizeNumber(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100) / 100;
}

// ---------------------------------------------------------------------------
// Drink Categories
// ---------------------------------------------------------------------------

inventoryRoutes.post("/categories", async (c) => {
  let body: { name?: string; color?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const name = body.name?.trim();
  if (!name || name.length > 40) {
    return c.json({ error: "Category name must be 1-40 characters." }, 400);
  }
  const color = body.color && HEX_COLOR_RE.test(body.color) ? body.color : "#f59e0b";

  const maxOrder = await c.env.DB.prepare(
    "SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM drink_categories"
  ).first<{ max_order: number }>();

  try {
    const category = await c.env.DB.prepare(
      `INSERT INTO drink_categories (name, color, sort_order)
       VALUES (?, ?, ?)
       RETURNING id, name, color, sort_order`
    )
      .bind(name, color, (maxOrder?.max_order ?? -1) + 1)
      .first();
    return c.json({ category }, 201);
  } catch {
    return c.json({ error: "Category already exists." }, 409);
  }
});

inventoryRoutes.patch("/categories/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);

  let body: { name?: string; color?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  const existing = await c.env.DB.prepare(
    "SELECT id, name, color FROM drink_categories WHERE id = ?"
  )
    .bind(id)
    .first<{ id: number; name: string; color: string }>();

  if (!existing) return c.json({ error: "Category not found." }, 404);

  const name = body.name !== undefined ? body.name.trim().slice(0, 40) : existing.name;
  const color =
    body.color && HEX_COLOR_RE.test(body.color) ? body.color : existing.color;
  if (!name) return c.json({ error: "Category name is required." }, 400);

  try {
    const category = await c.env.DB.prepare(
      "UPDATE drink_categories SET name = ?, color = ? WHERE id = ? RETURNING id, name, color, sort_order"
    )
      .bind(name, color, id)
      .first();
    return c.json({ category });
  } catch {
    return c.json({ error: "Another category already has that name." }, 409);
  }
});

inventoryRoutes.post("/categories/reorder", async (c) => {
  let body: { orderedIds?: number[] };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }
  if (!Array.isArray(body.orderedIds)) {
    return c.json({ error: "orderedIds array required." }, 400);
  }
  const stmts = body.orderedIds
    .filter((id) => Number.isInteger(id))
    .map((id, idx) =>
      c.env.DB.prepare("UPDATE drink_categories SET sort_order = ? WHERE id = ?").bind(idx, id)
    );
  if (stmts.length > 0) await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

inventoryRoutes.delete("/categories/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);
  await c.env.DB.prepare("DELETE FROM drink_categories WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Drink Catalog (master list: category, name, sku, low_stock_threshold)
// ---------------------------------------------------------------------------

inventoryRoutes.get("/drinks", async (c) => {
  const [catsRes, drinksRes] = await Promise.all([
    c.env.DB.prepare(
      "SELECT id, name, color, sort_order FROM drink_categories ORDER BY sort_order ASC, name COLLATE NOCASE ASC"
    ).all(),
    c.env.DB.prepare(
      `SELECT d.id, d.category_id, COALESCE(c.name, 'Uncategorized') AS category_name,
              COALESCE(c.color, '#71717a') AS category_color,
              COALESCE(c.sort_order, 9999) AS category_sort_order,
              d.name, d.sku, d.low_stock_threshold, d.sort_order
       FROM drink_catalog d
       LEFT JOIN drink_categories c ON c.id = d.category_id
       WHERE d.active = 1
       ORDER BY COALESCE(c.sort_order, 9999) ASC, d.sort_order ASC, d.name COLLATE NOCASE ASC`
    ).all(),
  ]);

  return c.json({
    categories: catsRes.results ?? [],
    drinks: drinksRes.results ?? [],
  });
});

const DRINK_SELECT = `SELECT d.id, d.category_id, COALESCE(c.name, 'Uncategorized') AS category_name,
              COALESCE(c.color, '#71717a') AS category_color,
              COALESCE(c.sort_order, 9999) AS category_sort_order,
              d.name, d.sku, d.low_stock_threshold, d.sort_order
       FROM drink_catalog d
       LEFT JOIN drink_categories c ON c.id = d.category_id
       WHERE d.id = ?`;

inventoryRoutes.post("/drinks", async (c) => {
  let body: {
    category_id?: number | null;
    name?: string;
    sku?: string;
    low_stock_threshold?: number;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const name = body.name?.trim();
  if (!name || name.length > 80) {
    return c.json({ error: "Drink name must be 1-80 characters." }, 400);
  }

  const categoryId =
    body.category_id !== undefined && body.category_id !== null && body.category_id !== 0
      ? Number(body.category_id)
      : null;
  const sku = (body.sku ?? "").trim().slice(0, 30);
  const threshold = sanitizeNumber(body.low_stock_threshold ?? 0);

  const maxOrder = await c.env.DB.prepare(
    "SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM drink_catalog WHERE category_id IS ? AND active = 1"
  )
    .bind(categoryId)
    .first<{ max_order: number }>();
  const nextOrder = (maxOrder?.max_order ?? -1) + 1;

  // A removed drink with the same name comes back instead of being duplicated
  const existing = await c.env.DB.prepare("SELECT id, active FROM drink_catalog WHERE name = ?")
    .bind(name)
    .first<{ id: number; active: number }>();
  if (existing?.active) {
    return c.json({ error: "A drink with that name already exists." }, 409);
  }

  let id: number;
  if (existing) {
    await c.env.DB.prepare(
      `UPDATE drink_catalog
       SET active = 1, name = ?, category_id = ?, sku = ?, low_stock_threshold = ?, sort_order = ?
       WHERE id = ?`
    )
      .bind(name, categoryId, sku, threshold, nextOrder, existing.id)
      .run();
    id = existing.id;
  } else {
    try {
      const inserted = await c.env.DB.prepare(
        `INSERT INTO drink_catalog (category_id, name, sku, low_stock_threshold, sort_order)
         VALUES (?, ?, ?, ?, ?)
         RETURNING id`
      )
        .bind(categoryId, name, sku, threshold, nextOrder)
        .first<{ id: number }>();
      id = inserted!.id;
    } catch {
      return c.json({ error: "A drink with that name already exists." }, 409);
    }
  }

  const drink = await c.env.DB.prepare(DRINK_SELECT).bind(id).first();
  return c.json({ drink }, existing ? 200 : 201);
});

inventoryRoutes.patch("/drinks/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);

  const existing = await c.env.DB.prepare(
    "SELECT id, category_id, name, sku, low_stock_threshold FROM drink_catalog WHERE id = ? AND active = 1"
  )
    .bind(id)
    .first<{
      id: number;
      category_id: number | null;
      name: string;
      sku: string;
      low_stock_threshold: number;
    }>();

  if (!existing) return c.json({ error: "Drink not found." }, 404);

  let body: {
    category_id?: number | null;
    name?: string;
    sku?: string;
    low_stock_threshold?: number;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  const categoryId =
    body.category_id !== undefined
      ? body.category_id
        ? Number(body.category_id)
        : null
      : existing.category_id;
  const name = body.name !== undefined ? body.name.trim().slice(0, 80) : existing.name;
  if (!name) return c.json({ error: "Drink name is required." }, 400);

  const sku = body.sku !== undefined ? body.sku.trim().slice(0, 30) : existing.sku;
  const threshold =
    body.low_stock_threshold !== undefined
      ? sanitizeNumber(body.low_stock_threshold)
      : existing.low_stock_threshold;

  try {
    await c.env.DB.prepare(
      `UPDATE drink_catalog
       SET category_id = ?, name = ?, sku = ?, low_stock_threshold = ?
       WHERE id = ?`
    )
      .bind(categoryId, name, sku, threshold, id)
      .run();

    const drink = await c.env.DB.prepare(DRINK_SELECT).bind(id).first();
    return c.json({ drink });
  } catch {
    return c.json({ error: "Another drink already has that name." }, 409);
  }
});

inventoryRoutes.delete("/drinks/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);
  // Archived, not deleted: past count sheets still list it
  await c.env.DB.prepare("UPDATE drink_catalog SET active = 0 WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

inventoryRoutes.post("/drinks/reorder", async (c) => {
  let body: { orderedIds?: number[] };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }
  if (!Array.isArray(body.orderedIds)) {
    return c.json({ error: "orderedIds array required." }, 400);
  }
  const stmts = body.orderedIds
    .filter((id) => Number.isInteger(id))
    .map((id, idx) =>
      c.env.DB.prepare("UPDATE drink_catalog SET sort_order = ? WHERE id = ?").bind(idx, id)
    );
  if (stmts.length > 0) await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Dated Stock Count Sessions (each day starts fresh from 0)
// ---------------------------------------------------------------------------

inventoryRoutes.get("/sessions", async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT s.id,
            s.count_date,
            s.count_time,
            s.note,
            s.created_at,
            (SELECT COUNT(*) FROM stock_counts sc WHERE sc.session_id = s.id) AS counted_items,
            (SELECT COUNT(*) FROM stock_counts sc
              JOIN drink_catalog d ON d.id = sc.drink_id
              WHERE sc.session_id = s.id
                AND d.low_stock_threshold > 0 AND sc.quantity < d.low_stock_threshold
            ) AS low_count
     FROM stock_sessions s
     ORDER BY s.count_date DESC, s.count_time DESC, s.id DESC`
  ).all();
  return c.json({ sessions: res.results ?? [] });
});

inventoryRoutes.post("/sessions", async (c) => {
  let body: { count_date?: string; count_time?: string; note?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  const countDate = body.count_date?.trim() ?? "";
  if (!DATE_RE.test(countDate)) {
    return c.json({ error: "Valid YYYY-MM-DD date is required." }, 400);
  }
  const rawTime = body.count_time?.trim() ?? "";
  const countTime = TIME_RE.test(rawTime) ? rawTime : "";
  const note = (body.note ?? "").trim().slice(0, 120);

  const session = await c.env.DB.prepare(
    `INSERT INTO stock_sessions (count_date, count_time, note)
     VALUES (?, ?, ?)
     RETURNING id, count_date, count_time, note, created_at`
  )
    .bind(countDate, countTime, note)
    .first();
  return c.json({ session }, 201);
});

inventoryRoutes.delete("/sessions/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);
  await c.env.DB.prepare("DELETE FROM stock_sessions WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

inventoryRoutes.get("/sessions/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);

  const session = await c.env.DB.prepare(
    "SELECT id, count_date, count_time, note, created_at FROM stock_sessions WHERE id = ?"
  )
    .bind(id)
    .first();

  if (!session) return c.json({ error: "Stock day not found." }, 404);

  const [catsRes, itemsRes] = await Promise.all([
    c.env.DB.prepare(
      "SELECT id, name, color, sort_order FROM drink_categories ORDER BY sort_order ASC, name COLLATE NOCASE ASC"
    ).all(),
    c.env.DB.prepare(
      `SELECT d.id AS drink_id,
              d.category_id,
              COALESCE(c.name, 'Uncategorized') AS category_name,
              COALESCE(c.color, '#71717a') AS category_color,
              COALESCE(c.sort_order, 9999) AS category_sort_order,
              d.name,
              d.sku,
              d.low_stock_threshold,
              d.sort_order,
              COALESCE(sc.quantity, 0) AS quantity,
              CASE WHEN sc.drink_id IS NULL THEN 0 ELSE 1 END AS counted,
              COALESCE(sc.updated_at, '') AS updated_at
       FROM drink_catalog d
       LEFT JOIN drink_categories c ON c.id = d.category_id
       LEFT JOIN stock_counts sc
         ON sc.drink_id = d.id AND sc.session_id = ?
       WHERE d.active = 1 OR sc.drink_id IS NOT NULL
       ORDER BY COALESCE(c.sort_order, 9999) ASC, d.sort_order ASC, d.name COLLATE NOCASE ASC`
    )
      .bind(id)
      .all(),
  ]);

  return c.json({
    session,
    categories: catsRes.results ?? [],
    items: itemsRes.results ?? [],
  });
});

inventoryRoutes.put("/sessions/:id/counts", async (c) => {
  const sessionId = Number(c.req.param("id"));
  if (!Number.isInteger(sessionId)) return c.json({ error: "Invalid session ID" }, 400);

  let body: { counts?: Array<{ drink_id: number; quantity: number }> };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  if (!Array.isArray(body.counts) || body.counts.length === 0) {
    return c.json({ error: "counts array required." }, 400);
  }

  const stmts: D1PreparedStatement[] = [];
  for (const entry of body.counts) {
    const drinkId = Number(entry.drink_id);
    const rawQty = Number(entry.quantity);
    if (!Number.isInteger(drinkId) || !Number.isFinite(rawQty)) continue;
    const qty = sanitizeNumber(rawQty);
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO stock_counts (session_id, drink_id, quantity, updated_at)
         VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT(session_id, drink_id) DO UPDATE SET
           quantity = excluded.quantity,
           updated_at = datetime('now')`
      ).bind(sessionId, drinkId, qty)
    );
  }

  if (stmts.length > 0) await c.env.DB.batch(stmts);
  return c.json({ ok: true, saved: stmts.length });
});

export { inventoryRoutes };
