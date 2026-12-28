import { useState } from "preact/hooks";
import { useApp } from "../context";
import { useConnectivity } from "../hooks/use-connectivity";
import { isOfflineReadUnavailable } from "../offline";
import { CreateCustomer } from "./create-customer";
import { OfflineUnavailable } from "./offline-unavailable";
import { Pagination } from "./pagination";
import { Plus, Search, Trash2 } from "lucide-preact";

export function CustomerList() {
  const {
    customers, customersPag, setCustomersPage, customersSearch, setCustomersSearch,
    navigate, deleteCustomer, isAgent, liveDataLoaded,
  } = useApp();
  const { readOnly } = useConnectivity();
  const [showCreate, setShowCreate] = useState(false);

  if (isOfflineReadUnavailable(liveDataLoaded, readOnly)) {
    return (
      <div class="page">
        <div class="page-header">
          <h1>العملاء</h1>
        </div>
        <OfflineUnavailable
          title="العملاء"
          description="تبقى سجلات العملاء خارج الجهاز. افتح الجدول لعرض الزيارات وملفات الطلبات المحفوظة."
        />
      </div>
    );
  }

  return (
    <div class="page">
      <div class="page-header">
        <h1>العملاء</h1>
        <button class="btn btn-primary" disabled={readOnly} onClick={() => setShowCreate(true)}>
          <Plus size={16} /> New Customer
        </button>
      </div>

      <div class="toolbar">
        <div class="search-box">
          <Search size={14} class="search-icon" />
          <input
            type="text"
            placeholder="ابحث عن العملاء…"
            value={customersSearch}
            onInput={(e) => setCustomersSearch((e.target as HTMLInputElement).value)}
          />
        </div>
      </div>

      <div class="table-scroll">
        {customers.length === 0 ? (
          <div class="empty-state">
            <p>{customersSearch ? "لا يوجد عملاء يطابقون البحث." : "أضف عميلاً للبدء في جدولة الخدمات."}</p>
            <button class="btn" onClick={() => customersSearch ? setCustomersSearch("") : setShowCreate(true)}>
              {customersSearch ? "مسح البحث" : "إضافة أول عميل"}
            </button>
          </div>
        ) : (
          <table class="table">
            <thead>
              <tr>
                <th>الاسم</th>
                <th>الهاتف</th>
                <th>البريد الإلكتروني</th>
                <th>العنوان</th>
                <th>الطلبات</th>
                {isAgent && <th>الإجراءات</th>}
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => (
                <tr key={c.id} class="table-row clickable" onClick={() => navigate(`/customers/${c.id}`)}>
                  <td class="text-bold">{c.name}</td>
                  <td class="text-muted">{c.phone || "—"}</td>
                  <td class="text-muted">{c.email || "—"}</td>
                  <td class="text-muted">{[c.address, c.city, c.state].filter(Boolean).join(", ") || "—"}</td>
                  <td>{c.job_count || 0}</td>
                  {isAgent && (
                    <td>
                      <button
                        class="btn-icon danger"
                        onClick={(e) => { e.stopPropagation(); deleteCustomer(c.id); }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Pagination pag={customersPag} setPage={setCustomersPage} />
      {showCreate && <CreateCustomer onClose={() => setShowCreate(false)} />}
    </div>
  );
}
