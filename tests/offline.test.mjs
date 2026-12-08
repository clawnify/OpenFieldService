import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOutboxToJob,
  applyOutboxToJobs,
  cacheOfflineResponse,
  clearSavedFieldData,
  enableOfflineStorage,
  hasSavedFieldData,
  isOfflineReadUnavailable,
  isOfflineStorageEnabled,
  isOfflineDataRequest,
  OFFLINE_STORAGE_CHANGE_EVENT,
  selectOfflinePrefetchIds,
  selectSchedulePrefetchIds,
  shouldRedirectToScheduleOffline,
} from '../src/client/offline.ts';

test('offline cache covers schedule, jobs, job packets, materials, technicians, and stats reads only', () => {
  assert.equal(isOfflineDataRequest('GET', '/api/schedule?start=2026-09-21&end=2026-09-27'), true);
  assert.equal(isOfflineDataRequest('GET', '/api/jobs?page=1&limit=50'), true);
  assert.equal(isOfflineDataRequest('GET', '/api/jobs/85bf2f27-6394-4df4-9054-1f15d0065ad1'), true);
  assert.equal(isOfflineDataRequest('GET', '/api/materials'), true);
  assert.equal(isOfflineDataRequest('GET', '/api/technicians/all'), true);
  assert.equal(isOfflineDataRequest('GET', '/api/stats'), true);
  assert.equal(isOfflineDataRequest('GET', '/api/customers?page=1'), false);
  assert.equal(isOfflineDataRequest('GET', '/api/invoices?page=1'), false);
  assert.equal(isOfflineDataRequest('GET', '/api/jobs/85bf2f27/checklist'), false);
  assert.equal(isOfflineDataRequest('POST', '/api/jobs/85bf2f27/notes'), false);
  assert.equal(isOfflineDataRequest('DELETE', '/api/jobs/85bf2f27'), false);
});

test('saved field data can be detected and cleared while online', async () => {
  const originalWindow = globalThis.window;
  const originalCaches = globalThis.caches;
  const entries = new Map();
  const cacheNames = new Set();
  const cache = {
    keys: async () => [...entries.keys()].map((url) => new Request(url)),
    match: async (request) => entries.get(request.url),
    put: async (request, response) => { entries.set(request.url, response); },
  };
  const markerCache = { keys: async () => [], match: async () => undefined, put: async () => undefined };
  const cacheStorage = {
    keys: async () => [...cacheNames],
    open: async (name) => {
      cacheNames.add(name);
      return name === 'openfieldservice-data-v1' ? cache : markerCache;
    },
    delete: async (name) => {
      const existed = cacheNames.delete(name);
      if (name === 'openfieldservice-data-v1') entries.clear();
      return existed;
    },
  };
  const browserWindow = new EventTarget();
  browserWindow.location = { origin: 'https://field.example' };
  browserWindow.caches = cacheStorage;
  globalThis.window = browserWindow;
  globalThis.caches = cacheStorage;

  let changes = 0;
  browserWindow.addEventListener(OFFLINE_STORAGE_CHANGE_EVENT, () => { changes += 1; });
  try {
    assert.equal(await isOfflineStorageEnabled(), true);
    assert.equal(await hasSavedFieldData(), false);
    await cacheOfflineResponse('/api/schedule?start=2026-09-21&end=2026-09-27', new Response('{}'));
    assert.equal(await hasSavedFieldData(), true);
    await clearSavedFieldData();
    assert.equal(await isOfflineStorageEnabled(), false);
    assert.equal(await hasSavedFieldData(), false);
    await cacheOfflineResponse('/api/jobs/85bf2f27-6394-4df4-9054-1f15d0065ad1', new Response('{}'));
    assert.equal(await hasSavedFieldData(), false);
    await enableOfflineStorage();
    assert.equal(await isOfflineStorageEnabled(), true);
    assert.equal(changes, 3);
  } finally {
    if (originalWindow === undefined) Reflect.deleteProperty(globalThis, 'window');
    else globalThis.window = originalWindow;
    if (originalCaches === undefined) Reflect.deleteProperty(globalThis, 'caches');
    else globalThis.caches = originalCaches;
  }
});

test('cold offline launches on root redirect to schedule without touching other routes', () => {
  assert.equal(shouldRedirectToScheduleOffline('/', true), true);
  assert.equal(shouldRedirectToScheduleOffline('/dashboard', true), true);
  assert.equal(shouldRedirectToScheduleOffline('/dashboard/', true), true);
  assert.equal(shouldRedirectToScheduleOffline('/schedule', true), false);
  assert.equal(shouldRedirectToScheduleOffline('/jobs/job-1', true), false);
  assert.equal(shouldRedirectToScheduleOffline('/', false), false);
});

test('offline read-unavailable distinguishes cold offline views from cached views', () => {
  assert.equal(isOfflineReadUnavailable(false, true), true);
  assert.equal(isOfflineReadUnavailable(true, true), false);
  assert.equal(isOfflineReadUnavailable(false, false), false);
});

