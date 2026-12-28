import { useState } from "preact/hooks";
import { useApp } from "../context";
import { useConnectivity } from "../hooks/use-connectivity";
import { isOfflineReadUnavailable } from "../offline";
import { JobRow } from "./job-row";
import { CreateJob } from "./create-job";
import { OfflineUnavailable } from "./offline-unavailable";
import { Pagination } from "./pagination";
import { Plus, Search } from "lucide-preact";

const STATUSES: { value: string; label: string }[] = [
  { value: "", label: "الكل" },
  { value: "scheduled", label: "موعد التنفيذ" },
  { value: "confirmed", label: "مؤكد" },
  { value: "in_progress", label: "قيد التنفيذ" },
  { value: "completed", label: "مكتملة" },
  { value: "cancelled", label: "ملغي" },
];

export function JobList() {
  const {
    jobs, jobsPag, setJobsPage, jobsSearch, setJobsSearch,
    jobsStatusFilter, setJobsStatusFilter, isAgent, liveDataLoaded,
  } = useApp();
  const { readOnly } = useConnectivity();
  const [showCreate, setShowCreate] = useState(false);

  if (isOfflineReadUnavailable(liveDataLoaded || jobs.length > 0, readOnly)) {
    return (
      <div class="page">
        <div class="page-header">
          <h1>الطلبات</h1>
        </div>
        <OfflineUnavailable
          title="الطلبات"
          description="لا توجد طلبات محفوظة على هذا الجهاز بعد. افتح التطبيق مرة واحدة أثناء الاتصال لحفظ الطلبات للاستخدام دون اتصال."
        />
      </div>
    );
  }

  return (
    <div class="page">
      <div class="page-header">
        <h1>الطلبات</h1>
        <button class="btn btn-primary" disabled={readOnly} onClick={() => setShowCreate(true)}>
          <Plus size={16} /> New Job
        </button>
      </div>

      <div class="toolbar">
        <div class="search-box">
          <Search size={14} class="search-icon" />
          <input
            type="text"
            placeholder="ابحث في الطلبات…"
            value={jobsSearch}
            onInput={(e) => setJobsSearch((e.target as HTMLInputElement).value)}
          />
        </div>
        <div class="filter-group">
          {STATUSES.map((s) => (
            <button
              key={s.value}
              class={`filter-btn ${jobsStatusFilter === s.value ? "active" : ""}`}
              onClick={() => setJobsStatusFilter(s.value)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div class="table-scroll">
        {jobs.length === 0 ? (
          <div class="empty-state">
            <p>{jobsSearch || jobsStatusFilter ? "لا توجد طلبات تطابق عوامل التصفية." : "أنشئ أول طلب خدمة للبدء."}</p>
            <button class="btn" onClick={() => { if (jobsSearch || jobsStatusFilter) { setJobsSearch(""); setJobsStatusFilter(""); } else setShowCreate(true); }}>
              {jobsSearch || jobsStatusFilter ? "مسح عوامل التصفية" : "إنشاء أول طلب"}
            </button>
          </div>
        ) : (
          <table class="table">
            <thead>
              <tr>
                <th>المعرّف</th>
                <th>التاريخ</th>
                <th>الوقت</th>
                <th>العميل</th>
                <th>الخدمة</th>
                <th>الفني</th>
                <th>الحالة</th>
                <th class="text-right">السعر</th>
                {isAgent && <th>الإجراءات</th>}
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <JobRow key={job.id} job={job} />
              ))}
            </tbody>
            <tfoot><tr><td colSpan={7}>هذه الصفحة · {jobs.length} طلبات</td><td class="text-right">${jobs.reduce((total, job) => total + job.price, 0).toFixed(2)}</td>{isAgent && <td />}</tr></tfoot>
          </table>
        )}
      </div>

      <Pagination pag={jobsPag} setPage={setJobsPage} />
      {showCreate && <CreateJob onClose={() => setShowCreate(false)} />}
    </div>
  );
}
