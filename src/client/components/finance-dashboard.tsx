import { useEffect, useState } from "preact/hooks";
import { Fragment } from "preact";
import { api } from "../api";

type Role = "Admin" | "Operations";
interface Identity { email: string; role: Role; }
interface Settings { default_commission_rate_basis_points: number; updated_at: string; updated_by: string; version: number; }
interface Summary { total_final_price_cents: number; total_commission_cents: number; total_provider_due_cents: number; accounted_orders: number; currency: "USD"; }
interface Account {
  id: string; job_id: string; identifier: string; provider_id: string; provider_name: string; customer_name: string;
  final_price_cents: number; commission_rate_basis_points: number; commission_cents: number; provider_due_cents: number;
  currency: "USD"; approved_at: string; approved_by: string; updated_at: string; updated_by: string; version: number;
}
interface EligibleOrder {
  id: string; identifier: string; provider_id: string; provider_name: string; customer_name: string;
  request_description: string; preferred_date: string; scheduled_date: string; updated_at: string;
}
interface Provider { id: string; display_name: string; }
interface Adjustment {
  id: string; previous_final_price_cents: number | null; new_final_price_cents: number;
  previous_commission_rate_basis_points: number | null; new_commission_rate_basis_points: number;
  previous_commission_cents: number | null; new_commission_cents: number;
  previous_provider_due_cents: number | null; new_provider_due_cents: number;
  changed_at: string; changed_by: string; reason: string;
}
type ModalState = { kind: "create"; order: EligibleOrder } | { kind: "edit"; account: Account };

function formatUsd(cents: number): string {
  const value = BigInt(cents);
  const whole = value / 100n;
  const fraction = String(value % 100n).padStart(2, "0");
  return `${new Intl.NumberFormat("ar-SY-u-nu-latn").format(Number(whole))}.${fraction} دولار أمريكي`;
}
function formatRate(basisPoints: number): string {
  return `${Math.floor(basisPoints / 100)}.${String(basisPoints % 100).padStart(2, "0")}%`;
}
function centsFromUsd(input: string): number | null {
  const match = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null;
}
function basisPointsFromPercent(input: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const value = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0") || "0");
  return value <= 10000 ? value : null;
}
function orderServiceDate(order: EligibleOrder) { return order.preferred_date || order.scheduled_date; }