test('prefetch ordering prioritizes today, upcoming, then jobs list with dedupe and cap', () => {
  const schedule = [
    { id: 'past-1', scheduled_date: '2026-09-21' },
    { id: 'next-1', scheduled_date: '2026-09-24' },
    { id: 'today-1', scheduled_date: '2026-09-23' },
    { id: 'today-1', scheduled_date: '2026-09-23' },
  ];
  assert.deepEqual(selectSchedulePrefetchIds(schedule, '2026-09-23', 3), ['today-1', 'next-1', 'past-1']);

  const allJobs = [
    { id: 'today-1', scheduled_date: '2026-09-23' },
    { id: 'list-1', scheduled_date: '2026-10-02' },
    { id: 'list-2', scheduled_date: '2026-10-05' },
  ];
  assert.deepEqual(
    selectOfflinePrefetchIds(schedule, allJobs, '2026-09-23', 4),
    ['today-1', 'next-1', 'past-1', 'list-1'],
  );
});

test('applyOutboxToJob and applyOutboxToJobs overlay queued offline edits deterministically', () => {
  const baseJob = {
    id: 'job-1',
    identifier: 'JOB-101',
    customer_id: 'cust-1',
    asset_id: null,
    technician_id: 'tech-1',
    technician_name: 'Alex',
    technician_color: '#111111',
    service_type_id: null,
    status: 'scheduled',
    priority: 'normal',
    scheduled_date: '2026-09-23',
    scheduled_time: '09:00',
    duration: 60,
    price: 150,
    address: '123 Main St',
    notes: '',
    completion_notes: '',
    is_recurring: 0,
    recurrence_interval: '',
    next_recurrence_date: '',
    checklist: [{ id: 'chk-1', job_id: 'job-1', label: 'Inspect valve', checked: 0, sort_order: 1 }],
    job_notes: [],
    job_materials: [],
    created_at: '2026-09-20T00:00:00Z',
    updated_at: '2026-09-20T00:00:00Z',
  };

  const mutations = [
    {
      id: 1,
      idempotencyKey: 'key-11111111',
      method: 'PUT',
      url: '/api/jobs/job-1',
      body: { status: 'in_progress' },
      entityKey: 'job:job-1',
      createdAt: 1700000001000,
      attempts: 0,
      status: 'pending',
    },
    {
      id: 2,
      idempotencyKey: 'key-22222222',
      method: 'PUT',
      url: '/api/jobs/job-1',
      body: { technician_id: 'tech-2' },
      entityKey: 'job:job-1',
      createdAt: 1700000002000,
      attempts: 0,
      status: 'pending',
    },
    {
      id: 3,
      idempotencyKey: 'key-33333333',
      method: 'PUT',
      url: '/api/checklist/chk-1',
      body: { checked: 1 },
      entityKey: 'job:job-1',
      createdAt: 1700000003000,
      attempts: 0,
      status: 'pending',
    },
    {
      id: 4,
      idempotencyKey: 'key-44444444',
      method: 'POST',
      url: '/api/jobs/job-1/checklist',
      body: { label: 'Clean filter' },
      entityKey: 'job:job-1',
      createdAt: 1700000004000,
      attempts: 0,
      status: 'pending',
    },
    {
      id: 5,
      idempotencyKey: 'key-55555555',
      method: 'POST',
      url: '/api/jobs/job-1/notes',
      body: { content: 'Arrived on site' },
      entityKey: 'job:job-1',
      createdAt: 1700000005000,
      attempts: 0,
      status: 'pending',
    },
    {
      id: 6,
      idempotencyKey: 'key-66666666',
      method: 'POST',
      url: '/api/jobs/job-1/materials',
      body: { material_id: 'mat-1', quantity: 2 },
      entityKey: 'job:job-1',
      createdAt: 1700000006000,
      attempts: 0,
      status: 'pending',
    },
  ];

  const overlaid = applyOutboxToJob(baseJob, mutations, {
    technicians: [{ id: 'tech-2', name: 'Sam', color: '#22aa22' }],
    materials: [{ id: 'mat-1', name: 'Filter', unit: 'ea', unit_cost: 25, in_stock: 10, created_at: '' }],
  });

  assert.equal(overlaid.status, 'in_progress');
  assert.equal(overlaid.technician_id, 'tech-2');
  assert.equal(overlaid.technician_name, 'Sam');
  assert.equal(overlaid.checklist[0].checked, 1);
  assert.equal(overlaid.checklist[1].label, 'Clean filter');
  assert.equal(overlaid.job_notes[0].content, 'Arrived on site');
  assert.equal(overlaid.job_materials[0].material_name, 'Filter');
  assert.equal(overlaid.job_materials[0].quantity, 2);

  const listOverlaid = applyOutboxToJobs([baseJob], mutations, [{ id: 'tech-2', name: 'Sam', color: '#22aa22' }]);
  assert.equal(listOverlaid[0].status, 'in_progress');
  assert.equal(listOverlaid[0].technician_name, 'Sam');
});
