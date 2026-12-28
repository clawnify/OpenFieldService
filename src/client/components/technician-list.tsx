import { useState } from "preact/hooks";
import { useApp } from "../context";
import { useConnectivity } from "../hooks/use-connectivity";
import { isOfflineReadUnavailable } from "../offline";
import { CreateTechnician } from "./create-technician";
import { OfflineUnavailable } from "./offline-unavailable";
import { Plus, Trash2, Edit3 } from "lucide-preact";

export function TechnicianList() {
  const { technicians, updateTechnician, deleteTechnician, isAgent, liveDataLoaded } = useApp();
  const { readOnly } = useConnectivity();
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", email: "", phone: "", color: "" });

  const startEdit = (t: typeof technicians[0]) => {
    setEditForm({ name: t.name, email: t.email, phone: t.phone, color: t.color });
    setEditingId(t.id);
  };

  const saveEdit = async (id: string) => {
    await updateTechnician(id, editForm);
    setEditingId(null);
  };

  if (isOfflineReadUnavailable(liveDataLoaded, readOnly)) {
    return (
      <div class="page">
        <div class="page-header">
          <h1>الفنيون</h1>
        </div>
        <OfflineUnavailable
          title="الفنيون"
          description="تبقى سجلات الفريق خارج الجهاز. افتح الجدول لعرض الزيارات وملفات الطلبات المحفوظة."
        />
      </div>
    );
  }

  return (
    <div class="page">
      <div class="page-header">
        <h1>الفنيون</h1>
        <button class="btn btn-primary" disabled={readOnly} onClick={() => setShowCreate(true)}>
          <Plus size={16} /> إضافة فني
        </button>
      </div>

      <div class="table-scroll">
        {technicians.length === 0 ? (
          <div class="empty-state">
            <p>لا يوجد فنّيون بعد</p>
            <button class="btn" onClick={() => setShowCreate(true)}>
              Add your first technician
            </button>
          </div>
        ) : (
          <table class="table">
            <thead>
              <tr>
                <th>اللون</th>
                <th>الاسم</th>
                <th>البريد الإلكتروني</th>
                <th>الهاتف</th>
                <th>الطلبات النشطة</th>
                <th>الحالة</th>
                <th>الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {technicians.map((t) => (
                <tr key={t.id} class="table-row">
                  {editingId === t.id ? (
                    <>
                      <td>
                        <input type="color" value={editForm.color} onChange={(e) => setEditForm({ ...editForm, color: (e.target as HTMLInputElement).value })} style={{ width: 32, height: 24 }} />
                      </td>
                      <td><input type="text" value={editForm.name} onInput={(e) => setEditForm({ ...editForm, name: (e.target as HTMLInputElement).value })} class="inline-input" /></td>
                      <td><input type="email" value={editForm.email} onInput={(e) => setEditForm({ ...editForm, email: (e.target as HTMLInputElement).value })} class="inline-input" /></td>
                      <td><input type="tel" value={editForm.phone} onInput={(e) => setEditForm({ ...editForm, phone: (e.target as HTMLInputElement).value })} class="inline-input" /></td>
                      <td>{t.job_count || 0}</td>
                      <td>
                        <span class={`status-badge-sm ${t.active ? "active" : "inactive"}`}>
                          {t.active ? "نشط" : "غير نشط"}
                        </span>
                      </td>
                      <td>
                        <div class="action-btns">
                          <button class="btn btn-sm" onClick={() => saveEdit(t.id)}>حفظ</button>
                          <button class="btn btn-sm" onClick={() => setEditingId(null)}>إلغاء</button>
                        </div>
                      </td>
                    </>
                  ) : (
                    <>
                      <td><span class="color-swatch" style={{ background: t.color }} /></td>
                      <td class="text-bold">{t.name}</td>
                      <td class="text-muted">{t.email || "—"}</td>
                      <td class="text-muted">{t.phone || "—"}</td>
                      <td>{t.job_count || 0}</td>
                      <td>
                        <button
                          class={`status-badge-sm clickable ${t.active ? "active" : "inactive"}`}
                          onClick={() => updateTechnician(t.id, { active: t.active ? 0 : 1 })}
                        >
                          {t.active ? "نشط" : "غير نشط"}
                        </button>
                      </td>
                      <td>
                        <div class="action-btns">
                          <button class="btn-icon" onClick={() => startEdit(t)}><Edit3 size={14} /></button>
                          {isAgent && (
                            <button class="btn-icon danger" onClick={() => deleteTechnician(t.id)}><Trash2 size={14} /></button>
                          )}
                        </div>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showCreate && <CreateTechnician onClose={() => setShowCreate(false)} />}
    </div>
  );
}
