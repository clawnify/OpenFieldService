import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import type { Customer, ServiceType } from "../types";
import { priorityLabel, serviceTypeLabel } from "../labels";
import { EquipmentDialog } from "./equipment-forms";
import { Pagination } from "./pagination";

type OrderStatus = "new" | "in_review" | "awaiting_provider" | "confirmed" | "in_progress" | "completed" | "cancelled";
interface Order {
  id: string; identifier: string; customer_id: string; service_type_id: string | null; service_area_id: string | null;
  provider_id: string | null; order_status: OrderStatus; priority: string; request_description: string; address: string;
  contact_phone: string; preferred_date: string; internal_notes: string; scheduled_date: string; scheduled_time: string;
  customer_name?: string; customer_phone?: string; customer_email?: string; service_type_name?: string | null;
  service_area_name?: string | null; governorate?: string | null; provider_name?: string | null; provider_phone?: string | null;
  created_at: string; updated_at: string;
}
interface Area { id: string; name: string; governorate: string; is_active: number; }
interface ProviderOption { id: string; display_name: string; phone: string; }
interface ProviderListItem { id: string; display_name: string; }
interface StatusHistory { id: string; previous_status: OrderStatus | null; new_status: OrderStatus; changed_at: string; changed_by: string; note: string; }
interface OrderFormData {
  customer_id: string; service_type_id: string; service_area_id: string; request_description: string; address: string;
  contact_phone: string; priority: string; preferred_date: string; provider_id: string; internal_notes: string; scheduled_time: string;
}

const statusLabels: Record<OrderStatus, string> = {
  new: "جديد", in_review: "قيد المراجعة", awaiting_provider: "بانتظار تأكيد مقدم الخدمة",
  confirmed: "مؤكد", in_progress: "قيد التنفيذ", completed: "مكتمل", cancelled: "ملغي",
};
const allStatuses = Object.entries(statusLabels) as [OrderStatus, string][];
const allowedNext: Record<OrderStatus, OrderStatus[]> = {
  new: ["in_review", "cancelled"], in_review: ["new", "awaiting_provider", "cancelled"],
  awaiting_provider: ["in_review", "confirmed", "cancelled"], confirmed: ["awaiting_provider", "in_progress", "cancelled"],
  in_progress: ["completed", "cancelled"], completed: [], cancelled: [],
};
const blankForm: OrderFormData = {
  customer_id: "", service_type_id: "", service_area_id: "", request_description: "", address: "", contact_phone: "",
  priority: "normal", preferred_date: "", provider_id: "", internal_notes: "", scheduled_time: "09:00",
};

