import { OpenAPIHono, createRoute, z } from "@clawnify/app";
import type { DBEnv } from "@clawnify/db";
import { requireAccessRole, type AccessBindings, type AccessIdentity } from "./auth.js";
import { query, get, run } from "./db.js";

type Env = { Bindings: DBEnv & AccessBindings; Variables: { ahliIdentity: AccessIdentity } };

export const providerApp = new OpenAPIHono<Env>({
  defaultHook: (result, c) => {
    if (!result.success) return c.json({ error: result.error.issues.map((issue) => issue.message).join("; ") }, 400);
  },
});

for (const path of ["/api/providers", "/api/providers/*", "/api/service-areas", "/api/service-areas/*", "/api/order-provider-options"]) {
  providerApp.use(path, async (c, next) => {
    const auth = await requireAccessRole(c.req.raw, c.env, ["Admin", "Operations"]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    c.set("ahliIdentity", auth.identity);
    await next();
  });
}

const id = z.string().uuid();
const idParam = z.object({ id });
const providerAreaParams = z.object({ id, areaId: id });
const providerServiceTypeParams = z.object({ id, serviceTypeId: id });
const json = <T extends z.ZodTypeAny>(schema: T) => ({ "application/json": { schema } });
const errorSchema = z.object({ error: z.string() });
const commonErrors = {
  400: { description: "Invalid data or relationship", content: json(errorSchema) },
  404: { description: "Record not found", content: json(errorSchema) },
};

const providerFields = z.object({
  provider_type: z.enum(["individual", "business"]),
  display_name: z.string().trim().min(1).max(200),
  legal_name: z.string().trim().max(200).default(""),
  phone: z.string().trim().max(100).default(""),
  email: z.union([z.literal(""), z.string().trim().email().max(254)]).default(""),
  address: z.string().trim().max(1000).default(""),
  status: z.enum(["pending", "active", "suspended", "inactive"]).default("pending"),
  notes: z.string().trim().max(5000).default(""),
});
const providerSchema = providerFields.extend({
  id,
  created_at: z.string(),
  updated_at: z.string(),
  service_area_count: z.number().int().optional(),
}).openapi("Provider");
const serviceAreaFields = z.object({
  name: z.string().trim().min(1).max(200),
  governorate: z.string().trim().min(1).max(200),
  parent_area_id: id.nullable().default(null),
  is_active: z.number().int().min(0).max(1).default(1),
});
const serviceAreaSchema = serviceAreaFields.extend({ id, created_at: z.string(), updated_at: z.string() }).openapi("ServiceArea");
const providerServiceTypeSchema = z.object({
  id, name: z.string(), is_active: z.number().int(), provider_active: z.number().int(),
}).openapi("ProviderServiceType");
const pagination = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  search: z.string().trim().max(200).default(""),
  status: z.enum(["pending", "active", "suspended", "inactive"]).optional(),
});

providerApp.openapi(createRoute({
  method: "get", path: "/api/providers", request: { query: pagination },
  responses: { 200: { description: "Providers", content: json(z.object({ providers: z.array(providerSchema), total: z.number().int() })) }, ...commonErrors },
}), async (c) => {
  const { page, limit, search, status } = c.req.valid("query");
  const conditions = ["(p.display_name LIKE ? OR p.legal_name LIKE ? OR p.phone LIKE ? OR p.email LIKE ?)"];
  const values: unknown[] = Array(4).fill(`%${search}%`);
  if (status) { conditions.push("p.status = ?"); values.push(status); }
  const where = ` WHERE ${conditions.join(" AND ")}`;
  const total = await get<{ n: number }>(`SELECT COUNT(*) AS n FROM providers p${where}`, values);
  const providers = await query<z.infer<typeof providerSchema>>(
    `SELECT p.*, COUNT(CASE WHEN psa.is_active = 1 AND sa.is_active = 1 THEN 1 END) AS service_area_count
     FROM providers p
     LEFT JOIN provider_service_areas psa ON psa.provider_id = p.id
     LEFT JOIN service_areas sa ON sa.id = psa.service_area_id
     ${where} GROUP BY p.id ORDER BY p.display_name, p.id LIMIT ? OFFSET ?`,
    [...values, limit, (page - 1) * limit],
  );
  return c.json({ providers, total: total!.n }, 200);
});

