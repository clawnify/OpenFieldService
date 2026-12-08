import { useCallback, useEffect, useState } from "preact/hooks";
import {
  announceOfflineSyncResult,
  discardOfflineMutation,
  flushOfflineOutbox,
  hasSavedFieldData,
  isOfflineOutboxSupported,
  isOfflineStorageEnabled,
  isUsingSavedData,
  listOfflineMutations,
  LIVE_DATA_EVENT,
  OFFLINE_DATA_EVENT,
  OFFLINE_STORAGE_CHANGE_EVENT,
  OFFLINE_SYNC_COMPLETE_EVENT,
  retryOfflineMutation,
  subscribeOfflineOutbox,
  type FlushOutboxResult,
  type QueuedMutation,
} from "../offline";

export function useConnectivity() {
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);
  const [usingSavedData, setUsingSavedData] = useState(isUsingSavedData);
  const [hasSavedData, setHasSavedData] = useState(false);
  const [offlineStorageEnabled, setOfflineStorageEnabled] = useState(true);
  const [pendingMutations, setPendingMutations] = useState<QueuedMutation[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncAuthError, setSyncAuthError] = useState(false);

  const canEditOffline = isOfflineOutboxSupported();

  const refreshOutbox = useCallback(() => {
    void listOfflineMutations()
      .then((items) => setPendingMutations(items))
      .catch(() => setPendingMutations([]));
  }, []);

  const syncNow = useCallback(async () => {
    if (!isOfflineOutboxSupported() || !navigator.onLine) return;
    setSyncing(true);
    try {
      const res = await flushOfflineOutbox();
      setSyncAuthError(res.authFailed);
      announceOfflineSyncResult(res);
      refreshOutbox();
      return res;
    } finally {
      setSyncing(false);
    }
  }, [refreshOutbox]);

  const retryMutation = useCallback(async (id: number) => {
    await retryOfflineMutation(id);
    refreshOutbox();
    if (navigator.onLine) {
      await syncNow();
    }
  }, [refreshOutbox, syncNow]);

  const discardMutation = useCallback(async (id: number) => {
    await discardOfflineMutation(id);
    refreshOutbox();
  }, [refreshOutbox]);

  useEffect(() => {
    let active = true;
    const wentOnline = () => {
      setIsOffline(false);
      setSyncAuthError(false);
    };
    const wentOffline = () => setIsOffline(true);
    const usedSavedData = () => setUsingSavedData(true);
    const receivedLiveData = () => setUsingSavedData(false);
    const offlineStorageChanged = () => {
      void Promise.all([hasSavedFieldData(), isOfflineStorageEnabled()])
        .then(([available, enabled]) => {
          if (!active) return;
          setHasSavedData(available);
          setOfflineStorageEnabled(enabled);
        })
        .catch(() => {
          if (!active) return;
          setHasSavedData(false);
          setOfflineStorageEnabled(false);
        });
    };
    const unsubOutbox = subscribeOfflineOutbox(() => {
      if (!active) return;
      refreshOutbox();
    });
    const onSyncComplete = (ev: Event) => {
      if (!active) return;
      const detail = (ev as CustomEvent<FlushOutboxResult>).detail;
      if (detail) setSyncAuthError(Boolean(detail.authFailed));
      refreshOutbox();
    };
    window.addEventListener("online", wentOnline);
    window.addEventListener("offline", wentOffline);
    window.addEventListener(OFFLINE_DATA_EVENT, usedSavedData);
    window.addEventListener(LIVE_DATA_EVENT, receivedLiveData);
    window.addEventListener(OFFLINE_STORAGE_CHANGE_EVENT, offlineStorageChanged);
    window.addEventListener(OFFLINE_SYNC_COMPLETE_EVENT, onSyncComplete);
    offlineStorageChanged();
    refreshOutbox();
    return () => {
      active = false;
      unsubOutbox();
      window.removeEventListener("online", wentOnline);
      window.removeEventListener("offline", wentOffline);
      window.removeEventListener(OFFLINE_DATA_EVENT, usedSavedData);
      window.removeEventListener(LIVE_DATA_EVENT, receivedLiveData);
      window.removeEventListener(OFFLINE_STORAGE_CHANGE_EVENT, offlineStorageChanged);
      window.removeEventListener(OFFLINE_SYNC_COMPLETE_EVENT, onSyncComplete);
    };
  }, [refreshOutbox]);

  const pendingCount = pendingMutations.filter((m) => m.status === "pending").length;
  const failedMutations = pendingMutations.filter((m) => m.status === "failed");

  return {
    isOffline,
    usingSavedData,
    hasSavedData,
    offlineStorageEnabled,
    readOnly: isOffline || usingSavedData,
    canEditOffline,
    pendingMutations,
    pendingCount,
    failedMutations,
    syncing,
    syncAuthError,
    syncNow,
    retryMutation,
    discardMutation,
  };
}
