import { StatusBadge } from "./status-badge";
import { OfflineUnavailable } from "./offline-unavailable";
import { useApp } from "../context";
import { useConnectivity } from "../hooks/use-connectivity";
import { isOfflineReadUnavailable } from "../offline";
import { Pagination } from "./pagination";
import { Trash2 } from "lucide-preact";

const STATUSES: { value: string; label: string }[] = [
  { value: "", label: "الكل" },
  { value: "draft", label: "مسودة" },
  { value: "sent", label: "مرسلة" },
  { value: "paid", label: "مسددة" },
  { value: "overdue", label: "متأخرة" },
  { value: "cancelled", label: "ملغي" },
];

export function InvoiceList() {
  const {
    invoices, invoicesPag, setInvoicesPage, invoicesStatusFilter, setInvoicesStatusFilter,
    navigate, deleteInvoice, isAgent, liveDataLoaded,
  } = useApp();
  const { readOnly } = useConnectivity();

  if (isOfflineReadUnavailable(liveDataLoaded, readOnly)) {
    return (
      <div class="page">
        <div class="page-header">
          <h1>الفواتير</h1>
        </div>
        <OfflineUnavailable
          title="الفواتير"
          description="تبقى سجلات الفوترة والفواتير خارج الجهاز. افتح الجدول لعرض الزيارات وملفات الطلبات المحفوظة."
        />
      </div>
    );
  }

  return (
    <div class="page">
      <div class="page-header">
        <h1>الفواتير</h1>
      </div>

      <div class="toolbar">
        <div class="filter-group">
          {STATUSES.map((s) => (
            <button
              key={s.value}
              class={`filter-btn ${invoicesStatusFilter === s.value ? "active" : ""}`}
              onClick={() => setInvoicesStatusFilter(s.value)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div class="table-scroll">
        {invoices.length === 0 ? (
          <div class="empty-state">
            <p>لا توجد فواتير بعد</p>
            <p class="text-muted">أنشئ الفواتير من الطلبات المكتملة</p>
          </div>
        ) : (
          <table class="table">
            <thead>
              <tr>
                <th>الفاتورة</th>
                <th>العميل</th>
                <th>الطلب</th>
                <th>الحالة</th>
                <th>تاريخ الاستحقاق</th>
                <th class="text-right">الإجمالي</th>
                {isAgent && <th>الإجراءات</th>}
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => {
                return (
                  <tr key={inv.id} class="table-row clickable" onClick={() => navigate(`/invoices/${inv.id}`)}>
                    <td><span class="identifier">{inv.identifier}</span></td>
                    <td>{inv.customer_name || "—"}</td>
                    <td class="text-muted">{inv.job_identifier || "—"}</td>
                    <td>
                      <StatusBadge status={inv.status} />
                    </td>
                    <td class="text-muted">{inv.due_date || "—"}</td>
                    <td class="text-bold text-right">${inv.total.toFixed(2)}</td>
                    {isAgent && (
                      <td>
                        <button class="btn-icon danger" onClick={(e) => { e.stopPropagation(); deleteInvoice(inv.id); }}>
                          <Trash2 size={14} />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr><td colSpan={5}>هذه الصفحة · {invoices.length} فواتير</td><td class="text-right">${invoices.reduce((total, invoice) => total + invoice.total, 0).toFixed(2)}</td>{isAgent && <td />}</tr></tfoot>
          </table>
        )}
      </div>

      <Pagination pag={invoicesPag} setPage={setInvoicesPage} />
    </div>
  );
}
