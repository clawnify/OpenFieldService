import { serviceTypeLabel } from "../labels";
import { useState } from "preact/hooks";
import { useApp } from "../context";
import { useConnectivity } from "../hooks/use-connectivity";
import { isOfflineReadUnavailable } from "../offline";
import { CreateServiceType } from "./create-service-type";
import { OfflineUnavailable } from "./offline-unavailable";
import { Plus, Trash2, Edit3 } from "lucide-preact";

export function ServiceTypeList() {
  const { serviceTypes, updateServiceType, deleteServiceType, isAgent, liveDataLoaded } = useApp();
  const { readOnly } = useConnectivity();
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", description: "", default_duration: 60, default_price: 0, color: "#6b7280" });

  const startEdit = (s: typeof serviceTypes[0]) => {
    setEditForm({
      name: s.name,
      description: s.description,
      default_duration: s.default_duration,
      default_price: s.default_price,
      color: s.color,
    });
    setEditingId(s.id);
  };

  const saveEdit = async (id: string) => {
    await updateServiceType(id, editForm);
    setEditingId(null);
  };

  if (isOfflineReadUnavailable(liveDataLoaded, readOnly)) {
    return (
      <div class="page">
        <div class="page-header">
          <h1>أنواع الخدمات</h1>
        </div>
        <OfflineUnavailable
          title="أنواع الخدمات"
          description="تبقى إعدادات دليل الخدمات خارج الجهاز. افتح الجدول لعرض الزيارات وملفات الطلبات المحفوظة."
        />
      </div>
    );
  }

  return (
    <div class="page">
      <div class="page-header">
        <h1>أنواع الخدمات</h1>
        <button class="btn btn-primary" disabled={readOnly} onClick={() => setShowCreate(true)}>
          <Plus size={16} /> إضافة نوع خدمة
        </button>
      </div>

      <div class="table-scroll">
        {serviceTypes.length === 0 ? (
          <div class="empty-state">
            <p>لا توجد أنواع خدمات بعد</p>
            <button class="btn" onClick={() => setShowCreate(true)}>
              Add your first service type
            </button>
          </div>
        ) : (
          <table class="table">
            <thead>
              <tr>
                <th>اللون</th>
                <th>الاسم</th>
                <th>الوصف</th>
                <th>المدة</th>
                <th>السعر الافتراضي</th>
                <th>الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {serviceTypes.map((s) => (
                <tr key={s.id} class="table-row">
                  {editingId === s.id ? (
                    <>
                      <td>
                        <input type="color" value={editForm.color} onChange={(e) => setEditForm({ ...editForm, color: (e.target as HTMLInputElement).value })} style={{ width: 32, height: 24 }} />
                      </td>
                      <td><input type="text" value={editForm.name} onInput={(e) => setEditForm({ ...editForm, name: (e.target as HTMLInputElement).value })} class="inline-input" /></td>
                      <td><input type="text" value={editForm.description} onInput={(e) => setEditForm({ ...editForm, description: (e.target as HTMLInputElement).value })} class="inline-input" /></td>
                      <td><input type="number" value={editForm.default_duration} onInput={(e) => setEditForm({ ...editForm, default_duration: parseInt((e.target as HTMLInputElement).value, 10) || 0 })} class="inline-input" style={{ width: 80 }} /></td>
                      <td><input type="number" step="0.01" value={editForm.default_price} onInput={(e) => setEditForm({ ...editForm, default_price: parseFloat((e.target as HTMLInputElement).value) || 0 })} class="inline-input" style={{ width: 100 }} /></td>
                      <td>
                        <div class="action-btns">
                          <button class="btn btn-sm" onClick={() => saveEdit(s.id)}>حفظ</button>
                          <button class="btn btn-sm" onClick={() => setEditingId(null)}>إلغاء</button>
                        </div>
                      </td>
                    </>
                  ) : (
                    <>
                      <td><span class="color-swatch" style={{ background: s.color }} /></td>
                      <td class="text-bold">{serviceTypeLabel(s.name)}</td>
                      <td class="text-muted">{s.description || "—"}</td>
                      <td>{s.default_duration} دقيقة</td>
                      <td>${s.default_price.toFixed(2)}</td>
                      <td>
                        <div class="action-btns">
                          <button class="btn-icon" onClick={() => startEdit(s)}><Edit3 size={14} /></button>
                          {isAgent && (
                            <button class="btn-icon danger" onClick={() => deleteServiceType(s.id)}><Trash2 size={14} /></button>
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

      {showCreate && <CreateServiceType onClose={() => setShowCreate(false)} />}
    </div>
  );
}
