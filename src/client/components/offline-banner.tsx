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
      !window.confirm(`لديك ${totalQueued} من التغييرات غير المتزامنة أثناء العمل دون اتصال. سيؤدي مسح البيانات المحفوظة إلى حذفها. هل تريد المتابعة؟`)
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
      return `انتهت الجلسة. سجّل الدخول مجدداً لمزامنة ${totalQueued} من التغييرات المحفوظة.`;
    }
    if (syncing) {
      return `جارٍ مزامنة ${pendingCount} من التغييرات المحفوظة…`;
    }
    if (failedMutations.length > 0 && !hasConnectionIssue) {
      return `تعذرت مزامنة ${failedMutations.length} من التغييرات المحفوظة.`;
    }
    if (hasConnectionIssue) {
      const prefix = isOffline ? "دون اتصال" : "مشكلة في الاتصال";
      if (pendingCount > 0) {
        return `${prefix}: تم حفظ ${pendingCount} من التغييرات على الجهاز وستتم مزامنتها عند عودة الاتصال.`;
      }
      if (canEditOffline) {
        return `${prefix}: يُعرض الجدول والطلبات المحفوظة. تُحفظ التعديلات على الجهاز وتُزامن عند عودة الاتصال.`;
      }
      return `${prefix}: يُعرض الجدول والطلبات المحفوظة. تتطلب التغييرات اتصالاً بالإنترنت.`;
    }
    if (pendingCount > 0) {
      return `هناك ${pendingCount} من التغييرات بانتظار المزامنة.`;
    }
    if (!offlineStorageEnabled) {
      return "التخزين دون اتصال معطّل. لن تُحفظ بيانات العمل على هذا الجهاز.";
    }
    return "الوصول دون اتصال جاهز: تم حفظ الجدول والطلبات على هذا الجهاز.";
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
          <RotateCw size={14} /> مزامنة الآن
        </button>
      )}
      {hasConnectionIssue && (
        <button class="btn btn-ghost" onClick={() => window.location.reload()}>
          <RotateCw size={14} /> إعادة المحاولة
        </button>
      )}
      {(hasSavedData || totalQueued > 0) && (
        <button class="btn btn-ghost" onClick={clearSavedData}>
          <Trash2 size={14} /> مسح البيانات المحفوظة
        </button>
      )}
      {!hasConnectionIssue && !offlineStorageEnabled && (
        <button class="btn btn-ghost" onClick={enableStorage}>
          <HardDriveDownload size={14} /> تفعيل الوصول دون اتصال
        </button>
      )}
      {failedMutations.length > 0 && (
        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
          {failedMutations.map((m) => (
            <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
              <span>
                {m.label || `${m.method} ${m.url}`}: {m.lastError || "فشلت المزامنة"}
              </span>
              <button class="btn btn-ghost" onClick={() => void retryMutation(m.id)}>
                <RotateCw size={12} /> إعادة المحاولة
              </button>
              <button class="btn btn-ghost" onClick={() => void discardMutation(m.id)}>
                <X size={12} /> تجاهل
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
