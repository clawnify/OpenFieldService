import { AlertTriangle, CloudOff, HardDriveDownload, RotateCw, Trash2, X } from "lucide-preact";
import { useConnectivity } from "../hooks/use-connectivity";
import { clearSavedFieldData, enableOfflineStorage } from "../offline";

export function OfflineBanner() {
  const {
    isOffline,
    usingSavedData,
    hasSavedData,
    offlineStorageEnabled,
    canEditOffline,
    pendingCount,
    failedMutations,
    syncing,
    syncAuthError,
    syncNow,
    retryMutation,
    discardMutation,
  } = useConnectivity();
  const hasConnectionIssue = isOffline || usingSavedData;
  const totalQueued = pendingCount + failedMutations.length;

  if (!hasConnectionIssue && !hasSavedData && offlineStorageEnabled && totalQueued === 0 && !syncAuthError) {
    return null;
  }

  const clearSavedData = async () => {
    if (
      totalQueued > 0 &&
      !window.confirm(`You have ${totalQueued} unsynced offline change(s). Clearing saved data will discard them. Continue?`)
    ) {
      return;
    }
    await clearSavedFieldData();
    if (hasConnectionIssue) window.location.reload();
  };

  const enableStorage = async () => {
    await enableOfflineStorage();
    window.location.reload();
  };

  const statusText = (() => {
    if (syncAuthError && totalQueued > 0) {
      return `Session expired. Sign in again to sync ${totalQueued} saved ${totalQueued === 1 ? "change" : "changes"}.`;
    }
    if (syncing) {
      return `Syncing ${pendingCount} offline ${pendingCount === 1 ? "change" : "changes"}...`;
    }
    if (failedMutations.length > 0 && !hasConnectionIssue) {
      return `${failedMutations.length} offline ${failedMutations.length === 1 ? "change" : "changes"} could not sync.`;
    }
    if (hasConnectionIssue) {
      const prefix = isOffline ? "Offline" : "Connection issue";
      if (pendingCount > 0) {
        return `${prefix}: ${pendingCount} ${pendingCount === 1 ? "change" : "changes"} saved on device, will sync when connected.`;
      }
      if (canEditOffline) {
        return `${prefix}: showing saved schedule and jobs. Edits save on device and sync when connected.`;
      }
      return `${prefix}: showing saved schedule and jobs. Changes need a connection.`;
    }
    if (pendingCount > 0) {
      return `${pendingCount} offline ${pendingCount === 1 ? "change" : "changes"} waiting to sync.`;
    }
    if (!offlineStorageEnabled) {
      return "Offline storage is off. Field data won't be kept on this device.";
    }
    return "Offline access ready: schedule and jobs are saved on this device.";
  })();

  const isWarning = hasConnectionIssue || failedMutations.length > 0 || syncAuthError;

  return (
    <div class={`connection-banner ${isWarning ? "" : "ready"}`} role="status" style={{ flexWrap: "wrap" }}>
      {failedMutations.length > 0 || syncAuthError ? (
        <AlertTriangle size={16} />
      ) : hasConnectionIssue ? (
        <CloudOff size={16} />
      ) : (
        <HardDriveDownload size={16} />
      )}
      <span>{statusText}</span>
      {!hasConnectionIssue && pendingCount > 0 && !syncing && (
        <button class="btn btn-ghost" onClick={() => void syncNow()}>
          <RotateCw size={14} /> Sync now
        </button>
      )}
      {hasConnectionIssue && (
        <button class="btn btn-ghost" onClick={() => window.location.reload()}>
          <RotateCw size={14} /> Retry
        </button>
      )}
      {(hasSavedData || totalQueued > 0) && (
        <button class="btn btn-ghost" onClick={clearSavedData}>
          <Trash2 size={14} /> Clear saved data
        </button>
      )}
      {!hasConnectionIssue && !offlineStorageEnabled && (
        <button class="btn btn-ghost" onClick={enableStorage}>
          <HardDriveDownload size={14} /> Enable offline access
        </button>
      )}
      {failedMutations.length > 0 && (
        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
          {failedMutations.map((m) => (
            <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
              <span>
                {m.label || `${m.method} ${m.url}`}: {m.lastError || "Sync failed"}
              </span>
              <button class="btn btn-ghost" onClick={() => void retryMutation(m.id)}>
                <RotateCw size={12} /> Retry
              </button>
              <button class="btn btn-ghost" onClick={() => void discardMutation(m.id)}>
                <X size={12} /> Discard
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
