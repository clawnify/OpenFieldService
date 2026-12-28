import { reportLocation } from "@clawnify/app/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AppContext } from "./context";
import { useAppState } from "./hooks/use-app";
import { useConnectivity } from "./hooks/use-connectivity";
import { useRouter } from "./hooks/use-router";
import { shouldRedirectToScheduleOffline } from "./offline";
import { Sidebar } from "./components/sidebar";
import { Dashboard } from "./components/dashboard";
import { ScheduleView } from "./components/schedule-view";
import { JobList } from "./components/job-list";
import { JobDetail } from "./components/job-detail";
import { CustomerList } from "./components/customer-list";
import { CustomerDetail } from "./components/customer-detail";
import { TechnicianList } from "./components/technician-list";
import { ProviderList } from "./components/provider-list";
import { OrdersPage } from "./components/orders-page";
import { FinanceDashboard } from "./components/finance-dashboard";
import { ServiceTypeList } from "./components/service-type-list";
import { MaterialList } from "./components/material-list";
import { InvoiceList } from "./components/invoice-list";
import { InvoiceDetail } from "./components/invoice-detail";
import { AssetDetail } from "./components/asset-detail";
import { ErrorBanner } from "./components/error-banner";
import { OfflineBanner } from "./components/offline-banner";

export function App() {
  const isAgent = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.has("agent") || params.get("mode") === "agent";
  }, []);

  useEffect(() => {
    if (isAgent) {
      document.documentElement.setAttribute("data-agent", "");
    }
  }, [isAgent]);

  const { view, id, navigate: rawNavigate, replace } = useRouter();
  const userNavigatedRef = useRef(false);
  const navigate = useCallback((to: string) => {
    userNavigatedRef.current = true;
    rawNavigate(to);
  }, [rawNavigate]);
  const { readOnly } = useConnectivity();
  const appState = useAppState(isAgent, navigate);
  const [detailError, setDetailError] = useState<string | null>(null);
  useEffect(() => { reportLocation(window.location.pathname + window.location.search); }, [view, id]);

  // If the app booted on `/` while offline (including flaky Wi-Fi where
  // navigator.onLine started true), land on the cached Schedule view instead
  // of an unavailable Dashboard.
  useEffect(() => {
    if (
      !appState.loading &&
      !appState.liveDataLoaded &&
      readOnly &&
      !userNavigatedRef.current &&
      shouldRedirectToScheduleOffline(window.location.pathname, true)
    ) {
      replace("/schedule");
    }
  }, [appState.loading, appState.liveDataLoaded, readOnly, replace]);

  // Load detail when URL has an ID
  useEffect(() => {
    setDetailError(null);
    if (view === "jobs" && id) {
      appState.selectJob(id).then((job) => {
        if (job?.order_status) navigate(`/orders/${id}`);
      }).catch((err) => setDetailError((err as Error).message));
    } else if (view === "customers" && id) {
      appState.selectCustomer(id).catch((err) => setDetailError((err as Error).message));
    } else if (view === "invoices" && id) {
      appState.selectInvoice(id).catch((err) => setDetailError((err as Error).message));
    }
  }, [view, id]); // eslint-disable-line react-hooks/exhaustive-deps

  const renderMain = () => {
    if (view === "orders") return <OrdersPage key={id || "list"} id={id} />;
    if (view === "finance") return <FinanceDashboard />;
    if (view === "assets" && id) return <AssetDetail key={id} id={id} />;
    if (view === "jobs" && id) {
      if (appState.selectedJob) return <JobDetail />;
      return <div class="page"><div class="empty-state" role={detailError ? "alert" : "status"}>
        <h2>{detailError ? "الطلب غير متاح" : "جارٍ تحميل الطلب…"}</h2>
        {detailError && <p>{detailError}</p>}
        {detailError && <button class="btn" onClick={() => navigate("/schedule")}>العودة إلى الجدول</button>}
      </div></div>;
    }
    if (view === "customers" && id) {
      if (appState.selectedCustomer) return <CustomerDetail />;
      return <div class="page"><div class="empty-state" role={detailError ? "alert" : "status"}>
        <h2>{detailError ? "العميل غير متاح" : "جارٍ تحميل بيانات العميل…"}</h2>
        {detailError && <p>{detailError}</p>}
        {detailError && <button class="btn" onClick={() => navigate("/schedule")}>العودة إلى الجدول</button>}
      </div></div>;
    }
    if (view === "invoices" && id) {
      if (appState.selectedInvoice) return <InvoiceDetail />;
      return <div class="page"><div class="empty-state" role={detailError ? "alert" : "status"}>
        <h2>{detailError ? "الفاتورة غير متاحة" : "جارٍ تحميل الفاتورة…"}</h2>
        {detailError && <p>{detailError}</p>}
        {detailError && <button class="btn" onClick={() => navigate("/schedule")}>العودة إلى الجدول</button>}
      </div></div>;
    }
    switch (view) {
      case "schedule": return <ScheduleView />;
      case "jobs": return <JobList />;
      case "customers": return <CustomerList />;
      case "technicians": return <TechnicianList />;
      case "providers": return <ProviderList />;
      case "services": return <ServiceTypeList />;
      case "materials": return <MaterialList />;
      case "invoices": return <InvoiceList />;
      default: return <Dashboard />;
    }
  };

  return (
    <AppContext.Provider value={appState}>
      <div class="layout">
        <Sidebar currentView={view} />
        <main class="main-content">
          <OfflineBanner />
          {appState.loading ? (
            <div class="loading-text">جارٍ التحميل…</div>
          ) : (
            renderMain()
          )}
        </main>
      </div>
      <ErrorBanner />
    </AppContext.Provider>
  );
}