export function OrdersPage({ id }: { id: string | null }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderTotal, setOrderTotal] = useState(0);
  const [orderPage, setOrderPage] = useState(1);
  const [selected, setSelected] = useState<Order | null>(null);
  const [history, setHistory] = useState<StatusHistory[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [serviceTypes, setServiceTypes] = useState<ServiceType[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [allProviders, setAllProviders] = useState<ProviderListItem[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Order | null>(null);
  const [openingForm, setOpeningForm] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterArea, setFilterArea] = useState("");
  const [filterService, setFilterService] = useState("");
  const [filterProvider, setFilterProvider] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  async function loadOrders() {
    const query = new URLSearchParams({ page: String(orderPage), limit: "50" });
    if (search) query.set("search", search);
    if (filterStatus) query.set("status", filterStatus);
    if (filterArea) query.set("service_area_id", filterArea);
    if (filterService) query.set("service_type_id", filterService);
    if (filterProvider) query.set("provider_id", filterProvider);
    if (dateFrom) query.set("date_from", dateFrom);
    if (dateTo) query.set("date_to", dateTo);
    const result = await api<{ orders: Order[]; total: number }>("GET", `/api/orders?${query}`);
    setOrders(result.orders);
    setOrderTotal(result.total);
  }

  async function loadDetail(orderId: string) {
    const result = await api<{ order: Order; status_history: StatusHistory[] }>("GET", `/api/orders/${orderId}`);
    setSelected(result.order);
    setHistory(result.status_history);
  }

  useEffect(() => {
    Promise.all([
      api<{ customers: Customer[] }>("GET", "/api/customers/all"),
      api<{ service_types: ServiceType[] }>("GET", "/api/service-types"),
      api<{ service_areas: Area[] }>("GET", "/api/service-areas"),
      api<{ providers: ProviderListItem[] }>("GET", "/api/providers?page=1&limit=100"),
    ]).then(([customerResult, serviceResult, areaResult, providerResult]) => {
      setCustomers(customerResult.customers);
      setServiceTypes(serviceResult.service_types);
      setAreas(areaResult.service_areas);
      setAllProviders(providerResult.providers);
    }).catch((err) => setError((err as Error).message));
  }, []);
  useEffect(() => { void loadOrders().catch((err) => setError((err as Error).message)); }, [search, filterStatus, filterArea, filterService, filterProvider, dateFrom, dateTo, orderPage]);
  useEffect(() => {
    if (!id) { setSelected(null); setHistory([]); return; }
    void loadDetail(id).catch((err) => setError((err as Error).message));
  }, [id]);

  const refreshDetail = async (orderId = id) => { await loadOrders(); if (orderId) await loadDetail(orderId); };

  async function loadAreasForForm() {
    setOpeningForm(true);
    setError("");
    try {
      const result = await api<{ service_areas: Area[] }>("GET", "/api/service-areas");
      setAreas(result.service_areas);
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setOpeningForm(false);
    }
  }

  async function openCreateForm() {
    if (await loadAreasForForm()) setShowForm(true);
  }

  async function openEditForm(order: Order) {
    if (await loadAreasForForm()) setEditing(order);
  }

  return <section class="page ahli-orders" dir="rtl" lang="ar">
    {id && selected ? <>
      <header class="page-header"><div><button class="btn btn-sm" onClick={() => { window.history.pushState(null, "", "/orders"); window.dispatchEvent(new PopStateEvent("popstate")); }}>العودة إلى الطلبات</button><h1>تفاصيل الطلب {selected.identifier}</h1></div>
        <button class="btn btn-primary" disabled={openingForm} onClick={() => void openEditForm(selected)}>{openingForm ? "جارٍ تحميل المناطق…" : "تعديل الطلب"}</button></header>
      {error && <p class="error-banner" role="alert">{error}</p>}
      <div class="ahli-order-detail-grid">
        <section class="ahli-card ahli-order-card"><h2>بيانات الطلب</h2><dl class="ahli-order-data">
          <dt>الحالة</dt><dd><span class={`ahli-order-status status-${selected.order_status}`}>{statusLabels[selected.order_status]}</span></dd>
          <dt>الخدمة</dt><dd>{serviceTypeLabel(selected.service_type_name) || "—"}</dd><dt>المنطقة</dt><dd>{selected.service_area_name} · {selected.governorate}</dd>
          <dt>العنوان</dt><dd>{selected.address}</dd><dt>الوصف</dt><dd>{selected.request_description}</dd>
          <dt>الأولوية</dt><dd>{priorityLabel(selected.priority)}</dd><dt>الموعد المفضل</dt><dd>{selected.preferred_date || "غير محدد"}</dd>
          <dt>مقدم الخدمة</dt><dd>{selected.provider_name || "غير معيّن"}</dd><dt>ملاحظات داخلية</dt><dd>{selected.internal_notes || "—"}</dd>
        </dl></section>
        <section class="ahli-card ahli-order-card"><h2>العميل والتواصل</h2><dl class="ahli-order-data">
          <dt>اسم العميل</dt><dd>{selected.customer_name}</dd><dt>رقم التواصل</dt><dd><bdi dir="ltr">{selected.contact_phone}</bdi></dd>
          <dt>هاتف العميل</dt><dd><bdi dir="ltr">{selected.customer_phone || "—"}</bdi></dd><dt>البريد</dt><dd>{selected.customer_email || "—"}</dd>
        </dl></section>
        <section class="ahli-card ahli-order-card ahli-order-history"><h2>تغيير حالة الطلب</h2>
          {allowedNext[selected.order_status].length ? <OrderStatusControl key={selected.order_status} order={selected} onSaved={refreshDetail} /> : <p class="text-muted">هذه حالة نهائية.</p>}
          <h3>سجل الحالات</h3>{history.map((event) => <div class="ahli-order-history-row" key={event.id}>
            <span class="ahli-order-history-state">{event.previous_status ? statusLabels[event.previous_status] : "إنشاء"} ← {statusLabels[event.new_status]}</span>
            <small>{event.changed_at} · {event.changed_by}{event.note ? ` · ${event.note}` : ""}</small>
          </div>)}
        </section>
      </div>
    </> : id ? <div class="empty-state">جارٍ تحميل الطلب…</div> : <>
      <header class="page-header"><div><h1>طلبات AHLI</h1><p class="text-muted">إدارة طلبات العملاء ومقدمي الخدمات</p></div>
        <button class="btn btn-primary" disabled={openingForm} onClick={() => void openCreateForm()}>{openingForm ? "جارٍ تحميل المناطق…" : "إنشاء طلب سريع"}</button></header>
      {error && <p class="error-banner" role="alert">{error}</p>}
      <div class="ahli-order-filters">
        <label>بحث<input value={search} onInput={(event) => { setOrderPage(1); setSearch(event.currentTarget.value); }} placeholder="رقم الطلب، العميل، الهاتف أو الوصف" /></label>
        <label>الحالة<select value={filterStatus} onChange={(event) => { setOrderPage(1); setFilterStatus(event.currentTarget.value); }}><option value="">كل الحالات</option>{allStatuses.map(([value, label]) => <option value={value}>{label}</option>)}</select></label>
        <label>المحافظة والمنطقة<select value={filterArea} onChange={(event) => { setOrderPage(1); setFilterArea(event.currentTarget.value); }}><option value="">كل المناطق</option>{areas.map((area) => <option value={area.id}>{area.governorate} · {area.name}</option>)}</select></label>
        <label>نوع الخدمة<select value={filterService} onChange={(event) => { setOrderPage(1); setFilterService(event.currentTarget.value); }}><option value="">كل الخدمات</option>{serviceTypes.map((service) => <option value={service.id}>{serviceTypeLabel(service.name)}</option>)}</select></label>
        <label>من تاريخ<input type="date" value={dateFrom} onChange={(event) => { setOrderPage(1); setDateFrom(event.currentTarget.value); }} /></label>
        <label>إلى تاريخ<input type="date" value={dateTo} onChange={(event) => { setOrderPage(1); setDateTo(event.currentTarget.value); }} /></label>
        <label>مقدم الخدمة<select value={filterProvider} onChange={(event) => { setOrderPage(1); setFilterProvider(event.currentTarget.value); }}><option value="">كل مقدمي الخدمات</option>{allProviders.map((provider) => <option value={provider.id}>{provider.display_name}</option>)}</select></label>
      </div>
      <div class="table-scroll"><table class="table ahli-orders-table"><thead><tr><th>رقم الطلب</th><th>العميل</th><th>الخدمة والمنطقة</th><th>الموعد</th><th>مقدم الخدمة</th><th>الحالة</th><th>الأولوية</th></tr></thead>
        <tbody>{orders.map((order) => <tr class="table-row clickable" key={order.id} onClick={() => { window.history.pushState(null, "", `/orders/${order.id}`); window.dispatchEvent(new PopStateEvent("popstate")); }}>
          <td>{order.identifier}</td><td>{order.customer_name}<small class="ahli-order-cell-sub"><bdi dir="ltr">{order.contact_phone}</bdi></small></td>
          <td>{serviceTypeLabel(order.service_type_name)}<small class="ahli-order-cell-sub">{order.governorate} · {order.service_area_name}</small></td>
          <td>{order.preferred_date || "غير محدد"}</td><td>{order.provider_name || "غير معيّن"}</td>
          <td><span class={`ahli-order-status status-${order.order_status}`}>{statusLabels[order.order_status]}</span></td><td>{priorityLabel(order.priority)}</td>
        </tr>)}{!orders.length && <tr><td colSpan={7} class="text-muted">لا توجد طلبات بهذه المعايير.</td></tr>}</tbody>
      </table></div>
      <Pagination pag={{ page: orderPage, limit: 50, total: orderTotal }} setPage={setOrderPage} />
      {showForm && <OrderForm customers={customers} serviceTypes={serviceTypes} areas={areas} onClose={() => setShowForm(false)} onSaved={async (orderId) => { setShowForm(false); await refreshDetail(orderId); window.history.pushState(null, "", `/orders/${orderId}`); window.dispatchEvent(new PopStateEvent("popstate")); }} />}
    </>}
    {editing && <OrderForm order={editing} customers={customers} serviceTypes={serviceTypes} areas={areas} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await refreshDetail(); }} />}
  </section>;
}

