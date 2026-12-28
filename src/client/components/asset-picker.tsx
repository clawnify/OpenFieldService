import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { useApp } from "../context";
import type { Asset, Job } from "../types";
import { useConnectivity } from "../hooks/use-connectivity";

export function AssetPicker({ customerId, value, onChange, initialAsset }: { customerId: string; value: string | null; onChange: (id: string | null) => void; initialAsset?: Asset }) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [search, setSearch] = useState("");
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    if (!customerId) { setAssets([]); return; }
    setLoading(true); setError("");
    api<{ assets: Asset[]; total: number }>("GET", `/api/customers/${customerId}/assets?${new URLSearchParams({ search })}`)
      .then((data) => { if (current) { setAssets(data.assets); setTotal(data.total); } })
      .catch((err) => { if (current) setError(err.message); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [customerId, search, revision]);
  return <div class="equipment-picker">
    <label class="form-group">البحث عن معدّة<input type="search" disabled={!customerId} value={search} placeholder="الاسم أو الرقم التسلسلي أو الطراز" onInput={(e) => setSearch(e.currentTarget.value)} /></label>
    <label class="form-group">المعدّة (اختياري)<select value={value ?? ""} disabled={!customerId || loading || !!error} onChange={(e) => onChange(e.currentTarget.value ? e.currentTarget.value : null)}>
      <option value="">دون معدّة — طلب مرتبط بالعميل فقط</option>
      {value != null && !assets.some((a) => a.id === value) && <option value={value}>{initialAsset?.id === value && initialAsset.customer_id === customerId ? `${initialAsset.name} · ${initialAsset.serial_number} · ${initialAsset.site_name}` : `المعدّة المرتبطة رقم ${value}`}</option>}
      {assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name} · {asset.serial_number} · {asset.site_name}{asset.status === "retired" ? " (مستبعدة من الخدمة)" : ""}</option>)}
    </select></label>
    {loading && <p role="status">جارٍ تحميل المعدات…</p>}
    {error && <p role="alert" class="equipment-error">{error} <button type="button" class="btn" onClick={() => setRevision((n) => n + 1)}>إعادة المحاولة</button></p>}
    {!loading && !error && total > 50 && <p class="text-muted">يُعرض أول 50 تطابقاً. ابحث بالرقم التسلسلي للعثور على المزيد.</p>}
  </div>;
}

export function JobEquipment({ job }: { job: Job }) {
  const { updateJob, navigate } = useApp();
  const { readOnly } = useConnectivity();
  const [value, setValue] = useState(job.asset_id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setValue(job.asset_id); }, [job.asset_id]);
  const save = async () => {
    setBusy(true); setError("");
    try { await updateJob(job.id, { asset_id: value }); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  if (readOnly) return <section class="detail-section equipment-section" aria-label="معدات الطلب"><h3>المعدّة</h3>
    {job.asset_id != null
      ? <button class="btn" onClick={() => navigate(`/assets/${job.asset_id}`)}>عرض المعدّة وسجلها</button>
      : <p class="text-muted">لا توجد معدّة مرتبطة.</p>}
    <p class="text-muted">أعد الاتصال بالإنترنت لتغيير ربط المعدّة.</p>
  </section>;
  return <section class="detail-section equipment-section" aria-label="معدات الطلب"><h3>المعدّة</h3>
    <fieldset disabled={busy}><AssetPicker customerId={job.customer_id} value={value} onChange={setValue} /></fieldset>
    <div class="equipment-actions">
      <button class="btn" disabled={busy || value === job.asset_id} onClick={save}>{busy ? "جارٍ الحفظ…" : "حفظ ربط المعدّة"}</button>
      {job.asset_id != null && <button class="btn" onClick={() => navigate(`/assets/${job.asset_id}`)}>عرض المعدّة وسجلها</button>}
    </div>
    <p class="text-muted">تغيير المعدّة المرتبطة لا يغيّر عنوان الطلب.</p>
    {error && <p class="equipment-error" role="alert">{error}</p>}
  </section>;
}
