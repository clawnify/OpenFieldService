import { StatusBadge } from "./status-badge";
import { OfflineUnavailable } from "./offline-unavailable";
import { calendarDate } from "../calendar";
import { useApp } from "../context";
import { useConnectivity } from "../hooks/use-connectivity";
import { isOfflineReadUnavailable } from "../offline";
import { Briefcase, Users, CalendarCheck, DollarSign, Clock, CheckCircle, FileText, AlertCircle } from "lucide-preact";

export function Dashboard() {
  const { stats, navigate, jobs, scheduleJobs, liveDataLoaded } = useApp();
  const { readOnly } = useConnectivity();
  const offlineUnavailable = isOfflineReadUnavailable(liveDataLoaded, readOnly);

  const todayStr = calendarDate(new Date());
  const sourceJobs = liveDataLoaded ? jobs : scheduleJobs;
  const todayJobs = sourceJobs.filter((j) => j.scheduled_date === todayStr && j.status !== "cancelled");

  return (
    <div class="page">
      <div class="page-header">
        <h1>لوحة التحكم</h1>
      </div>

      {offlineUnavailable ? (
        <OfflineUnavailable
          title="لوحة التحكم"
          description="تبقى الإجماليات وأعداد العملاء والإيرادات خارج الجهاز. يظل الجدول وملفات الطلبات المحفوظة متاحة."
        />
      ) : (
        <div class="stats-grid">
        <button class="stat-card" onClick={() => navigate("/jobs")}>
          <div class="stat-icon">
            <Briefcase size={20} />
          </div>
          <div class="stat-info">
            <div class="stat-value">{stats.jobs}</div>
            <div class="stat-label">إجمالي الطلبات</div>
          </div>
        </button>
        <button class="stat-card" onClick={() => navigate("/customers")}>
          <div class="stat-icon">
            <Users size={20} />
          </div>
          <div class="stat-info">
            <div class="stat-value">{stats.customers}</div>
            <div class="stat-label">العملاء</div>
          </div>
        </button>
        <button class="stat-card" onClick={() => navigate("/schedule")}>
          <div class="stat-icon">
            <Clock size={20} />
          </div>
          <div class="stat-info">
            <div class="stat-value">{stats.today_jobs}</div>
            <div class="stat-label">طلبات اليوم</div>
          </div>
        </button>
        <div class="stat-card">
          <div class="stat-icon">
            <CalendarCheck size={20} />
          </div>
          <div class="stat-info">
            <div class="stat-value">{stats.upcoming_jobs}</div>
            <div class="stat-label">القادمة</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon">
            <CheckCircle size={20} />
          </div>
          <div class="stat-info">
            <div class="stat-value">{stats.completed_jobs}</div>
            <div class="stat-label">مكتملة</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon">
            <DollarSign size={20} />
          </div>
          <div class="stat-info">
            <div class="stat-value">${stats.revenue.toLocaleString("ar-SY-u-nu-latn")}</div>
            <div class="stat-label">الإيرادات</div>
          </div>
        </div>
        <button class="stat-card" onClick={() => navigate("/invoices")}>
          <div class="stat-icon">
            <FileText size={20} />
          </div>
          <div class="stat-info">
            <div class="stat-value">{stats.invoices_outstanding}</div>
            <div class="stat-label">الفواتير غير المسددة</div>
          </div>
        </button>
        {stats.invoices_overdue > 0 && (
          <button class="stat-card" onClick={() => navigate("/invoices")}>
            <div class="stat-icon">
              <AlertCircle size={20} />
            </div>
            <div class="stat-info">
              <div class="stat-value">{stats.invoices_overdue}</div>
              <div class="stat-label">متأخرة</div>
            </div>
          </button>
        )}
      </div>
      )}

      {todayJobs.length > 0 && (
        <div class="section">
          <h2 class="section-title">جدول اليوم</h2>
          <div class="table-scroll">
            <table class="table">
              <thead>
                <tr>
                  <th>الوقت</th>
                  <th>الطلب</th>
                  <th>العميل</th>
                  <th>الفني</th>
                  <th>الحالة</th>
                </tr>
              </thead>
              <tbody>
                {todayJobs.map((job) => (
                  <tr key={job.id} class="table-row clickable" onClick={() => navigate(`/jobs/${job.id}`)}>
                    <td class="text-muted">{job.scheduled_time}</td>
                    <td><span class="identifier">{job.identifier}</span></td>
                    <td>{job.customer_name}</td>
                    <td>
                      {job.technician_name ? (
                        <span class="tech-pill" style={{ borderColor: job.technician_color || "var(--text-muted)" }}>
                          <span class="tech-dot" style={{ background: job.technician_color || "var(--text-muted)" }} />
                          {job.technician_name}
                        </span>
                      ) : (
                        <span class="text-muted">غير معيّن</span>
                      )}
                    </td>
                    <td>
                      <StatusBadge status={job.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
