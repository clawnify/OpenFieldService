import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { useApp } from "../context";
import type { Asset, AssetHistory, Site } from "../types";
import { AssetForm } from "./equipment-forms";
import { Pagination } from "./pagination";
import { statusLabel } from "../labels";
import { CreateJob } from "./create-job";

export function AssetDetail({ id }: { id: string }) {
  const { navigate } = useApp();
  const [detail, setDetail] = useState<{ asset: Asset; site: Site } | null>(null);
  const [history, setHistory] = useState<AssetHistory[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [editSites, setEditSites] = useState<Site[] | null>(null);
  const [scheduling, setScheduling] = useState(false);
  useEffect(() => {
    let current = true;
    setError(""); setLoading(true);
    Promise.all([
      api<{ asset: Asset; site: Site }>("GET", `/api/assets/${id}`),
      api<{ history: AssetHistory[]; total: number }>("GET", `/api/assets/${id}/history?page=${page}`),
    ]).then(([d, h]) => { if (current) { setDetail(d); setHistory(h.history); setTotal(h.total); } })
      .catch((err) => { if (current) setError(err.message); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [id, page, revision]);
  const edit = async () => {
    try { const data = await api<{ sites: Site[] }>("GET", `/api/customers/${detail!.asset.customer_id}/sites`); setEditSites(data.sites); }
    catch (err) { setError((err as Error).message); }
  };
  return <div class="page equipment-page">
    <div class="page-header"><button class="btn" onClick={() => navigate(detail ? `/customers/${detail.asset.customer_id}` : "/customers")}>العودة إلى العميل</button>
      <div class="equipment-actions">
        <button class="btn" disabled={!detail || loading} onClick={edit}>تعديل المعدّة</button>
        <button class="btn btn-primary" disabled={!detail || loading || !!error} onClick={() => setScheduling(true)}>جدولة طلب</button>
      </div></div>
    {error && <p class="equipment-error" role="alert">{error} <button class="btn" onClick={() => setRevision((n) => n + 1)}>إعادة المحاولة</button></p>}
    {loading ? <p role="status">جارٍ تحميل المعدات…</p> : detail && <>
      <div class="equipment-record"><aside class="equipment-rail">
      <h1>{detail.asset.name}</h1><p class="text-muted">{detail.asset.customer_name} · {detail.asset.site_name}</p>
      <dl class="equipment-facts">{[
        ["الرقم التسلسلي", detail.asset.serial_number], ["الشركة المصنّعة", detail.asset.manufacturer], ["الطراز", detail.asset.model],
        ["حالة المعدّة", statusLabel(detail.asset.status)], ["تاريخ التركيب", detail.asset.installation_date], ["تاريخ بدء التشغيل", detail.asset.commissioning_date],
        ["بداية الضمان", detail.asset.warranty_start], ["نهاية الضمان", detail.asset.warranty_end],
      ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "غير مسجل"}</dd></div>)}</dl>
      {detail.asset.notes && <p class="detail-notes">{detail.asset.notes}</p>}
      <section class="detail-section"><h3>الموقع الحالي</h3><p>{detail.site.name} · {detail.site.address || "لا يوجد عنوان مسجل"}</p>
        <p>{[detail.site.contact_name, detail.site.contact_phone, detail.site.contact_email].filter(Boolean).join(" · ")}</p>
        <p class="text-muted">المنطقة الزمنية: {detail.site.timezone}</p>
        {detail.site.access_instructions && <p class="detail-notes"><strong>تعليمات الدخول: </strong>{detail.site.access_instructions}</p>}
        {detail.site.safety_notes && <p class="detail-notes"><strong>ملاحظات السلامة: </strong>{detail.site.safety_notes}</p>}
      </section>
      </aside><section class="detail-section equipment-timeline"><h3>Equipment history ({total})</h3>
        <ol class="equipment-history">{history.map((event) => <li key={event.id} class="card equipment-card">
          <div class="equipment-heading"><strong>{event.summary}</strong><time dateTime={event.created_at.replace(" ", "T") + "Z"}>{new Date(event.created_at.replace(" ", "T") + "Z").toLocaleString("ar-SY-u-nu-latn")}</time></div>
          {event.details && <p class="detail-notes">{event.details}</p>}
          {event.available_job_id && <button class="btn btn-sm" onClick={() => navigate(`/jobs/${event.available_job_id}`)}>عرض الطلب وقائمة التحقق والمواد</button>}
        </li>)}</ol>
        <Pagination pag={{ page, total, limit: 50 }} setPage={setPage} />
      </section></div>
    </>}
    {editSites && detail && <AssetForm customerId={detail.asset.customer_id} asset={detail.asset} sites={editSites} onClose={() => setEditSites(null)} onSaved={() => { setEditSites(null); setPage(1); setRevision((n) => n + 1); }} />}
    {scheduling && detail && <CreateJob initialAsset={detail.asset} onClose={() => setScheduling(false)} onCreated={(job) => navigate(`/jobs/${job.id}`)} />}
  </div>;
}
