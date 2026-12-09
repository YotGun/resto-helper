import { Hono } from "hono";

const inventoryRoutes = new Hono<{ Bindings: Env }>();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_IMAGE_LEN = 260_000; // ~190KB compressed thumbnail data URL

function sanitizeImageData(raw: unknown): string | null {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  if (!trimmed.startsWith("data:image/")) return null;
  if (trimmed.length > MAX_IMAGE_LEN) return null;
  return trimmed;
}

// ---------------------------------------------------------------------------
// Drink Catalog (master list — name, low_stock_threshold, optional image)
// ---------------------------------------------------------------------------

inventoryRoutes.get("/drinks", async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT id, name, low_stock_threshold, image_data, sort_order
     FROM drink_catalog
     ORDER BY sort_order ASC, name COLLATE NOCASE ASC`
  ).all();
  return c.json({ drinks: res.results ?? [] });
});

inventoryRoutes.post("/drinks", async (c) => {
  let body: { name?: string; low_stock_threshold?: number; image_data?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const name = body.name?.trim();
  if (!name || name.length > 60) {
    return c.json({ error: "Drink name must be 1-60 characters." }, 400);
  }

  const threshold = Math.max(0, Math.round(Number(body.low_stock_threshold ?? 0)));
  const imageData = sanitizeImageData(body.image_data);
  if (imageData === null) {
    return c.json({ error: "Image is invalid or too large." }, 400);
  }

  const maxOrder = await c.env.DB.prepare(
    "SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM drink_catalog"
  ).first<{ max_order: number }>();

  try {
    const drink = await c.env.DB.prepare(
      `INSERT INTO drink_catalog (name, low_stock_threshold, image_data, sort_order)
       VALUES (?, ?, ?, ?)
       RETURNING id, name, low_stock_threshold, image_data, sort_order`
    )
      .bind(name, threshold, imageData, (maxOrder?.max_order ?? -1) + 1)
      .first();
    return c.json({ drink }, 201);
  } catch {
    return c.json({ error: "A drink with that name already exists." }, 409);
  }
});

inventoryRoutes.patch("/drinks/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);

  const existing = await c.env.DB.prepare(
    "SELECT id, name, low_stock_threshold, image_data FROM drink_catalog WHERE id = ?"
  )
    .bind(id)
    .first<{
      id: number;
      name: string;
      low_stock_threshold: number;
      image_data: string;
    }>();

  if (!existing) return c.json({ error: "Drink not found." }, 404);

  let body: { name?: string; low_stock_threshold?: number; image_data?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  const name = body.name !== undefined ? body.name.trim().slice(0, 60) : existing.name;
  if (!name) return c.json({ error: "Drink name is required." }, 400);

  const threshold =
    body.low_stock_threshold !== undefined
      ? Math.max(0, Math.round(Number(body.low_stock_threshold)))
      : existing.low_stock_threshold;

  let imageData = existing.image_data;
  if (body.image_data !== undefined) {
    const clean = sanitizeImageData(body.image_data);
    if (clean === null) {
      return c.json({ error: "Image is invalid or too large." }, 400);
    }
    imageData = clean;
  }

  try {
    const drink = await c.env.DB.prepare(
      `UPDATE drink_catalog
       SET name = ?, low_stock_threshold = ?, image_data = ?
       WHERE id = ?
       RETURNING id, name, low_stock_threshold, image_data, sort_order`
    )
      .bind(name, threshold, imageData, id)
      .first();
    return c.json({ drink });
  } catch {
    return c.json({ error: "Another drink already has that name." }, 409);
  }
});

inventoryRoutes.delete("/drinks/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid ID" }, 400);
  await c.env.DB.prepare("DELETE FROM drink_catalog WHERE id = ?").bind(id).run();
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
    `SELECT id, count_date, note, created_at
     FROM stock_sessions
     ORDER BY count_date DESC`
  ).all();
  return c.json({ sessions: res.results ?? [] });
});

inventoryRoutes.post("/sessions", async (c) => {
  let body: { count_date?: string; note?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid body" }, 400);
  }

  const countDate = body.count_date?.trim() ?? "";
  if (!DATE_RE.test(countDate)) {
    return c.json({ error: "Valid YYYY-MM-DD date is required." }, 400);
  }
  const note = (body.note ?? "").trim().slice(0, 120);

  try {
    const session = await c.env.DB.prepare(
      `INSERT INTO stock_sessions (count_date, note)
       VALUES (?, ?)
       RETURNING id, count_date, note, created_at`
    )
      .bind(countDate, note)
      .first();
    return c.json({ session }, 201);
  } catch {
    // If that date already exists, return the existing session so UI can jump right to it
    const existing = await c.env.DB.prepare(
      "SELECT id, count_date, note, created_at FROM stock_sessions WHERE count_date = ?"
    )
      .bind(countDate)
      .first();
    return c.json({ session: existing, alreadyExists: true }, 200);
  }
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
    "SELECT id, count_date, note, created_at FROM stock_sessions WHERE id = ?"
  )
    .bind(id)
    .first();

  if (!session) return c.json({ error: "Stock day not found." }, 404);

  const itemsRes = await c.env.DB.prepare(
    `SELECT d.id AS drink_id,
            d.name,
            d.low_stock_threshold,
            d.image_data,
            d.sort_order,
            COALESCE(sc.quantity, 0) AS quantity,
            COALESCE(sc.updated_at, '') AS updated_at
     FROM drink_catalog d
     LEFT JOIN stock_counts sc
       ON sc.drink_id = d.id AND sc.session_id = ?
     ORDER BY d.sort_order ASC, d.name COLLATE NOCASE ASC`
  )
    .bind(id)
    .all();

  return c.json({
    session,
    items: itemsRes.results ?? [],
  });
});

// Idempotent batch SET counts (zero relative-delta race conditions)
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
    const qty = Math.max(0, Math.round(Number(entry.quantity)));
    if (!Number.isInteger(drinkId) || !Number.isFinite(qty)) continue;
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
