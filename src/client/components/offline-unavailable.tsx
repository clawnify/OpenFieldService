import { useState } from "preact/hooks";
import { CalendarDays, CloudOff, RotateCw } from "lucide-preact";
import { useApp } from "../context";

export function OfflineUnavailable({
  title,
  description,
  showScheduleAction = true,
}: {
  title: string;
  description: string;
  showScheduleAction?: boolean;
}) {
  const { navigate, retryLoad } = useApp();
  const [retrying, setRetrying] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const handleRetry = async () => {
    setRetrying(true);
    setStatusNote(null);
    try {
      const ok = await retryLoad();
      if (!ok) setStatusNote("ما زال الاتصال غير متاح.");
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div class="empty-state" role="status">
      <CloudOff size={24} />
      <h2>{title}: يلزم الاتصال بالإنترنت</h2>
      <p>{description}</p>
      <div class="offline-actions">
        {showScheduleAction && (
          <button class="btn btn-primary" onClick={() => navigate("/schedule")}>
            <CalendarDays size={15} /> فتح الجدول المحفوظ
          </button>
        )}
        <button class="btn" disabled={retrying} onClick={() => void handleRetry()}>
          <RotateCw size={14} /> {retrying ? "جارٍ التحقق…" : "إعادة المحاولة"}
        </button>
      </div>
      {statusNote && <p class="text-muted">{statusNote}</p>}
    </div>
  );
}
