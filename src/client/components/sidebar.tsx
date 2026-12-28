import { AppNav } from "@clawnify/app/client";
import { useState } from "preact/hooks";
import { useApp } from "../context";
import { PanelLeft, CalendarClock, LayoutDashboard, Briefcase, Users, Wrench, Settings, CalendarDays, FileText, Package, UserRoundCog, ClipboardList, CircleDollarSign } from "lucide-preact";
import type { View } from "../types";

const navItems: { view: View; path: string; label: string; icon: typeof LayoutDashboard }[] = [
  { view: "dashboard", path: "/", label: "لوحة التحكم", icon: LayoutDashboard },
  { view: "schedule", path: "/schedule", label: "الجدول", icon: CalendarDays },
  { view: "jobs", path: "/jobs", label: "الطلبات", icon: Briefcase },
  { view: "orders", path: "/orders", label: "طلبات AHLI", icon: ClipboardList },
  { view: "finance", path: "/finance", label: "الإدارة المالية", icon: CircleDollarSign },
  { view: "customers", path: "/customers", label: "العملاء", icon: Users },
  { view: "technicians", path: "/technicians", label: "الفنيون", icon: Wrench },
  { view: "providers", path: "/providers", label: "مقدمو الخدمات", icon: UserRoundCog },
  { view: "invoices", path: "/invoices", label: "الفواتير", icon: FileText },
  { view: "materials", path: "/materials", label: "المواد", icon: Package },
  { view: "services", path: "/services", label: "أنواع الخدمات", icon: Settings },
];

export function Sidebar({ currentView }: { currentView: View }) {
  const { navigate, stats, liveDataLoaded } = useApp();

  const [collapsed, setCollapsed] = useState(false);

  // One <AppNav>: inside Clawnify the dashboard draws this navigation, and
  // anywhere else the app's own sidebar below is drawn from it.
  const icons = ["home", "calendar-days", "briefcase", "clipboard-list", "circle-dollar-sign", "users", "settings", "users", "file-text", "package", "settings"];
  return <AppNav title="إدارة الخدمات الميدانية" icon="settings" active={currentView === "assets" ? "customers" : currentView}
    groups={[{ items: navItems.map((item, index) => ({
      id: item.view, label: item.label, href: item.path, icon: icons[index],
      home: item.view === "dashboard",
      count: item.view === "jobs" ? stats.jobs || undefined
        : item.view === "customers" ? stats.customers || undefined
        : item.view === "invoices" ? stats.invoices_outstanding || undefined : undefined,
    })) }]}
    onNavigate={item => navigate(item.href ?? "/")}
    standalone={(nav) => (
    <aside class={`sidebar ${collapsed ? "collapsed" : ""}`}>
      <div class="sidebar-brand">
        <div class="sidebar-brand-icon">
          <CalendarClock size={16} />
        </div>
        <span class="sidebar-brand-name">أهلي</span>
        <button class="btn-icon" aria-label={collapsed ? "توسيع القائمة الجانبية" : "طيّ القائمة الجانبية"} onClick={() => setCollapsed(!collapsed)}><PanelLeft size={16} /></button>
      </div>
      <nav class="sidebar-nav">
        <div class="sidebar-section-title">القائمة</div>
        {navItems.map((item) => (
          <button
            key={item.view}
            title={item.label}
            aria-current={(currentView === item.view || (currentView === "assets" && item.view === "customers")) ? "page" : undefined}
            class={`sidebar-item ${(currentView === item.view || (currentView === "assets" && item.view === "customers")) ? "active" : ""}`}
            onClick={() => navigate(item.path)}
          >
            <item.icon size={16} />
            <span>{item.label}</span>
            {item.view === "jobs" && stats.jobs > 0 && (
              <span class="sidebar-badge">{stats.jobs}</span>
            )}
            {item.view === "customers" && stats.customers > 0 && (
              <span class="sidebar-badge">{stats.customers}</span>
            )}
            {item.view === "invoices" && stats.invoices_outstanding > 0 && (
              <span class="sidebar-badge">{stats.invoices_outstanding}</span>
            )}
          </button>
        ))}
      </nav>
      {/* أُزيلت البطاقة الترويجية الخارجية حتى تبقى الواجهة باللغة العربية. */}
      <div class="sidebar-footer">
        <div class="sidebar-stat">
          <span class="sidebar-stat-value">{liveDataLoaded ? stats.today_jobs : "—"}</span>
          <span class="sidebar-stat-label">اليوم</span>
        </div>
        <div class="sidebar-stat">
          <span class="sidebar-stat-value">{liveDataLoaded ? stats.upcoming_jobs : "—"}</span>
          <span class="sidebar-stat-label">القادمة</span>
        </div>
      </div>
    </aside>
    )} />;
}