providerApp.openapi(createRoute({
  method: "post", path: "/api/providers", request: { body: { content: json(providerFields.strict()) } },
  responses: { 201: { description: "Provider created", content: json(providerSchema) }, ...commonErrors },
}), async (c) => {
  const data = c.req.valid("json");
  const provider = await get<z.infer<typeof providerSchema>>(
    `INSERT INTO providers (${Object.keys(data).join(", ")}) VALUES (${Object.keys(data).map(() => "?").join(", ")}) RETURNING *`,
    Object.values(data),
  );
  return c.json(provider!, 201);
});

providerApp.openapi(createRoute({
  method: "get", path: "/api/providers/{id}", request: { params: idParam },
  responses: { 200: { description: "Provider details", content: json(providerSchema) }, ...commonErrors },
}), async (c) => {
  const { id: providerId } = c.req.valid("param");
  const provider = await get<z.infer<typeof providerSchema>>(
    `SELECT p.*, COUNT(CASE WHEN psa.is_active = 1 AND sa.is_active = 1 THEN 1 END) AS service_area_count
     FROM providers p LEFT JOIN provider_service_areas psa ON psa.provider_id = p.id
     LEFT JOIN service_areas sa ON sa.id = psa.service_area_id WHERE p.id = ? GROUP BY p.id`, [providerId],
  );
  if (!provider) return c.json({ error: "Provider not found" }, 404);
  return c.json(provider, 200);
});

providerApp.openapi(createRoute({
  method: "put", path: "/api/providers/{id}", request: { params: idParam, body: { content: json(providerFields.partial().strict()) } },
  responses: { 200: { description: "Provider updated", content: json(providerSchema) }, ...commonErrors },
}), async (c) => {
  const { id: providerId } = c.req.valid("param");
  const data = c.req.valid("json");
  if (!await get("SELECT id FROM providers WHERE id = ?", [providerId])) return c.json({ error: "Provider not found" }, 404);
  const fields = Object.keys(data);
  if (fields.length) {
    await run(`UPDATE providers SET ${fields.map((field) => `${field} = ?`).join(", ")}, updated_at = datetime('now') WHERE id = ?`, [...Object.values(data), providerId]);
  }
  return c.json((await get<z.infer<typeof providerSchema>>(
    `SELECT p.*, COUNT(CASE WHEN psa.is_active = 1 AND sa.is_active = 1 THEN 1 END) AS service_area_count
     FROM providers p LEFT JOIN provider_service_areas psa ON psa.provider_id = p.id
     LEFT JOIN service_areas sa ON sa.id = psa.service_area_id WHERE p.id = ? GROUP BY p.id`, [providerId],
  ))!, 200);
});

providerApp.openapi(createRoute({
  method: "get", path: "/api/service-areas",
  request: { query: z.object({ search: z.string().trim().max(200).default(""), include_inactive: z.enum(["true", "false"]).default("false") }) },
  responses: { 200: { description: "Service areas", content: json(z.object({ service_areas: z.array(serviceAreaSchema) })) }, ...commonErrors },
}), async (c) => {
  const { search, include_inactive } = c.req.valid("query");
  const activeClause = include_inactive === "true" ? "" : " AND is_active = 1";
  const serviceAreas = await query<z.infer<typeof serviceAreaSchema>>(
    `SELECT * FROM service_areas WHERE (name LIKE ? OR governorate LIKE ?)${activeClause} ORDER BY governorate, name, id`,
    [`%${search}%`, `%${search}%`],
  );
  return c.json({ service_areas: serviceAreas }, 200);
});

