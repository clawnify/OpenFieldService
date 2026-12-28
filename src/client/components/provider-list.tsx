import { serviceTypeLabel } from "../labels";
import { useEffect, useMemo, useState } from "preact/hooks";
import { api } from "../api";
import { useApp } from "../context";

type ProviderType = "individual" | "business";
type ProviderStatus = "pending" | "active" | "suspended" | "inactive";
interface Provider {
  id: string;
  provider_type: ProviderType;
  display_name: string;
  legal_name: string;
  phone: string;
  email: string;
  address: string;
  status: ProviderStatus;
  notes: string;
  created_at: string;
  updated_at: string;
  service_area_count?: number;
}
interface ServiceArea {
  id: string;
  name: string;
  governorate: string;
  parent_area_id: string | null;
  is_active: number;
  provider_active?: number;
  created_at: string;
  updated_at: string;
}
type ProviderForm = Pick<Provider,
  "provider_type" | "display_name" | "legal_name" | "phone" | "email" | "address" | "status" | "notes"
>;

const emptyProvider: ProviderForm = {
  provider_type: "individual", display_name: "", legal_name: "", phone: "", email: "",
  address: "", status: "pending", notes: "",
};
const statusLabels: Record<ProviderStatus, string> = {
  pending: "قيد المراجعة", active: "نشط", suspended: "موقوف مؤقتاً", inactive: "غير نشط",
};
type ProviderColumnKey = "name" | "type" | "phone" | "status" | "areas" | "action";
const providerColumns: { key: ProviderColumnKey; title: string; width: string; className?: string }[] = [
  { key: "name", title: "الاسم", width: "26%" },
  { key: "type", title: "النوع", width: "12%" },
  { key: "phone", title: "الهاتف", width: "16%", className: "provider-phone" },
  { key: "status", title: "الحالة", width: "14%" },
  { key: "areas", title: "مناطق الخدمة", width: "16%", className: "provider-count" },
  { key: "action", title: "إجراء", width: "16%", className: "provider-action" },
];