export function FinanceDashboard() {
  const localDevelopmentHost = typeof window !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [eligibleOrders, setEligibleOrders] = useState<EligibleOrder[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [eligiblePage, setEligiblePage] = useState(1);
  const [eligibleTotal, setEligibleTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [providerId, setProviderId] = useState("");
  const [defaultRateInput, setDefaultRateInput] = useState("");
  const [modal, setModal] = useState<ModalState | null>(null);
  const [priceInput, setPriceInput] = useState("");
  const [rateInput, setRateInput] = useState("");
  const [reason, setReason] = useState("");
  const [expandedId, setExpandedId] = useState("");
  const [adjustments, setAdjustments] = useState<Record<string, Adjustment[]>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [localSwitching, setLocalSwitching] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function refresh() {
    setError("");
    let me: Identity;
    try {
      me = await api<Identity>("GET", "/api/auth/me");
    } catch (err) {
      if (localDevelopmentHost && (err as Error).message === "اختر حساب التطوير المحلي للمتابعة") {
        setIdentity(null);
        return;
      }
      throw err;
    }
    const query = new URLSearchParams({ page: String(page), limit: "25", search });
    const pendingQuery = new URLSearchParams({ page: String(eligiblePage), limit: "25", search });
    const summaryQuery = new URLSearchParams();
    for (const target of [query, pendingQuery, summaryQuery]) {
      if (dateFrom) target.set("date_from", dateFrom);
      if (dateTo) target.set("date_to", dateTo);
      if (providerId) target.set("provider_id", providerId);
    }
    const [settingResult, summaryResult, accountResult, eligibleResult, providerResult] = await Promise.all([
      api<Settings>("GET", "/api/finance/settings"),
      api<Summary>("GET", `/api/finance/summary?${summaryQuery}`),
      api<{ accounts: Account[]; total: number }>("GET", `/api/finance/orders?${query}`),
      api<{ orders: EligibleOrder[]; total: number }>("GET", `/api/finance/eligible-orders?${pendingQuery}`),
      api<{ providers: Provider[] }>("GET", "/api/providers?page=1&limit=100"),
    ]);
    setIdentity(me);
    setSettings(settingResult);
    setDefaultRateInput(formatRate(settingResult.default_commission_rate_basis_points).replace("%", ""));
    setSummary(summaryResult);
    setAccounts(accountResult.accounts);
    setTotal(accountResult.total);
    setEligibleOrders(eligibleResult.orders);
    setEligibleTotal(eligibleResult.total);
    setProviders(providerResult.providers);
  }

  useEffect(() => {
    let current = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void refresh().catch((err) => { if (current) setError((err as Error).message); }).finally(() => { if (current) setLoading(false); });
    }, 120);
    return () => { current = false; window.clearTimeout(timer); };
  }, [page, eligiblePage, search, dateFrom, dateTo, providerId]);

  function openCreate(order: EligibleOrder) {
    setModal({ kind: "create", order });
    setPriceInput("");
    setRateInput("");
    setReason("");
    setError("");
  }
  function openEdit(account: Account) {
    setModal({ kind: "edit", account });
    setPriceInput(`${Math.floor(account.final_price_cents / 100)}.${String(account.final_price_cents % 100).padStart(2, "0")}`);
    setRateInput(formatRate(account.commission_rate_basis_points).replace("%", ""));
    setReason("");
    setError("");
  }

  async function saveDefaultRate(event: Event) {
    event.preventDefault();
    if (!identity || identity.role !== "Admin") return;
    const rate = basisPointsFromPercent(defaultRateInput);
    if (rate === null) { setError("أدخل نسبة بين 0 و100 وبحد أقصى منزلتين عشريتين."); return; }
    setSaving(true); setError(""); setNotice("");
    try {
      const updated = await api<Settings>("PUT", "/api/finance/settings", { default_commission_rate_basis_points: rate });
      setSettings(updated); setDefaultRateInput(formatRate(updated.default_commission_rate_basis_points).replace("%", ""));
      setNotice("تم تحديث النسبة الافتراضية. الحسابات السابقة بقيت كما هي.");
      await refresh();
    } catch (err) { setError((err as Error).message); } finally { setSaving(false); }
  }

  async function switchLocalAccount(role: Role) {
    setLocalSwitching(true); setError(""); setNotice("");
    try {
      await api<Identity>("POST", "/api/auth/local", { role });
      await refresh();
      setNotice(`تم التبديل إلى حساب ${role === "Admin" ? "مدير النظام" : "العمليات"} المحلي.`);
    } catch (err) { setError((err as Error).message); } finally { setLocalSwitching(false); }
  }

  async function saveFinancialAccount(event: Event) {
    event.preventDefault();
    if (!modal || !identity) return;
    const price = centsFromUsd(priceInput);
    if (price === null) { setError("أدخل سعراً صحيحاً بالدولار حتى منزلتين عشريتين."); return; }
    const rate = basisPointsFromPercent(rateInput);
    if (modal.kind === "edit" && identity.role === "Admin" && rate === null) { setError("أدخل نسبة صحيحة بين 0 و100."); return; }
    setSaving(true); setError(""); setNotice("");
    try {
      if (modal.kind === "create") {
        await api("POST", `/api/orders/${modal.order.id}/financials`, { final_price_cents: price, reason });
        setNotice(`تم اعتماد الحساب المالي للطلب ${modal.order.identifier}.`);
      } else {
        const payload: { final_price_cents: number; commission_rate_basis_points?: number; reason: string } = { final_price_cents: price, reason };
        if (identity.role === "Admin" && rate !== null) payload.commission_rate_basis_points = rate;
        await api("PUT", `/api/orders/${modal.account.job_id}/financials`, payload);
        setNotice(`تم تعديل الحساب المالي للطلب ${modal.account.identifier} وتسجيل التغيير.`);
      }
      setModal(null);
      await refresh();
    } catch (err) { setError((err as Error).message); } finally { setSaving(false); }
  }

  async function toggleHistory(account: Account) {
    if (expandedId === account.id) { setExpandedId(""); return; }
    setExpandedId(account.id);
    if (adjustments[account.id]) return;
    try {
      const result = await api<{ adjustments: Adjustment[] }>("GET", `/api/orders/${account.job_id}/financials`);
      setAdjustments((current) => ({ ...current, [account.id]: result.adjustments }));
    } catch (err) { setError((err as Error).message); }
  }

  function setFilter(setter: (value: string) => void, value: string) { setPage(1); setEligiblePage(1); setter(value); }
  const previewPrice = modal ? centsFromUsd(priceInput) : null;
  const previewRate = !modal ? null : modal.kind === "create" ? settings?.default_commission_rate_basis_points ?? 1500
    : identity?.role === "Admin" ? basisPointsFromPercent(rateInput) : modal.account.commission_rate_basis_points;
  const previewCommission = previewPrice !== null && previewRate !== null
    ? Number((BigInt(previewPrice) * BigInt(previewRate) + 5000n) / 10000n)
    : null;

  return <section class="page ahli-finance" dir="rtl" lang="ar">
    <header class="page-header ahli-finance-header">
      <div><h1>الإدارة المالية</h1><p>حسابات الطلبات وعمولات AHLI والمستحقات</p></div>
      {localDevelopmentHost && <div class="ahli-local-auth"><span>حساب تطوير محلي</span><button type="button" class={identity?.role === "Admin" ? "active" : ""} disabled={localSwitching} onClick={() => void switchLocalAccount("Admin")}>مدير النظام</button><button type="button" class={identity?.role === "Operations" ? "active" : ""} disabled={localSwitching} onClick={() => void switchLocalAccount("Operations")}>العمليات</button></div>}
      {identity && <span class={`ahli-finance-role ${identity.role === "Admin" ? "admin" : "operations"}`}>{identity.role === "Admin" ? "مدير النظام" : "العمليات"} · {identity.email}</span>}
    </header>
    {localDevelopmentHost && !identity && <p class="ahli-local-auth-prompt" role="status">اختر حساب مدير النظام أو العمليات المحلي للبدء بتحميل البيانات.</p>}
    <p class="ahli-finance-disclaimer">الأرقام أدناه تمثل مبالغ مستحقة وفق الحسابات المعتمدة. لا تمثل مبالغ تم تحصيلها أو دفعها فعلياً.</p>
    {error && <div class="error-banner" role="alert">{error}{error.includes("لم تتم تهيئة المصادقة") && <small>يلزم تهيئة Cloudflare Access ومتغيرات البيئة على الخادم قبل استخدام لوحة الإدارة المالية.</small>}</div>}
    {notice && <div class="ahli-finance-notice" role="status">{notice}<button type="button" class="btn-icon" aria-label="إغلاق" onClick={() => setNotice("")}>×</button></div>}

    {settings && identity?.role === "Admin" && <form class="ahli-finance-settings" onSubmit={saveDefaultRate}>
      <div><strong>نسبة العمولة الافتراضية</strong><p>تطبّق على الحسابات الجديدة فقط. النسبة المحفوظة لكل طلب لا تتغير.</p></div>
      <label><span>النسبة %</span><input aria-label="نسبة العمولة الافتراضية" inputMode="decimal" value={defaultRateInput} onInput={(event) => setDefaultRateInput(event.currentTarget.value)} /></label>
      <button class="btn btn-primary" disabled={saving}>{saving ? "جارٍ الحفظ…" : "حفظ النسبة"}</button>
    </form>}
    {settings && identity?.role === "Operations" && <div class="ahli-finance-settings read-only"><div><strong>نسبة العمولة الافتراضية</strong><p>تعديل النسبة العامة متاح لحساب Admin فقط.</p></div><bdi dir="ltr" class="ahli-finance-rate">{formatRate(settings.default_commission_rate_basis_points)}</bdi></div>}

    <div class="ahli-finance-metrics">
      <article><span>إجمالي قيمة الطلبات المحتسبة</span><strong>{summary ? formatUsd(summary.total_final_price_cents) : "—"}</strong></article>
      <article><span>عمولات AHLI المستحقة</span><strong>{summary ? formatUsd(summary.total_commission_cents) : "—"}</strong></article>
      <article><span>مستحقات مقدمي الخدمات</span><strong>{summary ? formatUsd(summary.total_provider_due_cents) : "—"}</strong></article>
      <article><span>عدد الطلبات المحتسبة</span><strong>{summary?.accounted_orders ?? "—"}</strong></article>
    </div>

    <div class="ahli-finance-filters">
      <label><span>بحث</span><input value={search} placeholder="رقم الطلب أو العميل أو مقدم الخدمة" onInput={(event) => setFilter(setSearch, event.currentTarget.value)} /></label>
      <label><span>من تاريخ</span><input type="date" value={dateFrom} onChange={(event) => setFilter(setDateFrom, event.currentTarget.value)} /></label>
      <label><span>إلى تاريخ</span><input type="date" value={dateTo} onChange={(event) => setFilter(setDateTo, event.currentTarget.value)} /></label>
      <label><span>مقدم الخدمة</span><select value={providerId} onChange={(event) => setFilter(setProviderId, event.currentTarget.value)}><option value="">كل مقدمي الخدمات</option>{providers.map((provider) => <option value={provider.id}>{provider.display_name}</option>)}</select></label>
    </div>

    <section class="ahli-finance-section">
      <div class="ahli-finance-section-heading"><div><h2>الطلبات المحتسبة مالياً</h2><p>{total} طلب · حسب تاريخ اعتماد الحساب</p></div><span class="ahli-finance-due-label">مبالغ مستحقة</span></div>
      {loading ? <div class="empty-state">جارٍ تحميل الحسابات…</div> : accounts.length === 0 ? <div class="empty-state">لا توجد حسابات مالية مطابقة للفلاتر.</div> : <div class="ahli-finance-table-wrap"><table class="ahli-finance-table">
        <thead><tr><th>الطلب والعميل</th><th>مقدم الخدمة</th><th>السعر النهائي</th><th>عمولة AHLI</th><th>مستحق مقدم الخدمة</th><th>الإجراءات</th></tr></thead>
        <tbody>{accounts.map((account) => <Fragment key={account.id}>
          <tr key={account.id}>
            <td><bdi dir="ltr" class="ahli-finance-identifier">{account.identifier}</bdi><strong>{account.customer_name}</strong><small>اعتمد في {new Date(account.approved_at).toLocaleDateString("ar-SY-u-nu-latn")}</small></td>
            <td>{account.provider_name}</td>
            <td><bdi dir="ltr">{formatUsd(account.final_price_cents)}</bdi></td>
            <td><bdi dir="ltr">{formatUsd(account.commission_cents)}</bdi><small>{formatRate(account.commission_rate_basis_points)}</small></td>
            <td><bdi dir="ltr">{formatUsd(account.provider_due_cents)}</bdi></td>
            <td><div class="ahli-finance-actions"><button class="btn btn-sm" onClick={() => void toggleHistory(account)}>{expandedId === account.id ? "إخفاء السجل" : "سجل التعديلات"}</button><button class="btn btn-sm btn-primary" onClick={() => openEdit(account)}>تعديل الحساب</button></div></td>
          </tr>
          {expandedId === account.id && <tr key={`${account.id}-history`} class="ahli-finance-history-row"><td colSpan={6}>
            {!adjustments[account.id] ? "جارٍ تحميل السجل…" : adjustments[account.id].map((entry) => <article class="ahli-finance-history-entry">
              <div><strong>{entry.previous_final_price_cents === null ? "اعتماد الحساب الأولي" : "تعديل الحساب"}</strong><small>{new Date(entry.changed_at).toLocaleString("ar-SY-u-nu-latn")} · {entry.changed_by}</small>{entry.reason && <small>{entry.reason}</small>}</div>
              <span>السعر: {entry.previous_final_price_cents === null ? "—" : formatUsd(entry.previous_final_price_cents)} ← {formatUsd(entry.new_final_price_cents)}</span>
              <span>العمولة: {entry.previous_commission_rate_basis_points === null ? "—" : formatRate(entry.previous_commission_rate_basis_points)} ← {formatRate(entry.new_commission_rate_basis_points)}</span>
              <span>مستحق مقدم الخدمة: {entry.previous_provider_due_cents === null ? "—" : formatUsd(entry.previous_provider_due_cents)} ← {formatUsd(entry.new_provider_due_cents)}</span>
            </article>)}
          </td></tr>}
        </Fragment>)}</tbody>
      </table></div>}
      {total > 25 && <div class="ahli-finance-pagination"><button class="btn btn-sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>السابق</button><span>صفحة {page} من {Math.ceil(total / 25)}</span><button class="btn btn-sm" disabled={page >= Math.ceil(total / 25)} onClick={() => setPage((value) => value + 1)}>التالي</button></div>}
    </section>

    <section class="ahli-finance-section ahli-finance-pending">
      <div class="ahli-finance-section-heading"><div><h2>طلبات مكتملة بانتظار اعتماد الحساب</h2><p>{eligibleTotal} طلب مطابق · يمكن لـ Admin أو Operations إدخال السعر النهائي المعتمد من فريق AHLI.</p></div></div>
      {eligibleOrders.length === 0 ? <p class="ahli-finance-empty-note">لا توجد طلبات مكتملة غير محتسبة ضمن النتائج الحالية.</p> : <div class="ahli-finance-pending-list">{eligibleOrders.map((order) => <article key={order.id}>
        <div><bdi dir="ltr" class="ahli-finance-identifier">{order.identifier}</bdi><strong>{order.customer_name}</strong><small>{order.request_description}</small></div>
        <div><span>مقدم الخدمة</span><strong>{order.provider_name}</strong></div>
        <div><span>تاريخ الخدمة</span><strong>{orderServiceDate(order)}</strong></div>
        <button class="btn btn-primary btn-sm" onClick={() => openCreate(order)}>إدخال السعر النهائي</button>
      </article>)}</div>}
      {eligibleTotal > 25 && <div class="ahli-finance-pagination"><button class="btn btn-sm" disabled={eligiblePage <= 1} onClick={() => setEligiblePage((value) => value - 1)}>السابق</button><span>صفحة {eligiblePage} من {Math.ceil(eligibleTotal / 25)}</span><button class="btn btn-sm" disabled={eligiblePage >= Math.ceil(eligibleTotal / 25)} onClick={() => setEligiblePage((value) => value + 1)}>التالي</button></div>}
    </section>

    {modal && <div class="ahli-finance-modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget && !saving) setModal(null); }}>
      <section class="ahli-finance-modal" role="dialog" aria-modal="true" aria-labelledby="ahli-finance-modal-title" dir="rtl" lang="ar">
        <header><h2 id="ahli-finance-modal-title">{modal.kind === "create" ? "اعتماد الحساب المالي" : "تعديل الحساب المالي"}</h2><button type="button" class="btn-icon" aria-label="إغلاق" disabled={saving} onClick={() => setModal(null)}>×</button></header>
        <p>{modal.kind === "create" ? `${modal.order.identifier} · ${modal.order.customer_name} · ${modal.order.provider_name}` : `${modal.account.identifier} · ${modal.account.provider_name}`}</p>
        <form onSubmit={saveFinancialAccount}>
          <label><span>السعر النهائي (دولار أمريكي) *</span><input required inputMode="decimal" value={priceInput} onInput={(event) => setPriceInput(event.currentTarget.value)} placeholder="200.00" /></label>
          {modal.kind === "edit" && identity?.role === "Admin" && <label><span>نسبة عمولة AHLI (%)</span><input required inputMode="decimal" value={rateInput} onInput={(event) => setRateInput(event.currentTarget.value)} /></label>}
          {modal.kind === "edit" && identity?.role === "Operations" && <div class="ahli-finance-readonly-rate">نسبة الطلب المثبتة: <bdi dir="ltr">{formatRate(modal.account.commission_rate_basis_points)}</bdi> · لا يمكن تعديلها بحساب Operations.</div>}
          <label><span>سبب الاعتماد أو التعديل</span><textarea rows={2} maxLength={1000} value={reason} onInput={(event) => setReason(event.currentTarget.value)} /></label>
          <div class="ahli-finance-preview">
            <strong>معاينة الحساب بالدولار</strong>
            {previewCommission === null || previewPrice === null ? <span>أدخل السعر{modal.kind === "edit" && identity?.role === "Admin" ? " والنسبة" : ""} لعرض الحساب.</span> : <div>
              <span>قيمة الطلب <bdi dir="ltr">{formatUsd(previewPrice)}</bdi></span>
              <span>عمولة AHLI ({formatRate(previewRate!)}) <bdi dir="ltr">{formatUsd(previewCommission)}</bdi></span>
              <span>مستحق مقدم الخدمة <bdi dir="ltr">{formatUsd(previewPrice - previewCommission)}</bdi></span>
            </div>}
          </div>
          {error && <p class="error-banner" role="alert">{error}</p>}
          <footer><button type="button" class="btn" disabled={saving} onClick={() => setModal(null)}>إلغاء</button><button class="btn btn-primary" disabled={saving}>{saving ? "جارٍ الحفظ…" : modal.kind === "create" ? "اعتماد الحساب" : "حفظ التعديل"}</button></footer>
        </form>
      </section>
    </div>}
  </section>;
}
