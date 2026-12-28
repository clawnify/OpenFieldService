import { OpenAPIHono, createRoute, z } from "@clawnify/app";
import type { DBEnv } from "@clawnify/db";
import { requireAccessRole, type AccessBindings, type AccessIdentity } from "./auth.js";
import { query, get } from "./db.js";

type Env = { Bindings: DBEnv & AccessBindings; Variables: { ahliIdentity: AccessIdentity } };
export const orderApp = new OpenAPIHono<Env>({
  defaultHook: (result, c) => {
    if (!result.success) return c.json({ error: result.error.issues.map((issue) => issue.message).join("; ") }, 400);
  },
});

for (const path of ["/api/orders", "/api/orders/*", "/api/order-provider-options"]) {
  orderApp.use(path, async (c, next) => {
    const auth = await requireAccessRole(c.req.raw, c.env, ["Admin", "Operations"]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    c.set("ahliIdentity", auth.identity);
    await next();
  });
}

const id = z.string().uuid();
const orderStatuses = ["new", "in_review", "awaiting_provider", "confirmed", "in_progress", "completed", "cancelled"] as const;
const orderStatus = z.enum(orderStatuses);
const priority = z.enum(["low", "normal", "high", "urgent"]);
const json = <T extends z.ZodTypeAny>(schema: T) => ({ "application/json": { schema } });
const errors = {
  400: { description: "Invalid order data or provider coverage", content: json(z.object({ error: z.string() })) },
  404: { description: "Order or related record not found", content: json(z.object({ error: z.string() })) },
  503: { description: "Database unavailable", content: json(z.object({ error: z.string() })) },
};
const params = z.object({ id });
const orderFields = z.object({
  customer_id: id,
  service_type_id: id,
  service_area_id: id,
  request_description: z.string().trim().min(1).max(4000),
  address: z.string().trim().min(1).max(1000),
  contact_phone: z.string().trim().min(1).max(100),
  priority,
  preferred_date: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal("")]).default(""),
  provider_id: id.nullable().default(null),
  internal_notes: z.string().trim().max(5000).default(""),
  scheduled_time: z.string().regex(/^\d{2}:\d{2}$/).default("09:00"),
});
const orderSchema = z.object({
  id, identifier: z.string(), customer_id: id, service_type_id: id.nullable(), service_area_id: id.nullable(),
  provider_id: id.nullable(), order_status: orderStatus, priority: z.string(), request_description: z.string(),
  address: z.string(), contact_phone: z.string(), preferred_date: z.string(), internal_notes: z.string(),
  scheduled_date: z.string(), scheduled_time: z.string(), status: z.string(), created_at: z.string(), updated_at: z.string(),
  customer_name: z.string().optional(), customer_phone: z.string().optional(), customer_email: z.string().optional(),
  service_type_name: z.string().nullable().optional(), service_area_name: z.string().nullable().optional(),
  governorate: z.string().nullable().optional(), provider_name: z.string().nullable().optional(), provider_phone: z.string().nullable().optional(),
}).openapi("AHLIOrder");
const statusHistorySchema = z.object({
  id, job_id: id, previous_status: orderStatus.nullable(), new_status: orderStatus,
  changed_at: z.string(), changed_by: z.string(), note: z.string(),
});
const selectOrder = `SELECT j.*, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
  st.name AS service_type_name, sa.name AS service_area_name, sa.governorate,
  p.display_name AS provider_name, p.phone AS provider_phone
  FROM jobs j JOIN customers c ON c.id = j.customer_id
  LEFT JOIN service_types st ON st.id = j.service_type_id
  LEFT JOIN service_areas sa ON sa.id = j.service_area_id
  LEFT JOIN providers p ON p.id = j.provider_id`;
function changedBy(c: { get: (key: "ahliIdentity") => AccessIdentity }): string {
  return c.get("ahliIdentity").email;
}