export function ProviderList() {
  const { serviceTypes } = useApp();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [areas, setAreas] = useState<ServiceArea[]>([]);
  const [providerAreas, setProviderAreas] = useState<ServiceArea[]>([]);
  const [providerServiceTypes, setProviderServiceTypes] = useState<{ id: string; provider_active: number }[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [form, setForm] = useState<ProviderForm>(emptyProvider);
  const [areaName, setAreaName] = useState("");
  const [governorate, setGovernorate] = useState("دمشق");
  const [parentAreaId, setParentAreaId] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = useMemo(() => providers.find((item) => item.id === selectedId) ?? null, [providers, selectedId]);

  async function refresh() {
    const params = new URLSearchParams({ search, page: "1", limit: "100" });
    const [providerResult, areaResult] = await Promise.all([
      api<{ providers: Provider[] }>("GET", `/api/providers?${params}`),
      api<{ service_areas: ServiceArea[] }>("GET", "/api/service-areas?include_inactive=true"),
    ]);
    setProviders(providerResult.providers);
    setAreas(areaResult.service_areas);
    if (selectedId) {
      try {
        const result = await api<{ service_areas: ServiceArea[] }>("GET", `/api/providers/${selectedId}/service-areas`);
        setProviderAreas(result.service_areas);
      } catch {
        setProviderAreas([]);
      }
    }
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      api<{ providers: Provider[] }>("GET", "/api/providers?page=1&limit=100"),
      api<{ service_areas: ServiceArea[] }>("GET", "/api/service-areas?include_inactive=true"),
    ]).then(([providerResult, areaResult]) => {
      if (!active) return;
      setProviders(providerResult.providers);
      setAreas(areaResult.service_areas);
    }).catch((err) => { if (active) setError((err as Error).message); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selectedId) { setProviderAreas([]); setProviderServiceTypes([]); return; }
    Promise.all([
      api<{ service_areas: ServiceArea[] }>("GET", `/api/providers/${selectedId}/service-areas`),
      api<{ service_types: { id: string; provider_active: number }[] }>("GET", `/api/providers/${selectedId}/service-types`),
    ]).then(([areasResult, servicesResult]) => {
      setProviderAreas(areasResult.service_areas);
      setProviderServiceTypes(servicesResult.service_types);
    }).catch((err) => setError((err as Error).message));
  }, [selectedId]);

  function startNew() {
    setSelectedId("");
    setForm(emptyProvider);
    setProviderAreas([]);
    setError("");
  }

  function startEdit(provider: Provider) {
    setSelectedId(provider.id);
    const {
      provider_type, display_name, legal_name, phone, email, address, status, notes,
    } = provider;
    setForm({ provider_type, display_name, legal_name, phone, email, address, status, notes });
    setError("");
  }

  async function saveProvider(event: Event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (selectedId) await api("PUT", `/api/providers/${selectedId}`, form);
      else {
        const created = await api<Provider>("POST", "/api/providers", form);
        setSelectedId(created.id);
      }
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveArea(event: Event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("POST", "/api/service-areas", {
        name: areaName, governorate, parent_area_id: parentAreaId || null, is_active: 1,
      });
      setAreaName("");
      setParentAreaId("");
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleArea(area: ServiceArea, linked: boolean) {
    if (!selectedId) return;
    setBusy(true);
    setError("");
    try {
      if (linked) {
        await api("PUT", `/api/providers/${selectedId}/service-areas/${area.id}`, { is_active: 0 });
      } else {
        await api("POST", `/api/providers/${selectedId}/service-areas`, { service_area_id: area.id });
      }
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleServiceArea(area: ServiceArea) {
    setBusy(true);
    setError("");
    try {
      await api("PUT", `/api/service-areas/${area.id}`, { is_active: area.is_active ? 0 : 1 });
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleServiceType(serviceTypeId: string, linked: boolean) {
    if (!selectedId) return;
    setBusy(true);
    setError("");
    try {
      if (linked) await api("PUT", `/api/providers/${selectedId}/service-types/${serviceTypeId}`, { is_active: 0 });
      else await api("POST", `/api/providers/${selectedId}/service-types`, { service_type_id: serviceTypeId });
      const result = await api<{ service_types: { id: string; provider_active: number }[] }>("GET", `/api/providers/${selectedId}/service-types`);
      setProviderServiceTypes(result.service_types);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function update<K extends keyof ProviderForm>(key: K, value: ProviderForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  return <section class="page ahli-providers" dir="rtl" lang="ar">
    <header class="page-header">
      <h1>مقدمو الخدمات</h1>
      <div class="page-header-right"><button type="button" class="btn btn-primary" onClick={startNew}>إضافة مقدم خدمة</button></div>
    </header>
    <p class="text-muted">إدارة الأفراد والمنشآت ومناطق تقديم خدماتهم. لا تُحذف السجلات؛ يمكن إيقافها أو تعطيلها.</p>
    {error && <div class="error-banner" role="alert">{error}</div>}

    <div class="toolbar">
      <label class="search-box"><span class="sr-only">بحث عن مقدم خدمة</span>
        <input type="search" value={search} placeholder="ابحث بالاسم أو الهاتف أو البريد" onInput={(event) => setSearch(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter") void refresh(); }} />
      </label>
      <button type="button" class="btn" onClick={() => void refresh()}>بحث</button>
    </div>

    <div class="table-scroll">
      <table class="table providers-table">
        <colgroup>{providerColumns.map((column) => <col key={column.key} style={{ width: column.width }} />)}</colgroup>
        <thead><tr>{providerColumns.map((column) => <th key={column.key} class={column.className}>{column.title}</th>)}</tr></thead>
        <tbody>
          {providers.map((provider) => <tr key={provider.id}>
            {providerColumns.map((column) => <td key={column.key} class={column.className}>
              {column.key === "name" && <span title={provider.display_name}>{provider.display_name}</span>}
              {column.key === "type" && (provider.provider_type === "business" ? "منشأة" : "فرد")}
              {column.key === "phone" && <bdi dir="ltr" title={provider.phone}>{provider.phone || "—"}</bdi>}
              {column.key === "status" && statusLabels[provider.status]}
              {column.key === "areas" && (provider.service_area_count ?? 0)}
              {column.key === "action" && <button type="button" class="btn btn-sm" onClick={() => startEdit(provider)}>تعديل</button>}
            </td>)}
          </tr>)}
          {!providers.length && <tr><td colSpan={providerColumns.length} class="text-muted">لا يوجد مقدمو خدمات مطابقون.</td></tr>}
        </tbody>
      </table>
    </div>

    <div class="ahli-provider-columns">
      <section class="ahli-card">
        <h2>{selected ? "تعديل بيانات مقدم الخدمة" : "بيانات مقدم خدمة جديد"}</h2>
        <form onSubmit={saveProvider} class="form-grid">
          <label class="form-group"><span>نوع مقدم الخدمة</span><select value={form.provider_type} onChange={(event) => update("provider_type", event.currentTarget.value as ProviderType)}>
            <option value="individual">فرد</option><option value="business">منشأة</option>
          </select></label>
          <label class="form-group"><span>الاسم الظاهر *</span><input required maxLength={200} value={form.display_name} onInput={(event) => update("display_name", event.currentTarget.value)} /></label>
          <label class="form-group"><span>الاسم القانوني</span><input maxLength={200} value={form.legal_name} onInput={(event) => update("legal_name", event.currentTarget.value)} /></label>
          <label class="form-group"><span>الهاتف</span><input maxLength={100} value={form.phone} onInput={(event) => update("phone", event.currentTarget.value)} /></label>
          <label class="form-group"><span>البريد الإلكتروني</span><input type="email" value={form.email} onInput={(event) => update("email", event.currentTarget.value)} /></label>
          <label class="form-group"><span>الحالة</span><select value={form.status} onChange={(event) => update("status", event.currentTarget.value as ProviderStatus)}>
            {Object.entries(statusLabels).map(([value, label]) => <option value={value}>{label}</option>)}
          </select></label>
          <label class="form-group full-width"><span>العنوان</span><input maxLength={1000} value={form.address} onInput={(event) => update("address", event.currentTarget.value)} /></label>
          <label class="form-group full-width"><span>ملاحظات</span><textarea rows={3} value={form.notes} onInput={(event) => update("notes", event.currentTarget.value)} /></label>
          <div class="full-width ahli-actions"><button class="btn btn-primary" type="submit" disabled={busy}>{busy ? "جارٍ الحفظ…" : selected ? "حفظ التعديلات" : "إنشاء مقدم الخدمة"}</button>
            {selected && <button class="btn" type="button" onClick={startNew}>إلغاء التعديل</button>}</div>
        </form>
        {selected && <div class="ahli-area-links">
          <h3>أنواع الخدمات التي يقدمها</h3>
          {serviceTypes.map((serviceType) => {
            const linked = providerServiceTypes.find((item) => item.id === serviceType.id)?.provider_active === 1;
            return <label class="ahli-area-option" key={serviceType.id}>
              <input type="checkbox" checked={linked} disabled={busy} onChange={() => void toggleServiceType(serviceType.id, linked)} />
              <span>{serviceTypeLabel(serviceType.name)}</span>
            </label>;
          })}
          <h3>مناطق الخدمة</h3>
          {!areas.length && <p class="text-muted">أضف منطقة خدمة أولاً.</p>}
          {areas.map((area) => {
            const relation = providerAreas.find((item) => item.id === area.id);
            const linked = relation?.provider_active === 1;
            return <label class={`ahli-area-option ${!area.is_active ? "is-inactive" : ""}`} key={area.id}>
              <input type="checkbox" checked={linked} disabled={busy || !area.is_active} onChange={() => void toggleArea(area, linked)} />
              <span>{area.name} · {area.governorate}{!area.is_active ? " (معطلة)" : ""}</span>
            </label>;
          })}
        </div>}
      </section>

      <section class="ahli-card">
        <h2>مناطق الخدمة</h2>
        <form onSubmit={saveArea} class="form-grid">
          <label class="form-group"><span>اسم المنطقة *</span><input required maxLength={200} value={areaName} onInput={(event) => setAreaName(event.currentTarget.value)} /></label>
          <label class="form-group"><span>المحافظة *</span><input required maxLength={200} value={governorate} onInput={(event) => setGovernorate(event.currentTarget.value)} /></label>
          <label class="form-group full-width"><span>المنطقة الأم (اختياري)</span><select value={parentAreaId} onChange={(event) => setParentAreaId(event.currentTarget.value)}>
            <option value="">بدون منطقة أم</option>
            {areas.filter((area) => area.is_active).map((area) => <option value={area.id}>{area.name} · {area.governorate}</option>)}
          </select></label>
          <div class="full-width"><button class="btn btn-primary" type="submit" disabled={busy}>إضافة منطقة</button></div>
        </form>
        <div class="ahli-area-list">
          {areas.map((area) => <div class="ahli-area-row" key={area.id}>
            <span>{area.name}<small>{area.governorate}</small></span>
            <button type="button" class="btn btn-sm" disabled={busy} onClick={() => void toggleServiceArea(area)}>{area.is_active ? "تعطيل" : "تفعيل"}</button>
          </div>)}
          {!areas.length && <p class="text-muted">لم تُضف مناطق بعد.</p>}
        </div>
      </section>
    </div>
  </section>;
}