providerApp.openapi(createRoute({
  method: "post", path: "/api/service-areas", request: { body: { content: json(serviceAreaFields.strict()) } },
  responses: {
    201: { description: "Service area created", content: json(serviceAreaSchema) },
    409: { description: "Duplicate service area", content: json(errorSchema) }, ...commonErrors,
  },
}), async (c) => {
  const data = c.req.valid("json");
  if (data.parent_area_id && !await get("SELECT id FROM service_areas WHERE id = ?", [data.parent_area_id])) return c.json({ error: "Parent area not found" }, 400);
  const duplicate = await get("SELECT id FROM service_areas WHERE governorate = ? AND name = ? AND parent_area_id IS ?", [data.governorate, data.name, data.parent_area_id]);
  if (duplicate) return c.json({ error: "This service area already exists under that parent" }, 409);
  const area = await get<z.infer<typeof serviceAreaSchema>>(
    `INSERT INTO service_areas (${Object.keys(data).join(", ")}) VALUES (${Object.keys(data).map(() => "?").join(", ")}) RETURNING *`,
    Object.values(data),
  );
  return c.json(area!, 201);
});

providerApp.openapi(createRoute({
  method: "put", path: "/api/service-areas/{id}",
  request: { params: idParam, body: { content: json(serviceAreaFields.partial().strict()) } },
  responses: { 200: { description: "Service area updated", content: json(serviceAreaSchema) }, ...commonErrors },
}), async (c) => {
  const { id: areaId } = c.req.valid("param");
  const data = c.req.valid("json");
  const current = await get<z.infer<typeof serviceAreaSchema>>("SELECT * FROM service_areas WHERE id = ?", [areaId]);
  if (!current) return c.json({ error: "Service area not found" }, 404);
  if (data.parent_area_id === areaId) return c.json({ error: "An area cannot be its own parent" }, 400);
  if (data.parent_area_id && !await get("SELECT id FROM service_areas WHERE id = ?", [data.parent_area_id])) return c.json({ error: "Parent area not found" }, 400);
  const next = { ...current, ...data };
  const duplicate = await get("SELECT id FROM service_areas WHERE id != ? AND governorate = ? AND name = ? AND parent_area_id IS ?", [areaId, next.governorate, next.name, next.parent_area_id]);
  if (duplicate) return c.json({ error: "This service area already exists under that parent" }, 400);
  const fields = Object.keys(data);
  if (fields.length) await run(`UPDATE service_areas SET ${fields.map((field) => `${field} = ?`).join(", ")}, updated_at = datetime('now') WHERE id = ?`, [...Object.values(data), areaId]);
  return c.json((await get<z.infer<typeof serviceAreaSchema>>("SELECT * FROM service_areas WHERE id = ?", [areaId]))!, 200);
});

providerApp.openapi(createRoute({
  method: "get", path: "/api/providers/{id}/service-areas", request: { params: idParam },
  responses: { 200: { description: "Provider service areas", content: json(z.object({ service_areas: z.array(serviceAreaSchema.extend({ provider_active: z.number().int() })) })) }, ...commonErrors },
}), async (c) => {
  const { id: providerId } = c.req.valid("param");
  if (!await get("SELECT id FROM providers WHERE id = ?", [providerId])) return c.json({ error: "Provider not found" }, 404);
  const serviceAreas = await query<z.infer<typeof serviceAreaSchema> & { provider_active: number }>(
    `SELECT sa.*, psa.is_active AS provider_active FROM provider_service_areas psa
     JOIN service_areas sa ON sa.id = psa.service_area_id WHERE psa.provider_id = ? ORDER BY sa.governorate, sa.name`, [providerId],
  );
  return c.json({ service_areas: serviceAreas }, 200);
});

providerApp.openapi(createRoute({
  method: "post", path: "/api/providers/{id}/service-areas",
  request: { params: idParam, body: { content: json(z.object({ service_area_id: id }).strict()) } },
  responses: { 200: { description: "Provider linked to service area", content: json(z.object({ ok: z.boolean() })) }, ...commonErrors },
}), async (c) => {
  const { id: providerId } = c.req.valid("param");
  const { service_area_id: areaId } = c.req.valid("json");
  if (!await get("SELECT id FROM providers WHERE id = ?", [providerId])) return c.json({ error: "Provider not found" }, 404);
  if (!await get("SELECT id FROM service_areas WHERE id = ? AND is_active = 1", [areaId])) return c.json({ error: "Active service area not found" }, 404);
  await run(
    `INSERT INTO provider_service_areas (provider_id, service_area_id, is_active) VALUES (?, ?, 1)
     ON CONFLICT(provider_id, service_area_id) DO UPDATE SET is_active = 1, updated_at = datetime('now')`,
    [providerId, areaId],
  );
  return c.json({ ok: true }, 200);
});