const listOrders = createRoute({
  method: "get", path: "/api/orders",
  request: { query: z.object({
    page: z.coerce.number().int().positive().default(1), limit: z.coerce.number().int().min(1).max(100).default(50),
    search: z.string().trim().max(200).default(""), status: orderStatus.optional(), service_area_id: id.optional(),
    service_type_id: id.optional(), provider_id: id.optional(), date_from: z.string().optional(), date_to: z.string().optional(),
  }) },
  responses: { 200: { description: "Paginated AHLI orders", content: json(z.object({ orders: z.array(orderSchema), total: z.number().int() })) }, ...errors },
});
orderApp.openapi(listOrders, async (c) => {
  const q = c.req.valid("query");
  const where = ["j.order_status IS NOT NULL"];
  const values: unknown[] = [];
  if (q.search) { where.push("(j.identifier LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR j.request_description LIKE ?)"); values.push(...Array(4).fill(`%${q.search}%`)); }
  if (q.status) { where.push("j.order_status = ?"); values.push(q.status); }
  if (q.service_area_id) { where.push("j.service_area_id = ?"); values.push(q.service_area_id); }
  if (q.service_type_id) { where.push("j.service_type_id = ?"); values.push(q.service_type_id); }
  if (q.provider_id) { where.push("j.provider_id = ?"); values.push(q.provider_id); }
  if (q.date_from) { where.push("COALESCE(NULLIF(j.preferred_date, ''), j.scheduled_date) >= ?"); values.push(q.date_from); }
  if (q.date_to) { where.push("COALESCE(NULLIF(j.preferred_date, ''), j.scheduled_date) <= ?"); values.push(q.date_to); }
  const clause = ` WHERE ${where.join(" AND ")}`;
  const count = await get<{ total: number }>(`SELECT COUNT(*) AS total FROM jobs j JOIN customers c ON c.id = j.customer_id${clause}`, values);
  const orders = await query<z.infer<typeof orderSchema>>(
    `${selectOrder}${clause} ORDER BY COALESCE(NULLIF(j.preferred_date, ''), j.scheduled_date) DESC, j.created_at DESC LIMIT ? OFFSET ?`,
    [...values, q.limit, (q.page - 1) * q.limit],
  );
  return c.json({ orders, total: count?.total ?? 0 }, 200);
});

const getOrder = createRoute({
  method: "get", path: "/api/orders/{id}", request: { params },
  responses: { 200: { description: "AHLI order and status history", content: json(z.object({ order: orderSchema, status_history: z.array(statusHistorySchema) })) }, ...errors },
});
orderApp.openapi(getOrder, async (c) => {
  const { id: orderId } = c.req.valid("param");
  const order = await get<z.infer<typeof orderSchema>>(`${selectOrder} WHERE j.id = ? AND j.order_status IS NOT NULL`, [orderId]);
  if (!order) return c.json({ error: "Order not found" }, 404);
  const statusHistory = await query<z.infer<typeof statusHistorySchema>>(
    "SELECT * FROM job_status_history WHERE job_id = ? ORDER BY changed_at ASC, rowid ASC", [orderId],
  );
  return c.json({ order, status_history: statusHistory }, 200);
});

async function validateReferences(data: { customer_id?: string; service_type_id?: string; service_area_id?: string; provider_id?: string | null }) {
  if (data.customer_id && !await get("SELECT id FROM customers WHERE id = ?", [data.customer_id])) return "Customer not found";
  if (data.service_type_id && !await get("SELECT id FROM service_types WHERE id = ?", [data.service_type_id])) return "Service type not found";
  if (data.service_area_id && !await get("SELECT id FROM service_areas WHERE id = ? AND is_active = 1", [data.service_area_id])) return "Active service area not found";
  if (data.provider_id) {
    if (!data.service_area_id || !data.service_type_id) return "A provider can be assigned only after selecting a service area and service type";
    const qualified = await get(
      `SELECT p.id FROM providers p
       JOIN provider_service_areas psa ON psa.provider_id = p.id AND psa.service_area_id = ? AND psa.is_active = 1
       JOIN provider_service_types pst ON pst.provider_id = p.id AND pst.service_type_id = ? AND pst.is_active = 1
       WHERE p.id = ? AND p.status = 'active'`, [data.service_area_id, data.service_type_id, data.provider_id],
    );
    if (!qualified) return "Provider must be active, cover this area, and offer this service type";
  }
  return null;
}

