import { OpenAPIHono, createRoute, z } from "@clawnify/app";
import type { DBEnv } from "@clawnify/db";
import type { Context } from "hono";
import { requireAccessRole, type AccessBindings, type AhliRole, type AuthenticationResult } from "./auth.js";

type Env = { Bindings: DBEnv & AccessBindings };
type AccountRow = {
  id: string; job_id: string; provider_id: string; final_price_cents: number;
  commission_rate_basis_points: number; commission_cents: number; provider_due_cents: number;
  currency: "USD"; approved_at: string; approved_by: string; updated_at: string; updated_by: string; version: number;
};
type SettingsRow = { default_commission_rate_basis_points: number; updated_at: string; updated_by: string; version: number };

export function calculateFinancialAmounts(finalPriceCents: number, commissionRateBasisPoints: number) {
  if (!Number.isSafeInteger(finalPriceCents) || finalPriceCents < 0) throw new Error("Final price must be a non-negative safe integer in cents");
  if (!Number.isInteger(commissionRateBasisPoints) || commissionRateBasisPoints < 0 || commissionRateBasisPoints > 10000) throw new Error("Commission rate must be between 0 and 10000 basis points");
  const price = BigInt(finalPriceCents);
  const rate = BigInt(commissionRateBasisPoints);
  const commission = (price * rate + 5000n) / 10000n;
  const commissionCents = Number(commission);
  return { commission_cents: commissionCents, provider_due_cents: finalPriceCents - commissionCents };
}

function json<T extends z.ZodTypeAny>(schema: T) { return { "application/json": { schema } }; }
const id = z.string().uuid();
const settingsSchema = z.object({
  default_commission_rate_basis_points: z.number().int().min(0).max(10000),
  updated_at: z.string(), updated_by: z.string(), version: z.number().int(),
});
const settingsBody = z.object({ default_commission_rate_basis_points: z.number().int().min(0).max(10000) }).strict();
const priceCents = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const commissionRate = z.number().int().min(0).max(10000);
const accountSchema = z.object({
  id, job_id: id, identifier: z.string(), provider_id: id, provider_name: z.string(), customer_name: z.string(),
  final_price_cents: priceCents, commission_rate_basis_points: commissionRate, commission_cents: priceCents,
  provider_due_cents: priceCents, currency: z.literal("USD"), approved_at: z.string(), approved_by: z.string(),
  updated_at: z.string(), updated_by: z.string(), version: z.number().int(),
});
const adjustmentSchema = z.object({
  id, job_financial_id: id, previous_final_price_cents: priceCents.nullable(), new_final_price_cents: priceCents,
  previous_commission_rate_basis_points: commissionRate.nullable(), new_commission_rate_basis_points: commissionRate,
  previous_commission_cents: priceCents.nullable(), new_commission_cents: priceCents,
  previous_provider_due_cents: priceCents.nullable(), new_provider_due_cents: priceCents, currency: z.literal("USD"),
  changed_at: z.string(), changed_by: z.string(), reason: z.string(),
});
const adjustmentBody = z.object({ final_price_cents: priceCents.optional(), commission_rate_basis_points: commissionRate.optional(), reason: z.string().trim().max(1000).default("") })
  .strict().refine((value) => value.final_price_cents !== undefined || value.commission_rate_basis_points !== undefined, "At least one financial value must change");
const settingsHistorySchema = z.object({
  id, previous_commission_rate_basis_points: commissionRate, new_commission_rate_basis_points: commissionRate,
  changed_at: z.string(), changed_by: z.string(),
});
const validDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const dateFilterFields = { date_from: validDate.optional(), date_to: validDate.optional(), provider_id: id.optional() };
const dateFilters = z.object(dateFilterFields)
  .refine((value) => !value.date_from || !value.date_to || value.date_from <= value.date_to, "date_from must not be after date_to");
const accountSelect = `SELECT f.*, j.identifier, c.name AS customer_name, p.display_name AS provider_name
  FROM job_financials f JOIN jobs j ON j.id = f.job_id JOIN customers c ON c.id = j.customer_id
  JOIN providers p ON p.id = f.provider_id`;