function OrderForm({ order, customers, serviceTypes, areas, onClose, onSaved }: {
  order?: Order; customers: Customer[]; serviceTypes: ServiceType[]; areas: Area[];
  onClose: () => void; onSaved: (id?: string) => Promise<void>;
}) {
  const [form, setForm] = useState<OrderFormData>(order ? {
    customer_id: order.customer_id, service_type_id: order.service_type_id || "", service_area_id: order.service_area_id || "",
    request_description: order.request_description, address: order.address, contact_phone: order.contact_phone,
    priority: order.priority, preferred_date: order.preferred_date, provider_id: order.provider_id || "",
    internal_notes: order.internal_notes, scheduled_time: order.scheduled_time,
  } : blankForm);
  const [newCustomer, setNewCustomer] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [providerOptions, setProviderOptions] = useState<ProviderOption[]>([]);
  const [statusNote, setStatusNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const update = <K extends keyof OrderFormData>(key: K, value: OrderFormData[K]) => setForm((current) => ({ ...current, [key]: value }));

  useEffect(() => {
    if (!form.service_area_id || !form.service_type_id) { setProviderOptions([]); return; }
    api<{ providers: ProviderOption[] }>("GET", `/api/order-provider-options?service_area_id=${form.service_area_id}&service_type_id=${form.service_type_id}`)
      .then((result) => { setProviderOptions(result.providers); if (form.provider_id && !result.providers.some((provider) => provider.id === form.provider_id)) update("provider_id", ""); })
      .catch((err) => setError((err as Error).message));
  }, [form.service_area_id, form.service_type_id]);
  const selectedCustomer = customers.find((customer) => customer.id === form.customer_id);

  const submit = async (event: Event) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      let customerId = form.customer_id;
      if (newCustomer) {
        const created = await api<Customer>("POST", "/api/customers", { name: newName, phone: newPhone, address: form.address });
        customerId = created.id;
      }
      const body = { ...form, customer_id: customerId, contact_phone: form.contact_phone || (!newCustomer ? selectedCustomer?.phone : "") || newPhone, provider_id: form.provider_id || null };
      if (order) {
        await api("PUT", `/api/orders/${order.id}`, { ...body, status_note: statusNote });
        await onSaved(order.id);
      } else {
        const created = await api<Order>("POST", "/api/orders", body);
        await onSaved(created.id);
      }
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  return <EquipmentDialog title={order ? "تعديل الطلب" : "إنشاء طلب سريع"} onClose={onClose} busy={busy}>
    <form onSubmit={submit} dir="rtl" lang="ar"><div class="form-grid ahli-order-form">
      <label class="form-group"><span>العميل *</span><select required disabled={newCustomer} value={form.customer_id} onChange={(event) => {
        const customerId = event.currentTarget.value;
        const customer = customers.find((item) => item.id === customerId);
        setForm((current) => ({ ...current, customer_id: customerId, contact_phone: customer?.phone || current.contact_phone, address: current.address || customer?.address || "" }));
      }}><option value="">اختر عميلاً</option>{customers.map((customer) => <option value={customer.id}>{customer.name} · {customer.phone}</option>)}</select></label>
      {!order && <label class="ahli-order-new-customer"><input type="checkbox" checked={newCustomer} onChange={() => {
        const enableNewCustomer = !newCustomer;
        setNewCustomer(enableNewCustomer);
        if (enableNewCustomer) setForm((current) => ({ ...current, customer_id: "", contact_phone: "" }));
      }} /> عميل جديد</label>}
      {newCustomer && <><label class="form-group"><span>اسم العميل *</span><input required value={newName} onInput={(event) => setNewName(event.currentTarget.value)} /></label><label class="form-group"><span>هاتف العميل</span><input type="tel" value={newPhone} onInput={(event) => setNewPhone(event.currentTarget.value)} dir="ltr" /></label></>}
      <label class="form-group"><span>نوع الخدمة *</span><select required value={form.service_type_id} onChange={(event) => { update("service_type_id", event.currentTarget.value); update("provider_id", ""); }}><option value="">اختر الخدمة</option>{serviceTypes.map((service) => <option value={service.id}>{serviceTypeLabel(service.name)}</option>)}</select></label>
      <label class="form-group"><span>المحافظة والمنطقة *</span><select required value={form.service_area_id} onChange={(event) => { update("service_area_id", event.currentTarget.value); update("provider_id", ""); }}><option value="">اختر المنطقة</option>{areas.map((area) => <option value={area.id}>{area.governorate} · {area.name}</option>)}</select></label>
      <label class="form-group full-width"><span>وصف مختصر للمطلوب *</span><textarea required rows={2} maxLength={4000} value={form.request_description} onInput={(event) => update("request_description", event.currentTarget.value)} /></label>
      <label class="form-group full-width"><span>العنوان التفصيلي *</span><input required maxLength={1000} value={form.address} onInput={(event) => update("address", event.currentTarget.value)} /></label>
      <label class="form-group"><span>رقم التواصل *</span><input required type="tel" dir="ltr" value={form.contact_phone || (!newCustomer ? selectedCustomer?.phone : "") || ""} onInput={(event) => update("contact_phone", event.currentTarget.value)} /></label>
      <label class="form-group"><span>الأولوية</span><select value={form.priority} onChange={(event) => update("priority", event.currentTarget.value)}><option value="low">منخفضة</option><option value="normal">عادية</option><option value="high">مرتفعة</option><option value="urgent">عاجلة</option></select></label>
      <label class="form-group"><span>الموعد المفضل</span><input type="date" value={form.preferred_date} onChange={(event) => update("preferred_date", event.currentTarget.value)} /></label>
      <label class="form-group"><span>مقدم الخدمة (اختياري)</span><select value={form.provider_id} onChange={(event) => update("provider_id", event.currentTarget.value)}><option value="">بدون تعيين حالياً</option>{providerOptions.map((provider) => <option value={provider.id}>{provider.display_name} · {provider.phone}</option>)}</select></label>
      <label class="form-group full-width"><span>ملاحظات داخلية</span><textarea rows={2} maxLength={5000} value={form.internal_notes} onInput={(event) => update("internal_notes", event.currentTarget.value)} /></label>
      {order && <label class="form-group full-width"><span>ملاحظة تعديل الحالة (عند تغييرها)</span><input value={statusNote} onInput={(event) => setStatusNote(event.currentTarget.value)} /></label>}
      {error && <p class="equipment-error full-width" role="alert">{error}</p>}
    </div><div class="modal-footer"><button type="button" class="btn" disabled={busy} onClick={onClose}>إلغاء</button><button class="btn btn-primary" disabled={busy}>{busy ? "جارٍ الحفظ…" : order ? "حفظ التعديلات" : "إنشاء الطلب"}</button></div></form>
  </EquipmentDialog>;
}

function OrderStatusControl({ order, onSaved }: { order: Order; onSaved: () => Promise<void> }) {
  const [nextStatus, setNextStatus] = useState(allowedNext[order.order_status][0] || "in_review");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(event: Event) {
    event.preventDefault(); setBusy(true); setError("");
    try { await api("PUT", `/api/orders/${order.id}`, { order_status: nextStatus, status_note: note }); await onSaved(); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  return <form class="ahli-order-status-form" onSubmit={save}><label class="form-group"><span>الحالة التالية</span><select value={nextStatus} onChange={(event) => setNextStatus(event.currentTarget.value as OrderStatus)}>{allowedNext[order.order_status].map((status) => <option value={status}>{statusLabels[status]}</option>)}</select></label>
    <label class="form-group"><span>ملاحظة</span><input value={note} onInput={(event) => setNote(event.currentTarget.value)} /></label><button class="btn btn-primary" disabled={busy}>{busy ? "جارٍ الحفظ…" : "تحديث الحالة"}</button>{error && <p role="alert">{error}</p>}</form>;
}
