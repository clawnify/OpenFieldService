import { calendarDate, weekRange } from "../calendar";
import { useState, useCallback, useEffect, useMemo, useRef } from "preact/hooks";
import { api, OfflineError } from "../api";
import {
  announceOfflineSyncResult,
  applyOutboxToJob,
  applyOutboxToJobs,
  enqueueOfflineMutation,
  flushOfflineOutbox,
  isOfflineOutboxSupported,
  isOfflineStorageEnabled,
  listOfflineMutations,
  OFFLINE_SYNC_COMPLETE_EVENT,
  selectOfflinePrefetchIds,
  selectSchedulePrefetchIds,
  subscribeOfflineOutbox,
  type FlushOutboxResult,
  type QueuedMutation,
} from "../offline";
import type {
  Job, Customer, Technician, ServiceType, Material, Invoice, Stats, PaginatedState,
  CustomerLookup, TechnicianLookup, Priority,
} from "../types";
import type { AppContextValue } from "../context";

export function useAppState(isAgent: boolean, navigate: (to: string) => void): AppContextValue {
  const [stats, setStats] = useState<Stats>({ jobs: 0, customers: 0, technicians: 0, service_types: 0, today_jobs: 0, upcoming_jobs: 0, completed_jobs: 0, revenue: 0, invoices_outstanding: 0, invoices_overdue: 0 });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [liveDataLoaded, setLiveDataLoaded] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  // Jobs
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobsPag, setJobsPag] = useState<PaginatedState>({ page: 1, limit: 50, total: 0 });
  const [jobsSearch, setJobsSearch] = useState("");
  const [jobsStatusFilter, setJobsStatusFilter] = useState("");
  const [selectedJob, setSelectedJob] = useState<Job | null>(null);

  // Customers
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customersPag, setCustomersPag] = useState<PaginatedState>({ page: 1, limit: 50, total: 0 });
  const [customersSearch, setCustomersSearch] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [selectedCustomerJobs, setSelectedCustomerJobs] = useState<Job[]>([]);

  // Technicians, Service Types, Materials
  const [technicians, setTechnicians] = useState<Technician[]>([]);
  const [serviceTypes, setServiceTypes] = useState<ServiceType[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);

  // Invoices
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invoicesPag, setInvoicesPag] = useState<PaginatedState>({ page: 1, limit: 50, total: 0 });
  const [invoicesStatusFilter, setInvoicesStatusFilter] = useState("");
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);

  // Schedule
  const [monday, sunday] = weekRange();
  const [scheduleStart, setScheduleStart] = useState(monday);
  const [scheduleEnd, setScheduleEnd] = useState(sunday);
  const [scheduleJobs, setScheduleJobs] = useState<Job[]>([]);

  // Lookups
  const [customerLookup, setCustomerLookup] = useState<CustomerLookup[]>([]);
  const [technicianLookup, setTechnicianLookup] = useState<TechnicianLookup[]>([]);

  // Offline mutation outbox overlay state
  const [outboxMutations, setOutboxMutations] = useState<QueuedMutation[]>([]);
  const prefetchedJobIdsRef = useRef<Set<string>>(new Set());
  const selectedJobIdRef = useRef<string | null>(null);
  selectedJobIdRef.current = selectedJob?.id ?? null;

  const prefetchJobPackets = useCallback((ids: string[]) => {
    if (!navigator.onLine || ids.length === 0) return;
    void isOfflineStorageEnabled()
      .then((enabled) => {
        if (!enabled) return;
        const fresh = ids.filter((id) => !prefetchedJobIdsRef.current.has(id));
        if (fresh.length === 0) return;
        for (const id of fresh) prefetchedJobIdsRef.current.add(id);
        return Promise.allSettled(
          fresh.map((id) =>
            api<{ job: Job }>("GET", `/api/jobs/${id}`).catch(() => {
              prefetchedJobIdsRef.current.delete(id);
            }),
          ),
        );
      })
      .catch(() => undefined);
  }, []);

  // ── Fetch helpers ──

  const fetchStats = useCallback(async () => {
    const data = await api<Stats>("GET", "/api/stats");
    setStats(data);
  }, []);

  const fetchJobs = useCallback(async (pag: PaginatedState, search: string, status: string) => {
    const params = new URLSearchParams({ page: String(pag.page), limit: String(pag.limit) });
    if (search) params.set("search", search);
    if (status) params.set("status", status);
    const data = await api<{ jobs: Job[]; total: number }>("GET", `/api/jobs?${params}`);
    setJobs(data.jobs);
    setJobsPag((prev) => ({ ...prev, total: data.total }));
    if (pag.page === 1 && !search && !status && navigator.onLine) {
      const today = calendarDate(new Date());
      prefetchJobPackets(selectOfflinePrefetchIds([], data.jobs, today, 30));
    }
  }, [prefetchJobPackets]);

  const fetchCustomers = useCallback(async (pag: PaginatedState, search: string) => {
    const params = new URLSearchParams({ page: String(pag.page), limit: String(pag.limit) });
    if (search) params.set("search", search);
    const data = await api<{ customers: Customer[]; total: number }>("GET", `/api/customers?${params}`);
    setCustomers(data.customers);
    setCustomersPag((prev) => ({ ...prev, total: data.total }));
  }, []);

  const fetchTechnicians = useCallback(async () => {
    const data = await api<{ technicians: Technician[] }>("GET", "/api/technicians");
    setTechnicians(data.technicians);
  }, []);

  const fetchServiceTypes = useCallback(async () => {
    const data = await api<{ service_types: ServiceType[] }>("GET", "/api/service-types");
    setServiceTypes(data.service_types);
  }, []);

  const fetchMaterials = useCallback(async () => {
    const data = await api<{ materials: Material[] }>("GET", "/api/materials");
    setMaterials(data.materials);
  }, []);

  const fetchInvoices = useCallback(async (pag: PaginatedState, status: string) => {
    const params = new URLSearchParams({ page: String(pag.page), limit: String(pag.limit) });
    if (status) params.set("status", status);
    const data = await api<{ invoices: Invoice[]; total: number }>("GET", `/api/invoices?${params}`);
    setInvoices(data.invoices);
    setInvoicesPag((prev) => ({ ...prev, total: data.total }));
  }, []);

  const fetchSchedule = useCallback(async (start: string, end: string) => {
    try {
      const data = await api<{ jobs: Job[] }>("GET", `/api/schedule?start=${start}&end=${end}`);
      setScheduleJobs(data.jobs);
      setScheduleError(null);
      const today = calendarDate(new Date());
      if (today >= start && today <= end && navigator.onLine) {
        prefetchJobPackets(selectSchedulePrefetchIds(data.jobs, today, 20));
      }
    } catch (err) {
      setScheduleError((err as Error).message);
      throw err;
    }
  }, []);

  const fetchLookups = useCallback(async () => {
    const [c, t] = await Promise.allSettled([
      api<{ customers: CustomerLookup[] }>("GET", "/api/customers/all"),
      api<{ technicians: TechnicianLookup[] }>("GET", "/api/technicians/all"),
    ]);
    if (c.status === "fulfilled") setCustomerLookup(c.value.customers);
    if (t.status === "fulfilled") setTechnicianLookup(t.value.technicians);
    if (c.status === "rejected" && t.status === "rejected") throw t.reason;
  }, []);

  const jobsQueryRef = useRef({ pag: jobsPag, search: jobsSearch, status: jobsStatusFilter });
  jobsQueryRef.current = { pag: jobsPag, search: jobsSearch, status: jobsStatusFilter };
  const customersQueryRef = useRef({ pag: customersPag, search: customersSearch });
  customersQueryRef.current = { pag: customersPag, search: customersSearch };
  const invoicesQueryRef = useRef({ pag: invoicesPag, status: invoicesStatusFilter });
  invoicesQueryRef.current = { pag: invoicesPag, status: invoicesStatusFilter };
  const scheduleRangeRef = useRef({ start: scheduleStart, end: scheduleEnd });
  scheduleRangeRef.current = { start: scheduleStart, end: scheduleEnd };

  const loadAll = useCallback(async (showSpinner: boolean): Promise<boolean> => {
    if (showSpinner) setLoading(true);
    try {
      const [scheduleResult, ...liveResults] = await Promise.allSettled([
        fetchSchedule(scheduleRangeRef.current.start, scheduleRangeRef.current.end),
        fetchStats(),
        fetchJobs(jobsQueryRef.current.pag, jobsQueryRef.current.search, jobsQueryRef.current.status),
        fetchCustomers(customersQueryRef.current.pag, customersQueryRef.current.search),
        fetchTechnicians(),
        fetchServiceTypes(),
        fetchMaterials(),
        fetchInvoices(invoicesQueryRef.current.pag, invoicesQueryRef.current.status),
        fetchLookups(),
      ]);
      const anyLiveSucceeded = liveResults.some((r) => r.status === "fulfilled");
      if (anyLiveSucceeded) {
        setLiveDataLoaded(true);
        setError(null);
      }
      const unexpectedError = [scheduleResult, ...liveResults].find(
        (r): r is PromiseRejectedResult =>
          r.status === "rejected" && !(r.reason instanceof OfflineError) && navigator.onLine,
      );
      if (unexpectedError) {
        setError((unexpectedError.reason as Error).message);
      }
      return anyLiveSucceeded;
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [fetchSchedule, fetchStats, fetchJobs, fetchCustomers, fetchTechnicians, fetchServiceTypes, fetchMaterials, fetchInvoices, fetchLookups]);

  const retryLoad = useCallback(async (): Promise<boolean> => {
    return loadAll(false);
  }, [loadAll]);

  // ── Initial load & reconnect ──

  const didMountJobs = useRef(false);
  const didMountCustomers = useRef(false);
  const didMountInvoices = useRef(false);
  const didMountSchedule = useRef(false);

  const refreshAfterSync = useCallback(async () => {
    await loadAll(false);
    const openId = selectedJobIdRef.current;
    if (openId) {
      const detail = await api<{ job: Job }>("GET", `/api/jobs/${openId}`).catch(() => null);
      if (detail) setSelectedJob(detail.job);
    }
  }, [loadAll]);

  const flushAndRefresh = useCallback(async () => {
    if (!isOfflineOutboxSupported() || !navigator.onLine) return false;
    try {
      const res = await flushOfflineOutbox();
      announceOfflineSyncResult(res);
      if (res.synced > 0) {
        await refreshAfterSync();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, [refreshAfterSync]);

  useEffect(() => {
    let active = true;
    const reloadOutbox = () => {
      void listOfflineMutations()
        .then((items) => {
          if (active) setOutboxMutations(items);
        })
        .catch(() => {
          if (active) setOutboxMutations([]);
        });
    };
    const onSyncComplete = (ev: Event) => {
      if (!active) return;
      const detail = (ev as CustomEvent<FlushOutboxResult>).detail;
      if (detail && detail.synced > 0) {
        void refreshAfterSync();
      }
    };
    const unsub = subscribeOfflineOutbox(reloadOutbox);
    reloadOutbox();
    void loadAll(true).then(() => {
      if (navigator.onLine) void flushAndRefresh();
    });
    const onOnline = () => {
      void flushAndRefresh().then((didRefresh) => {
        if (!didRefresh) void loadAll(false);
      });
    };
    window.addEventListener("online", onOnline);
    window.addEventListener(OFFLINE_SYNC_COMPLETE_EVENT, onSyncComplete);
    return () => {
      active = false;
      unsub();
      window.removeEventListener("online", onOnline);
      window.removeEventListener(OFFLINE_SYNC_COMPLETE_EVENT, onSyncComplete);
    };
  }, [loadAll, flushAndRefresh, refreshAfterSync]);

  useEffect(() => {
    if (!didMountJobs.current) { didMountJobs.current = true; return; }
    fetchJobs(jobsPag, jobsSearch, jobsStatusFilter).catch((err) => setError((err as Error).message));
  }, [jobsPag.page, jobsSearch, jobsStatusFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!didMountCustomers.current) { didMountCustomers.current = true; return; }
    fetchCustomers(customersPag, customersSearch).catch((err) => setError((err as Error).message));
  }, [customersPag.page, customersSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!didMountInvoices.current) { didMountInvoices.current = true; return; }
    fetchInvoices(invoicesPag, invoicesStatusFilter).catch((err) => setError((err as Error).message));
  }, [invoicesPag.page, invoicesStatusFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!didMountSchedule.current) { didMountSchedule.current = true; return; }
    fetchSchedule(scheduleStart, scheduleEnd).catch((err) => setError((err as Error).message));
  }, [scheduleStart, scheduleEnd]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Jobs CRUD ──

  const setJobsPage = useCallback((page: number) => setJobsPag((p) => ({ ...p, page })), []);

  const addJob = useCallback(async (data: {
    customer_id: string; asset_id?: string | null; technician_id?: string | null; provider_id?: string | null; service_type_id?: string | null;
    scheduled_date: string; scheduled_time?: string; duration?: number; price?: number;
    address?: string; notes?: string; priority?: Priority; is_recurring?: number; recurrence_interval?: string;
  }) => {
    const job = await api<Job>("POST", "/api/jobs", data);
    try {
      await Promise.all([fetchJobs(jobsPag, jobsSearch, jobsStatusFilter), fetchStats(), fetchSchedule(scheduleStart, scheduleEnd)]);
    } catch {
      setError(`تم إنشاء الطلب ${job.identifier}، لكن تعذّر تحديث بعض القوائم. أعد تحميل الصفحة لتحديثها.`);
    }
    return job;
  }, [jobsPag, jobsSearch, jobsStatusFilter, scheduleStart, scheduleEnd, fetchJobs, fetchStats, fetchSchedule]);

  const effectiveJobs = useMemo(
    () => applyOutboxToJobs(jobs, outboxMutations, technicianLookup),
    [jobs, outboxMutations, technicianLookup],
  );

  const effectiveScheduleJobs = useMemo(
    () => applyOutboxToJobs(scheduleJobs, outboxMutations, technicianLookup),
    [scheduleJobs, outboxMutations, technicianLookup],
  );

  const effectiveSelectedJob = useMemo(
    () =>
      selectedJob
        ? applyOutboxToJob(selectedJob, outboxMutations, { technicians: technicianLookup, materials })
        : null,
    [selectedJob, outboxMutations, technicianLookup, materials],
  );

  const enqueueIfOffline = useCallback(
    async (
      input: {
        method: "POST" | "PUT" | "PATCH" | "DELETE";
        url: string;
        body?: unknown;
        entityKey: string;
        label: string;
      },
      onlineWrite: () => Promise<void>,
      onlineRefresh: () => Promise<void>,
    ) => {
      if (!navigator.onLine && isOfflineOutboxSupported()) {
        await enqueueOfflineMutation(input);
        return;
      }
      try {
        await onlineWrite();
      } catch (err) {
        if (err instanceof OfflineError && err.kind === "write" && isOfflineOutboxSupported()) {
          await enqueueOfflineMutation(input);
          return;
        }
        throw err;
      }
      // Write already succeeded on the server; never re-enqueue if a follow-up GET fails.
      await onlineRefresh().catch(() => undefined);
    },
    [],
  );

  const updateJob = useCallback(async (id: string, data: Partial<Job>) => {
    const canQueue = Object.keys(data).every((k) => k === "status" || k === "technician_id");
    const refresh = async () => {
      await fetchJobs(jobsPag, jobsSearch, jobsStatusFilter);
      if (selectedJob && selectedJob.id === id) {
        const res = await api<{ job: Job }>("GET", `/api/jobs/${id}`);
        setSelectedJob(res.job);
      }
      await Promise.all([fetchStats(), fetchSchedule(scheduleStart, scheduleEnd)]);
    };
    if (!canQueue) {
      await api("PUT", `/api/jobs/${id}`, data);
      await refresh();
      return;
    }
    const label = data.status
      ? `Set job status to ${data.status.replace("_", " ")}`
      : "technician_id" in data
        ? "Update assigned technician"
        : "Update job";
    await enqueueIfOffline(
      { method: "PUT", url: `/api/jobs/${id}`, body: data, entityKey: `job:${id}`, label },
      () => api("PUT", `/api/jobs/${id}`, data).then(() => undefined),
      refresh,
    );
  }, [enqueueIfOffline, jobsPag, jobsSearch, jobsStatusFilter, selectedJob, scheduleStart, scheduleEnd, fetchJobs, fetchStats, fetchSchedule]);

  const deleteJob = useCallback(async (id: string) => {
    await api("DELETE", `/api/jobs/${id}`);
    if (selectedJob && selectedJob.id === id) { setSelectedJob(null); navigate("/jobs"); }
    await fetchJobs(jobsPag, jobsSearch, jobsStatusFilter);
    await Promise.all([fetchStats(), fetchSchedule(scheduleStart, scheduleEnd)]);
  }, [jobsPag, jobsSearch, jobsStatusFilter, selectedJob, scheduleStart, scheduleEnd, navigate, fetchJobs, fetchStats, fetchSchedule]);

  const selectJob = useCallback(async (id: string | null) => {
    if (id === null) { setSelectedJob(null); return null; }
    setSelectedJob(null);
    const res = await api<{ job: Job }>("GET", `/api/jobs/${id}`);
    setSelectedJob(res.job);
    return res.job;
  }, []);

  const addJobNote = useCallback(async (jobId: string, content: string) => {
    await enqueueIfOffline(
      { method: "POST", url: `/api/jobs/${jobId}/notes`, body: { content }, entityKey: `job:${jobId}`, label: "Add job note" },
      () => api("POST", `/api/jobs/${jobId}/notes`, { content }).then(() => undefined),
      async () => {
        const res = await api<{ job: Job }>("GET", `/api/jobs/${jobId}`);
        setSelectedJob(res.job);
      },
    );
  }, [enqueueIfOffline]);

  const deleteJobNote = useCallback(async (noteId: string) => {
    await api("DELETE", `/api/notes/${noteId}`);
    if (selectedJob) {
      const res = await api<{ job: Job }>("GET", `/api/jobs/${selectedJob.id}`);
      setSelectedJob(res.job);
    }
  }, [selectedJob]);

  // ── Checklist ──

  const addChecklistItem = useCallback(async (jobId: string, label: string) => {
    await enqueueIfOffline(
      { method: "POST", url: `/api/jobs/${jobId}/checklist`, body: { label }, entityKey: `job:${jobId}`, label: `Add checklist item: ${label}` },
      () => api("POST", `/api/jobs/${jobId}/checklist`, { label }).then(() => undefined),
      async () => {
        const res = await api<{ job: Job }>("GET", `/api/jobs/${jobId}`);
        setSelectedJob(res.job);
      },
    );
  }, [enqueueIfOffline]);

  const toggleChecklistItem = useCallback(async (itemId: string) => {
    if (itemId.startsWith("offline-")) return;
    const job = effectiveSelectedJob;
    const item = job?.checklist?.find((it) => it.id === itemId);
    const nextChecked = item ? (item.checked ? 0 : 1) : undefined;
    const body = nextChecked !== undefined ? { checked: nextChecked } : undefined;
    await enqueueIfOffline(
      {
        method: "PUT",
        url: `/api/checklist/${itemId}`,
        ...(body ? { body } : {}),
        entityKey: job ? `job:${job.id}` : `checklist:${itemId}`,
        label: item ? `${nextChecked ? "Check" : "Uncheck"} "${item.label}"` : "Toggle checklist item",
      },
      () => api("PUT", `/api/checklist/${itemId}`, body).then(() => undefined),
      async () => {
        if (selectedJob) {
          const res = await api<{ job: Job }>("GET", `/api/jobs/${selectedJob.id}`);
          setSelectedJob(res.job);
        }
      },
    );
  }, [enqueueIfOffline, effectiveSelectedJob, selectedJob]);

  const deleteChecklistItem = useCallback(async (itemId: string) => {
    await api("DELETE", `/api/checklist/${itemId}`);
    if (selectedJob) {
      const res = await api<{ job: Job }>("GET", `/api/jobs/${selectedJob.id}`);
      setSelectedJob(res.job);
    }
  }, [selectedJob]);

  // ── Job Materials ──

  const addJobMaterial = useCallback(async (jobId: string, materialId: string, quantity: number) => {
    const matName = materials.find((m) => m.id === materialId)?.name || "material";
    await enqueueIfOffline(
      {
        method: "POST",
        url: `/api/jobs/${jobId}/materials`,
        body: { material_id: materialId, quantity },
        entityKey: `job:${jobId}`,
        label: `Add ${quantity} x ${matName}`,
      },
      () => api("POST", `/api/jobs/${jobId}/materials`, { material_id: materialId, quantity }).then(() => undefined),
      async () => {
        const res = await api<{ job: Job }>("GET", `/api/jobs/${jobId}`);
        setSelectedJob(res.job);
      },
    );
  }, [enqueueIfOffline, materials]);

  const deleteJobMaterial = useCallback(async (id: string) => {
    await api("DELETE", `/api/job-materials/${id}`);
    if (selectedJob) {
      const res = await api<{ job: Job }>("GET", `/api/jobs/${selectedJob.id}`);
      setSelectedJob(res.job);
    }
  }, [selectedJob]);

  // ── Invoice from job ──

  const createInvoiceFromJob = useCallback(async (jobId: string) => {
    await api("POST", `/api/jobs/${jobId}/invoice`);
    await fetchInvoices(invoicesPag, invoicesStatusFilter);
    await fetchStats();
    navigate("/invoices");
  }, [invoicesPag, invoicesStatusFilter, navigate, fetchInvoices, fetchStats]);

  // ── Customers CRUD ──

  const setCustomersPage = useCallback((page: number) => setCustomersPag((p) => ({ ...p, page })), []);

  const addCustomer = useCallback(async (data: Partial<Customer>) => {
    await api("POST", "/api/customers", data);
    await fetchCustomers(customersPag, customersSearch);
    await Promise.all([fetchStats(), fetchLookups()]);
  }, [customersPag, customersSearch, fetchCustomers, fetchStats, fetchLookups]);

  const updateCustomer = useCallback(async (id: string, data: Partial<Customer>) => {
    await api("PUT", `/api/customers/${id}`, data);
    await fetchCustomers(customersPag, customersSearch);
    await fetchLookups();
    if (selectedCustomer && selectedCustomer.id === id) {
      const res = await api<{ customer: Customer; jobs: Job[] }>("GET", `/api/customers/${id}`);
      setSelectedCustomer(res.customer);
      setSelectedCustomerJobs(res.jobs);
    }
  }, [customersPag, customersSearch, selectedCustomer, fetchCustomers, fetchLookups]);

  const deleteCustomer = useCallback(async (id: string) => {
    await api("DELETE", `/api/customers/${id}`);
    if (selectedCustomer && selectedCustomer.id === id) {
      setSelectedCustomer(null);
      setSelectedCustomerJobs([]);
      navigate("/customers");
    }
    await fetchCustomers(customersPag, customersSearch);
    await Promise.all([fetchStats(), fetchLookups()]);
  }, [customersPag, customersSearch, selectedCustomer, navigate, fetchCustomers, fetchStats, fetchLookups]);

  const selectCustomer = useCallback(async (id: string | null) => {
    if (id === null) { setSelectedCustomer(null); setSelectedCustomerJobs([]); return; }
    const res = await api<{ customer: Customer; jobs: Job[] }>("GET", `/api/customers/${id}`);
    setSelectedCustomer(res.customer);
    setSelectedCustomerJobs(res.jobs);
  }, []);

  // ── Technicians CRUD ──

  const addTechnician = useCallback(async (data: Partial<Technician>) => {
    await api("POST", "/api/technicians", data);
    await fetchTechnicians();
    await Promise.all([fetchStats(), fetchLookups()]);
  }, [fetchTechnicians, fetchStats, fetchLookups]);

  const updateTechnician = useCallback(async (id: string, data: Partial<Technician>) => {
    await api("PUT", `/api/technicians/${id}`, data);
    await fetchTechnicians();
    await fetchLookups();
  }, [fetchTechnicians, fetchLookups]);

  const deleteTechnician = useCallback(async (id: string) => {
    await api("DELETE", `/api/technicians/${id}`);
    await fetchTechnicians();
    await Promise.all([fetchStats(), fetchLookups()]);
  }, [fetchTechnicians, fetchStats, fetchLookups]);

  // ── Service Types CRUD ──

  const addServiceType = useCallback(async (data: Partial<ServiceType>) => {
    await api("POST", "/api/service-types", data);
    await fetchServiceTypes();
    await fetchStats();
  }, [fetchServiceTypes, fetchStats]);

  const updateServiceType = useCallback(async (id: string, data: Partial<ServiceType>) => {
    await api("PUT", `/api/service-types/${id}`, data);
    await fetchServiceTypes();
  }, [fetchServiceTypes]);

  const deleteServiceType = useCallback(async (id: string) => {
    await api("DELETE", `/api/service-types/${id}`);
    await fetchServiceTypes();
    await fetchStats();
  }, [fetchServiceTypes, fetchStats]);

  // ── Materials CRUD ──

  const addMaterial = useCallback(async (data: Partial<Material>) => {
    await api("POST", "/api/materials", data);
    await fetchMaterials();
  }, [fetchMaterials]);

  const updateMaterial = useCallback(async (id: string, data: Partial<Material>) => {
    await api("PUT", `/api/materials/${id}`, data);
    await fetchMaterials();
  }, [fetchMaterials]);

  const deleteMaterial = useCallback(async (id: string) => {
    await api("DELETE", `/api/materials/${id}`);
    await fetchMaterials();
  }, [fetchMaterials]);

  // ── Invoices CRUD ──

  const setInvoicesPage = useCallback((page: number) => setInvoicesPag((p) => ({ ...p, page })), []);

  const addInvoice = useCallback(async (data: { customer_id: string; job_id?: string | null; tax_rate?: number; notes?: string; due_date?: string; lines: { description: string; quantity: number; unit_price: number }[] }) => {
    await api("POST", "/api/invoices", data);
    await fetchInvoices(invoicesPag, invoicesStatusFilter);
    await fetchStats();
  }, [invoicesPag, invoicesStatusFilter, fetchInvoices, fetchStats]);

  const updateInvoice = useCallback(async (id: string, data: Partial<Invoice>) => {
    await api("PUT", `/api/invoices/${id}`, data);
    await fetchInvoices(invoicesPag, invoicesStatusFilter);
    if (selectedInvoice && selectedInvoice.id === id) {
      const res = await api<{ invoice: Invoice }>("GET", `/api/invoices/${id}`);
      setSelectedInvoice(res.invoice);
    }
    await fetchStats();
  }, [invoicesPag, invoicesStatusFilter, selectedInvoice, fetchInvoices, fetchStats]);

  const deleteInvoice = useCallback(async (id: string) => {
    await api("DELETE", `/api/invoices/${id}`);
    if (selectedInvoice && selectedInvoice.id === id) { setSelectedInvoice(null); navigate("/invoices"); }
    await fetchInvoices(invoicesPag, invoicesStatusFilter);
    await fetchStats();
  }, [invoicesPag, invoicesStatusFilter, selectedInvoice, navigate, fetchInvoices, fetchStats]);

  const selectInvoice = useCallback(async (id: string | null) => {
    if (id === null) { setSelectedInvoice(null); return; }
    const res = await api<{ invoice: Invoice }>("GET", `/api/invoices/${id}`);
    setSelectedInvoice(res.invoice);
  }, []);

  // ── Schedule ──

  const setScheduleRange = useCallback((start: string, end: string) => {
    setScheduleStart(start);
    setScheduleEnd(end);
  }, []);

  return {
    navigate, isAgent, stats,
    jobs: effectiveJobs, jobsPag, setJobsPage, jobsSearch, setJobsSearch, jobsStatusFilter, setJobsStatusFilter,
    addJob, updateJob, deleteJob,
    selectedJob: effectiveSelectedJob, selectJob, addJobNote, deleteJobNote,
    addChecklistItem, toggleChecklistItem, deleteChecklistItem,
    addJobMaterial, deleteJobMaterial, createInvoiceFromJob,
    customers, customersPag, setCustomersPage, customersSearch, setCustomersSearch,
    addCustomer, updateCustomer, deleteCustomer,
    selectedCustomer, selectedCustomerJobs, selectCustomer,
    technicians, addTechnician, updateTechnician, deleteTechnician,
    serviceTypes, addServiceType, updateServiceType, deleteServiceType,
    materials, addMaterial, updateMaterial, deleteMaterial,
    invoices, invoicesPag, setInvoicesPage, invoicesStatusFilter, setInvoicesStatusFilter,
    selectedInvoice, selectInvoice, addInvoice, updateInvoice, deleteInvoice,
    scheduleJobs: effectiveScheduleJobs, scheduleStart, scheduleEnd, setScheduleRange,
    customerLookup, technicianLookup,
    loading, liveDataLoaded, scheduleError, retryLoad, error, setError,
  };
}