export function createFinanceApp(accessFetcher: typeof fetch = fetch) {
  const app = new OpenAPIHono<Env>({ defaultHook: (result, c) => {
    if (!result.success) return c.json({ error: result.error.issues.map((issue) => issue.message).join("; ") }, 400);
  } });

  async function authorize(c: Context<Env>, roles: readonly AhliRole[]): Promise<AuthenticationResult> {
    return requireAccessRole(c.req.raw, c.env, roles, accessFetcher);
  }

  app.openapi(createRoute({
    method: "get", path: "/api/finance/settings", responses: {
      200: { description: "AHLI commission settings", content: json(settingsSchema) },
      401: { description: "Authentication required", content: json(z.object({ error: z.string() })) },
      403: { description: "Role not allowed", content: json(z.object({ error: z.string() })) },
      503: { description: "Access or database unavailable", content: json(z.object({ error: z.string() })) },
    },
  }), async (c) => {
    const auth = await authorize(c, ["Admin", "Operations"]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    if (!c.env.DB) return c.json({ error: "Database unavailable" }, 503);
    const settings = await c.env.DB.prepare("SELECT default_commission_rate_basis_points, updated_at, updated_by, version FROM ahli_financial_settings WHERE id = 1").first<SettingsRow>();
    if (!settings) return c.json({ error: "Financial settings migration is required" }, 503);
    return c.json(settings, 200);
  });

  app.openapi(createRoute({
    method: "put", path: "/api/finance/settings", request: { body: { content: json(settingsBody) } },
    responses: {
      200: { description: "Commission settings updated", content: json(settingsSchema) },
      400: { description: "Invalid rate", content: json(z.object({ error: z.string() })) },
      401: { description: "Authentication required", content: json(z.object({ error: z.string() })) },
      403: { description: "Admin only", content: json(z.object({ error: z.string() })) },
      409: { description: "Concurrent settings update", content: json(z.object({ error: z.string() })) },
      503: { description: "Access or database unavailable", content: json(z.object({ error: z.string() })) },
    },
  }), async (c) => {
    const auth = await authorize(c, ["Admin"]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    if (!c.env.DB) return c.json({ error: "Database unavailable" }, 503);
    const data = c.req.valid("json");
    const current = await c.env.DB.prepare("SELECT default_commission_rate_basis_points, updated_at, updated_by, version FROM ahli_financial_settings WHERE id = 1").first<SettingsRow>();
    if (!current) return c.json({ error: "Financial settings migration is required" }, 503);
    if (current.default_commission_rate_basis_points === data.default_commission_rate_basis_points) return c.json(current, 200);
    const changeId = crypto.randomUUID();
    const changedAt = new Date().toISOString();
    const batch = await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE ahli_financial_settings SET default_commission_rate_basis_points = ?, updated_at = ?, updated_by = ?, change_token = ?, version = version + 1
        WHERE id = 1 AND version = ?`).bind(data.default_commission_rate_basis_points, changedAt, auth.identity.email, changeId, current.version),
      c.env.DB.prepare(`INSERT INTO financial_settings_history(id, previous_commission_rate_basis_points, new_commission_rate_basis_points, changed_at, changed_by)
        SELECT ?, ?, ?, ?, ? FROM ahli_financial_settings WHERE id = 1 AND version = ? AND change_token = ?`)
        .bind(changeId, current.default_commission_rate_basis_points, data.default_commission_rate_basis_points, changedAt, auth.identity.email, current.version + 1, changeId),
    ]);
    if ((batch[0]?.meta?.changes ?? 0) !== 1) return c.json({ error: "Commission settings changed concurrently; reload and retry" }, 409);
    const updated = await c.env.DB.prepare("SELECT default_commission_rate_basis_points, updated_at, updated_by, version FROM ahli_financial_settings WHERE id = 1").first<SettingsRow>();
    return c.json(updated!, 200);
  });

  app.openapi(createRoute({
    method: "get", path: "/api/finance/settings/history", responses: {
      200: { description: "Commission setting history", content: json(z.object({ history: z.array(settingsHistorySchema) })) },
      401: { description: "Authentication required", content: json(z.object({ error: z.string() })) },
      403: { description: "Role not allowed", content: json(z.object({ error: z.string() })) },
      503: { description: "Database unavailable", content: json(z.object({ error: z.string() })) },
    },
  }), async (c) => {
    const auth = await authorize(c, ["Admin", "Operations"]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    if (!c.env.DB) return c.json({ error: "Database unavailable" }, 503);
    const history = await c.env.DB.prepare("SELECT id, previous_commission_rate_basis_points, new_commission_rate_basis_points, changed_at, changed_by FROM financial_settings_history ORDER BY changed_at DESC, id DESC LIMIT 200").all();
    return c.json({ history: history.results }, 200);
  });

  app.openapi(createRoute({
    method: "post", path: "/api/orders/{id}/financials", request: {
      params: z.object({ id }), body: { content: json(z.object({ final_price_cents: priceCents, reason: z.string().trim().max(1000).default("") }).strict()) },
    }, responses: {
      201: { description: "Financial calculation approved", content: json(accountSchema) },
      400: { description: "Order is incomplete or has no provider", content: json(z.object({ error: z.string() })) },
      401: { description: "Authentication required", content: json(z.object({ error: z.string() })) },
      403: { description: "Role not allowed", content: json(z.object({ error: z.string() })) },
      404: { description: "Order not found", content: json(z.object({ error: z.string() })) },
      409: { description: "Financial account already exists", content: json(z.object({ error: z.string() })) },
      503: { description: "Database unavailable", content: json(z.object({ error: z.string() })) },
    },
  }), async (c) => {
    const auth = await authorize(c, ["Admin", "Operations"]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    if (!c.env.DB) return c.json({ error: "Database unavailable" }, 503);
    const { id: jobId } = c.req.valid("param");
    const data = c.req.valid("json");
    const job = await c.env.DB.prepare("SELECT id, order_status, provider_id FROM jobs WHERE id = ? AND order_status IS NOT NULL").bind(jobId).first<{ id: string; order_status: string; provider_id: string | null }>();
    if (!job) return c.json({ error: "Order not found" }, 404);
    if (job.order_status !== "completed") return c.json({ error: "Financial accounts can only be approved for completed orders" }, 400);
    if (!job.provider_id) return c.json({ error: "Assign a provider before approving the financial account" }, 400);
    const existing = await c.env.DB.prepare("SELECT id FROM job_financials WHERE job_id = ?").bind(jobId).first<{ id: string }>();
    if (existing) return c.json({ error: "This order already has an approved financial account" }, 409);
    const settings = await c.env.DB.prepare("SELECT default_commission_rate_basis_points FROM ahli_financial_settings WHERE id = 1").first<{ default_commission_rate_basis_points: number }>();
    if (!settings) return c.json({ error: "Financial settings migration is required" }, 503);
    const rate = settings.default_commission_rate_basis_points;
    const amounts = calculateFinancialAmounts(data.final_price_cents, rate);
    const accountId = crypto.randomUUID();
    const adjustmentId = crypto.randomUUID();
    const now = new Date().toISOString();
    const reason = data.reason || "اعتماد الحساب المالي الأولي";
    try {
      const batch = await c.env.DB.batch([
        c.env.DB.prepare(`INSERT INTO job_financials
          (id, job_id, provider_id, final_price_cents, commission_rate_basis_points, commission_cents, provider_due_cents, currency, approved_at, approved_by, updated_at, updated_by)
          SELECT ?, j.id, j.provider_id, ?, ?, ?, ?, 'USD', ?, ?, ?, ? FROM jobs j
          WHERE j.id = ? AND j.order_status = 'completed' AND j.provider_id IS NOT NULL`)
          .bind(accountId, data.final_price_cents, rate, amounts.commission_cents, amounts.provider_due_cents, now, auth.identity.email, now, auth.identity.email, jobId),
        c.env.DB.prepare(`INSERT INTO financial_adjustments
          (id, job_financial_id, previous_final_price_cents, new_final_price_cents, previous_commission_rate_basis_points, new_commission_rate_basis_points,
           previous_commission_cents, new_commission_cents, previous_provider_due_cents, new_provider_due_cents, currency, changed_at, changed_by, reason)
          SELECT ?, id, NULL, ?, NULL, ?, NULL, ?, NULL, ?, 'USD', ?, ?, ? FROM job_financials WHERE id = ?`)
          .bind(adjustmentId, data.final_price_cents, rate, amounts.commission_cents, amounts.provider_due_cents, now, auth.identity.email, reason, accountId),
      ]);
      if ((batch[0]?.meta?.changes ?? 0) !== 1) return c.json({ error: "Order changed before financial approval; reload and retry" }, 409);
    } catch (error) {
      if (/unique|constraint/i.test(String(error))) return c.json({ error: "This order already has an approved financial account" }, 409);
      throw error;
    }
    const account = await c.env.DB.prepare(`${accountSelect} WHERE f.id = ?`).bind(accountId).first();
    return c.json(account!, 201);
  });

  app.openapi(createRoute({
    method: "put", path: "/api/orders/{id}/financials", request: { params: z.object({ id }), body: { content: json(adjustmentBody) } },
    responses: {
      200: { description: "Financial account updated and adjustment logged", content: json(accountSchema) },
      400: { description: "Invalid adjustment", content: json(z.object({ error: z.string() })) },
      401: { description: "Authentication required", content: json(z.object({ error: z.string() })) },
      403: { description: "Role not allowed", content: json(z.object({ error: z.string() })) },
      404: { description: "Financial account not found", content: json(z.object({ error: z.string() })) },
      409: { description: "Concurrent financial update", content: json(z.object({ error: z.string() })) },
      500: { description: "Financial adjustment failed atomically", content: json(z.object({ error: z.string() })) },
      503: { description: "Database unavailable", content: json(z.object({ error: z.string() })) },
    },
  }), async (c) => {
    const auth = await authorize(c, ["Admin", "Operations"]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    if (!c.env.DB) return c.json({ error: "Database unavailable" }, 503);
    const { id: jobId } = c.req.valid("param");
    const data = c.req.valid("json");
    if (auth.identity.role === "Operations" && data.commission_rate_basis_points !== undefined) {
      return c.json({ error: "Only Admin can change an order commission rate" }, 403);
    }
    const current = await c.env.DB.prepare("SELECT * FROM job_financials WHERE job_id = ?").bind(jobId).first<AccountRow>();
    if (!current) return c.json({ error: "Financial account not found" }, 404);
    const finalPrice = data.final_price_cents ?? current.final_price_cents;
    const rate = data.commission_rate_basis_points ?? current.commission_rate_basis_points;
    const amounts = calculateFinancialAmounts(finalPrice, rate);
    const adjustmentId = crypto.randomUUID();
    const now = new Date().toISOString();
    let batch;
    try {
      batch = await c.env.DB.batch([
        c.env.DB.prepare(`INSERT INTO financial_adjustments
          (id, job_financial_id, previous_final_price_cents, new_final_price_cents, previous_commission_rate_basis_points, new_commission_rate_basis_points,
           previous_commission_cents, new_commission_cents, previous_provider_due_cents, new_provider_due_cents, currency, changed_at, changed_by, reason)
          SELECT ?, id, final_price_cents, ?, commission_rate_basis_points, ?, commission_cents, ?, provider_due_cents, ?, currency, ?, ?, ?
          FROM job_financials WHERE id = ? AND version = ?`)
          .bind(adjustmentId, finalPrice, rate, amounts.commission_cents, amounts.provider_due_cents, now, auth.identity.email, data.reason, current.id, current.version),
        c.env.DB.prepare(`UPDATE job_financials SET final_price_cents = ?, commission_rate_basis_points = ?, commission_cents = ?, provider_due_cents = ?, updated_at = ?, updated_by = ?, version = version + 1
          WHERE id = ? AND version = ?`)
          .bind(finalPrice, rate, amounts.commission_cents, amounts.provider_due_cents, now, auth.identity.email, current.id, current.version),
      ]);
    } catch {
      return c.json({ error: "Financial adjustment failed; no changes were saved" }, 500);
    }
    if ((batch[1]?.meta?.changes ?? 0) !== 1) return c.json({ error: "Financial account changed concurrently; reload and retry" }, 409);
    const updated = await c.env.DB.prepare(`${accountSelect} WHERE f.id = ?`).bind(current.id).first();
    return c.json(updated!, 200);
  });

  app.openapi(createRoute({
    method: "get", path: "/api/orders/{id}/financials", request: { params: z.object({ id }) }, responses: {
      200: { description: "Order financial account and adjustment history", content: json(z.object({ account: accountSchema, adjustments: z.array(adjustmentSchema) })) },
      401: { description: "Authentication required", content: json(z.object({ error: z.string() })) },
      403: { description: "Role not allowed", content: json(z.object({ error: z.string() })) },
      404: { description: "Financial account not found", content: json(z.object({ error: z.string() })) },
      503: { description: "Database unavailable", content: json(z.object({ error: z.string() })) },
    },
  }), async (c) => {
    const auth = await authorize(c, ["Admin", "Operations"]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    if (!c.env.DB) return c.json({ error: "Database unavailable" }, 503);
    const { id: jobId } = c.req.valid("param");
    const account = await c.env.DB.prepare(`${accountSelect} WHERE f.job_id = ?`).bind(jobId).first();
    if (!account) return c.json({ error: "Financial account not found" }, 404);
    const adjustments = await c.env.DB.prepare("SELECT * FROM financial_adjustments WHERE job_financial_id = ? ORDER BY changed_at, id").bind((account as { id: string }).id).all();
    return c.json({ account, adjustments: adjustments.results }, 200);
  });

  app.openapi(createRoute({
    method: "get", path: "/api/finance/orders", request: { query: z.object({ ...dateFilterFields, search: z.string().trim().max(200).default(""), page: z.coerce.number().int().positive().default(1), limit: z.coerce.number().int().min(1).max(100).default(50) })
      .refine((value) => !value.date_from || !value.date_to || value.date_from <= value.date_to, "date_from must not be after date_to") },
    responses: {
      200: { description: "Financial accounts", content: json(z.object({ accounts: z.array(accountSchema), total: z.number().int() })) },
      400: { description: "Invalid filters", content: json(z.object({ error: z.string() })) },
      401: { description: "Authentication required", content: json(z.object({ error: z.string() })) },
      403: { description: "Role not allowed", content: json(z.object({ error: z.string() })) },
      503: { description: "Database unavailable", content: json(z.object({ error: z.string() })) },
    },
  }), async (c) => {
    const auth = await authorize(c, ["Admin", "Operations"]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    if (!c.env.DB) return c.json({ error: "Database unavailable" }, 503);
    const filters = c.req.valid("query");
    const clauses = ["1 = 1"];
    const values: unknown[] = [];
    if (filters.date_from) { clauses.push("date(f.approved_at) >= date(?)"); values.push(filters.date_from); }
    if (filters.date_to) { clauses.push("date(f.approved_at) <= date(?)"); values.push(filters.date_to); }
    if (filters.provider_id) { clauses.push("f.provider_id = ?"); values.push(filters.provider_id); }
    if (filters.search) {
      clauses.push("(j.identifier LIKE ? OR c.name LIKE ? OR p.display_name LIKE ?)");
      values.push(...Array(3).fill(`%${filters.search}%`));
    }
    const where = clauses.join(" AND ");
    const total = await c.env.DB.prepare(`SELECT COUNT(*) AS total FROM job_financials f JOIN jobs j ON j.id = f.job_id
      JOIN customers c ON c.id = j.customer_id JOIN providers p ON p.id = f.provider_id WHERE ${where}`).bind(...values).first<{ total: number }>();
    const results = await c.env.DB.prepare(`${accountSelect} WHERE ${where} ORDER BY f.approved_at DESC, f.id DESC LIMIT ? OFFSET ?`)
      .bind(...values, filters.limit, (filters.page - 1) * filters.limit).all();
    return c.json({ accounts: results.results, total: total?.total ?? 0 }, 200);
  });

  const eligibleOrderSchema = z.object({
    id, identifier: z.string(), provider_id: id, provider_name: z.string(), customer_name: z.string(),
    request_description: z.string(), preferred_date: z.string(), scheduled_date: z.string(), updated_at: z.string(),
  });
  const eligibleFilters = z.object({ ...dateFilterFields, search: z.string().trim().max(200).default(""),
    page: z.coerce.number().int().positive().default(1), limit: z.coerce.number().int().min(1).max(100).default(25) })
    .refine((value) => !value.date_from || !value.date_to || value.date_from <= value.date_to, "date_from must not be after date_to");
  app.openapi(createRoute({
    method: "get", path: "/api/finance/eligible-orders", request: { query: eligibleFilters }, responses: {
      200: { description: "Completed orders without financial accounts", content: json(z.object({ orders: z.array(eligibleOrderSchema), total: z.number().int() })) },
      400: { description: "Invalid filters", content: json(z.object({ error: z.string() })) },
      401: { description: "Authentication required", content: json(z.object({ error: z.string() })) },
      403: { description: "Role not allowed", content: json(z.object({ error: z.string() })) },
      503: { description: "Database unavailable", content: json(z.object({ error: z.string() })) },
    },
  }), async (c) => {
    const auth = await authorize(c, ["Admin", "Operations"]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    if (!c.env.DB) return c.json({ error: "Database unavailable" }, 503);
    const filters = c.req.valid("query");
    const clauses = ["j.order_status = 'completed'", "j.provider_id IS NOT NULL", "NOT EXISTS (SELECT 1 FROM job_financials f WHERE f.job_id = j.id)"];
    const values: unknown[] = [];
    const serviceDate = "COALESCE(NULLIF(j.preferred_date, ''), j.scheduled_date)";
    if (filters.date_from) { clauses.push(`date(${serviceDate}) >= date(?)`); values.push(filters.date_from); }
    if (filters.date_to) { clauses.push(`date(${serviceDate}) <= date(?)`); values.push(filters.date_to); }
    if (filters.provider_id) { clauses.push("j.provider_id = ?"); values.push(filters.provider_id); }
    if (filters.search) { clauses.push("(j.identifier LIKE ? OR c.name LIKE ? OR p.display_name LIKE ? OR j.request_description LIKE ?)"); values.push(...Array(4).fill(`%${filters.search}%`)); }
    const where = clauses.join(" AND ");
    const total = await c.env.DB.prepare(`SELECT COUNT(*) AS total FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN providers p ON p.id = j.provider_id WHERE ${where}`)
      .bind(...values).first<{ total: number }>();
    const orders = await c.env.DB.prepare(`SELECT j.id, j.identifier, j.provider_id, p.display_name AS provider_name, c.name AS customer_name,
      j.request_description, j.preferred_date, j.scheduled_date, j.updated_at
      FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN providers p ON p.id = j.provider_id
      WHERE ${where} ORDER BY j.updated_at DESC, j.id LIMIT ? OFFSET ?`)
      .bind(...values, filters.limit, (filters.page - 1) * filters.limit).all();
    return c.json({ orders: orders.results, total: total?.total ?? 0 }, 200);
  });

  app.openapi(createRoute({
    method: "get", path: "/api/finance/summary", request: { query: dateFilters }, responses: {
      200: { description: "Financial totals", content: json(z.object({ total_final_price_cents: priceCents, total_commission_cents: priceCents, total_provider_due_cents: priceCents, accounted_orders: z.number().int(), currency: z.literal("USD") })) },
      400: { description: "Invalid filters", content: json(z.object({ error: z.string() })) },
      401: { description: "Authentication required", content: json(z.object({ error: z.string() })) },
      403: { description: "Role not allowed", content: json(z.object({ error: z.string() })) },
      503: { description: "Database unavailable", content: json(z.object({ error: z.string() })) },
    },
  }), async (c) => {
    const auth = await authorize(c, ["Admin", "Operations"]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    if (!c.env.DB) return c.json({ error: "Database unavailable" }, 503);
    const filters = c.req.valid("query");
    const clauses = ["1 = 1"];
    const values: unknown[] = [];
    if (filters.date_from) { clauses.push("date(approved_at) >= date(?)"); values.push(filters.date_from); }
    if (filters.date_to) { clauses.push("date(approved_at) <= date(?)"); values.push(filters.date_to); }
    if (filters.provider_id) { clauses.push("provider_id = ?"); values.push(filters.provider_id); }
    const summary = await c.env.DB.prepare(`SELECT COALESCE(SUM(final_price_cents), 0) AS total_final_price_cents,
      COALESCE(SUM(commission_cents), 0) AS total_commission_cents, COALESCE(SUM(provider_due_cents), 0) AS total_provider_due_cents,
      COUNT(*) AS accounted_orders FROM job_financials WHERE ${clauses.join(" AND ")}`).bind(...values).first();
    return c.json({ ...summary, currency: "USD" }, 200);
  });

  return app;
}

export const financeApp = createFinanceApp();