providerApp.openapi(createRoute({
  method: "put", path: "/api/providers/{id}/service-areas/{areaId}",
  request: { params: providerAreaParams, body: { content: json(z.object({ is_active: z.number().int().min(0).max(1) }).strict()) } },
  responses: { 200: { description: "Provider service area link updated", content: json(z.object({ ok: z.boolean() })) }, ...commonErrors },
}), async (c) => {
  const { id: providerId, areaId } = c.req.valid("param");
  const { is_active } = c.req.valid("json");
  const link = await get("SELECT provider_id FROM provider_service_areas WHERE provider_id = ? AND service_area_id = ?", [providerId, areaId]);
  if (!link) return c.json({ error: "Provider service area link not found" }, 404);
  await run("UPDATE provider_service_areas SET is_active = ?, updated_at = datetime('now') WHERE provider_id = ? AND service_area_id = ?", [is_active, providerId, areaId]);
  return c.json({ ok: true }, 200);
});

providerApp.openapi(createRoute({
  method: "get", path: "/api/providers/{id}/service-types", request: { params: idParam },
  responses: { 200: { description: "Provider service types", content: json(z.object({ service_types: z.array(providerServiceTypeSchema) })) }, ...commonErrors },
}), async (c) => {
  const { id: providerId } = c.req.valid("param");
  if (!await get("SELECT id FROM providers WHERE id = ?", [providerId])) return c.json({ error: "Provider not found" }, 404);
  const serviceTypes = await query<z.infer<typeof providerServiceTypeSchema>>(
    `SELECT st.id, st.name, 1 AS is_active, pst.is_active AS provider_active
     FROM provider_service_types pst JOIN service_types st ON st.id = pst.service_type_id
     WHERE pst.provider_id = ? ORDER BY st.name, st.id`, [providerId],
  );
  return c.json({ service_types: serviceTypes }, 200);
});

providerApp.openapi(createRoute({
  method: "post", path: "/api/providers/{id}/service-types",
  request: { params: idParam, body: { content: json(z.object({ service_type_id: id }).strict()) } },
  responses: { 200: { description: "Provider service type linked", content: json(z.object({ ok: z.boolean() })) }, ...commonErrors },
}), async (c) => {
  const { id: providerId } = c.req.valid("param");
  const { service_type_id: serviceTypeId } = c.req.valid("json");
  if (!await get("SELECT id FROM providers WHERE id = ?", [providerId])) return c.json({ error: "Provider not found" }, 404);
  if (!await get("SELECT id FROM service_types WHERE id = ?", [serviceTypeId])) return c.json({ error: "Service type not found" }, 404);
  await run(
    `INSERT INTO provider_service_types(provider_id, service_type_id, is_active) VALUES (?, ?, 1)
     ON CONFLICT(provider_id, service_type_id) DO UPDATE SET is_active = 1, updated_at = datetime('now')`,
    [providerId, serviceTypeId],
  );
  return c.json({ ok: true }, 200);
});

providerApp.openapi(createRoute({
  method: "put", path: "/api/providers/{id}/service-types/{serviceTypeId}",
  request: { params: providerServiceTypeParams, body: { content: json(z.object({ is_active: z.number().int().min(0).max(1) }).strict()) } },
  responses: { 200: { description: "Provider service type updated", content: json(z.object({ ok: z.boolean() })) }, ...commonErrors },
}), async (c) => {
  const { id: providerId, serviceTypeId } = c.req.valid("param");
  const { is_active } = c.req.valid("json");
  const link = await get("SELECT provider_id FROM provider_service_types WHERE provider_id = ? AND service_type_id = ?", [providerId, serviceTypeId]);
  if (!link) return c.json({ error: "Provider service type link not found" }, 404);
  await run("UPDATE provider_service_types SET is_active = ?, updated_at = datetime('now') WHERE provider_id = ? AND service_type_id = ?", [is_active, providerId, serviceTypeId]);
  return c.json({ ok: true }, 200);
});