const providerOptions = createRoute({
  method: "get", path: "/api/order-provider-options",
  request: { query: z.object({ service_area_id: id, service_type_id: id }) },
  responses: { 200: { description: "Providers qualified for area and service", content: json(z.object({ providers: z.array(z.object({ id, display_name: z.string(), phone: z.string() })) })) }, ...errors },
});
orderApp.openapi(providerOptions, async (c) => {
  const { service_area_id: areaId, service_type_id: serviceTypeId } = c.req.valid("query");
  const providers = await query<{ id: string; display_name: string; phone: string }>(
    `SELECT p.id, p.display_name, p.phone FROM providers p
     JOIN provider_service_areas psa ON psa.provider_id = p.id AND psa.service_area_id = ? AND psa.is_active = 1
     JOIN provider_service_types pst ON pst.provider_id = p.id AND pst.service_type_id = ? AND pst.is_active = 1
     WHERE p.status = 'active' ORDER BY p.display_name, p.id`, [areaId, serviceTypeId],
  );
  return c.json({ providers }, 200);
});

const createOrder = createRoute({
  method: "post", path: "/api/orders", request: { body: { content: json(orderFields.strict()) } },
  responses: { 201: { description: "Order created", content: json(orderSchema) }, ...errors },
});
orderApp.openapi(createOrder, async (c) => {
  const data = c.req.valid("json");
  const referenceError = await validateReferences(data);
  if (referenceError) return c.json({ error: referenceError }, 400);
  const identifierRow = await get<{ value: string }>(
    "INSERT INTO _meta (key, value) VALUES ('job_counter', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1 RETURNING value",
  );
  const prefix = (await get<{ value: string }>("SELECT value FROM _meta WHERE key = 'identifier_prefix'"))?.value || "JOB";
  const identifier = `${prefix}-${String(Number(identifierRow?.value ?? 1)).padStart(5, "0")}`;
  const scheduledDate = data.preferred_date || new Date().toISOString().slice(0, 10);
  const customer = await get<{ phone: string }>("SELECT phone FROM customers WHERE id = ?", [data.customer_id]);
  if (!c.env.DB) return c.json({ error: "Database batch support is required to create an order with its initial history" }, 503);
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO jobs
      (identifier, customer_id, provider_id, service_type_id, service_area_id, status, order_status, priority,
       scheduled_date, scheduled_time, preferred_date, request_description, address, contact_phone, notes, internal_notes)
      VALUES (?, ?, ?, ?, ?, 'scheduled', 'new', ?, ?, ?, ?, ?, ?, ?, '', ?)`)
      .bind(identifier, data.customer_id, data.provider_id, data.service_type_id, data.service_area_id, data.priority,
        scheduledDate, data.scheduled_time, data.preferred_date, data.request_description, data.address,
        data.contact_phone || customer?.phone || "", data.internal_notes),
    c.env.DB.prepare("INSERT INTO job_status_history(job_id, previous_status, new_status, changed_by, note) SELECT id, NULL, 'new', ?, 'إنشاء الطلب' FROM jobs WHERE identifier = ?")
      .bind(changedBy(c), identifier),
  ]);
  const order = await get<z.infer<typeof orderSchema>>(`${selectOrder} WHERE j.identifier = ?`, [identifier]);
  return c.json(order!, 201);
});

const updateOrderBody = z.object({
  customer_id: id.optional(), service_type_id: id.optional(), service_area_id: id.optional(),
  request_description: z.string().trim().min(1).max(4000).optional(),
  address: z.string().trim().min(1).max(1000).optional(), contact_phone: z.string().trim().min(1).max(100).optional(),
  priority: priority.optional(), preferred_date: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal("")]).nullable().optional(),
  provider_id: id.nullable().optional(), internal_notes: z.string().trim().max(5000).optional(),
  scheduled_time: z.string().regex(/^\d{2}:\d{2}$/).optional(), order_status: orderStatus.optional(), status_note: z.string().trim().max(2000).optional(),
}).strict();
const transitionMap: Record<(typeof orderStatuses)[number], readonly (typeof orderStatuses)[number][]> = {
  new: ["in_review", "cancelled"],
  in_review: ["new", "awaiting_provider", "cancelled"],
  awaiting_provider: ["in_review", "confirmed", "cancelled"],
  confirmed: ["awaiting_provider", "in_progress", "cancelled"],
  in_progress: ["completed", "cancelled"],
  completed: [], cancelled: [],
};
const legacyStatus: Record<(typeof orderStatuses)[number], string> = {
  new: "scheduled", in_review: "scheduled", awaiting_provider: "scheduled", confirmed: "confirmed",
  in_progress: "in_progress", completed: "completed", cancelled: "cancelled",
};
const updateOrder = createRoute({
  method: "put", path: "/api/orders/{id}", request: { params, body: { content: json(updateOrderBody) } },
  responses: { 200: { description: "Order updated", content: json(z.object({ ok: z.boolean() })) }, ...errors },
});
orderApp.openapi(updateOrder, async (c) => {
  const { id: orderId } = c.req.valid("param");
  const data = c.req.valid("json");
  const existing = await get<Record<string, unknown> & { order_status: string }>("SELECT * FROM jobs WHERE id = ? AND order_status IS NOT NULL", [orderId]);
  if (!existing) return c.json({ error: "Order not found" }, 404);
  const next = {
    customer_id: data.customer_id ?? String(existing.customer_id),
    service_type_id: data.service_type_id ?? String(existing.service_type_id),
    service_area_id: data.service_area_id ?? String(existing.service_area_id),
    provider_id: data.provider_id === undefined ? existing.provider_id as string | null : data.provider_id,
  };
  const referenceError = await validateReferences(next);
  if (referenceError) return c.json({ error: referenceError }, 400);
  const previousStatus = existing.order_status as (typeof orderStatuses)[number];
  const nextStatus = data.order_status ?? previousStatus;
  if (nextStatus !== previousStatus && !transitionMap[previousStatus].includes(nextStatus)) {
    return c.json({ error: `Cannot change order status from ${previousStatus} to ${nextStatus}` }, 400);
  }
  const updates: Record<string, unknown> = { ...data };
  delete updates.status_note;
  if (data.preferred_date !== undefined) {
    updates.preferred_date = data.preferred_date ?? "";
    if (data.preferred_date) updates.scheduled_date = data.preferred_date;
  }
  if (data.order_status) updates.status = legacyStatus[data.order_status];
  const entries = Object.entries(updates).filter(([key, value]) => value !== undefined && key !== "order_status");
  if (!c.env.DB) return c.json({ error: "Database batch support is required to update orders and preserve status history" }, 503);
  const statements = [];
  if (entries.length || data.order_status) {
    const sets = entries.map(([key]) => `${key} = ?`);
    const values = entries.map(([, value]) => value);
    if (data.order_status) { sets.push("order_status = ?"); values.push(data.order_status); }
    sets.push("updated_at = datetime('now')");
    statements.push(c.env.DB.prepare(`UPDATE jobs SET ${sets.join(", ")} WHERE id = ?`).bind(...values, orderId));
  }
  if (nextStatus !== previousStatus) {
    statements.push(c.env.DB.prepare(
      "INSERT INTO job_status_history(job_id, previous_status, new_status, changed_by, note) VALUES (?, ?, ?, ?, ?)",
    ).bind(orderId, previousStatus, nextStatus, changedBy(c), data.status_note ?? ""));
  }
  if (statements.length) await c.env.DB.batch(statements);
  return c.json({ ok: true }, 200);
});
