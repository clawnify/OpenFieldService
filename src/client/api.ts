import {
  announceLiveData,
  announceOfflineData,
  cacheOfflineResponse,
  getOfflineResponse,
  isOfflineDataRequest,
} from "./offline";


const API_ERROR_TRANSLATIONS: Record<string, string> = {
  "Choose a local development account to continue": "اختر حساب التطوير المحلي للمتابعة",
  "Cloudflare Access authentication is not configured on this server": "لم تتم تهيئة المصادقة عبر Cloudflare Access على الخادم.",
  "A verified Cloudflare Access identity is required": "يلزم تسجيل الدخول بهوية موثّقة عبر Cloudflare Access.",
  "Access JWT does not contain a valid email identity": "رمز Cloudflare Access لا يحتوي على عنوان بريد إلكتروني صالح.",
  "This identity is not assigned an AHLI role": "هذه الهوية غير مخصّصة لها صلاحية في AHLI.",
  "Cloudflare Access identity verification failed": "تعذّر التحقق من هوية Cloudflare Access.",
  "This AHLI role is not allowed to perform this action": "لا تسمح صلاحيات حساب AHLI بتنفيذ هذا الإجراء.",
  "Customer not found": "لم يتم العثور على العميل.",
  "Site not found": "لم يتم العثور على الموقع.",
  "Site must belong to this customer": "يجب أن يكون الموقع تابعاً لهذا العميل.",
  "This customer already has equipment with that serial number": "يوجد لدى هذا العميل معدّة بالرقم التسلسلي نفسه مسبقاً.",
  "Equipment not found": "لم يتم العثور على المعدّة.",
  "Provider not found": "لم يتم العثور على مقدم الخدمة.",
  "Parent area not found": "لم يتم العثور على المنطقة الأم.",
  "This service area already exists under that parent": "هذه المنطقة موجودة مسبقاً ضمن المنطقة الأم نفسها.",
  "Service area not found": "لم يتم العثور على منطقة الخدمة.",
  "An area cannot be its own parent": "لا يمكن أن تكون المنطقة أباً لنفسها.",
  "Active service area not found": "لم يتم العثور على منطقة خدمة نشطة.",
  "Provider service area link not found": "لم يتم العثور على ربط مقدم الخدمة بمنطقة الخدمة.",
  "Service type not found": "لم يتم العثور على نوع الخدمة.",
  "Provider service type link not found": "لم يتم العثور على ربط مقدم الخدمة بنوع الخدمة.",
  "Order not found": "لم يتم العثور على الطلب.",
  "Database batch support is required to create an order with its initial history": "يلزم دعم المعاملات المجمّعة في قاعدة البيانات لإنشاء الطلب وسجل حالته الأولي.",
  "Database batch support is required to update orders and preserve status history": "يلزم دعم المعاملات المجمّعة في قاعدة البيانات لتحديث الطلبات والحفاظ على سجل الحالات.",
  "Final price must be a non-negative safe integer in cents": "يجب أن يكون السعر النهائي عدداً صحيحاً غير سالب بوحدة السنت.",
  "Commission rate must be between 0 and 10000 basis points": "يجب أن تكون نسبة العمولة بين 0 و10000 نقطة أساس.",
  "Database unavailable": "قاعدة البيانات غير متاحة.",
  "Financial settings migration is required": "يلزم تطبيق ترحيل إعدادات الحسابات المالية.",
  "Commission settings changed concurrently; reload and retry": "تغيّرت إعدادات العمولة بالتزامن؛ أعد التحميل وحاول مجدداً.",
  "Financial accounts can only be approved for completed orders": "لا يمكن اعتماد الحساب المالي إلا للطلبات المكتملة.",
  "Assign a provider before approving the financial account": "عيّن مقدم خدمة قبل اعتماد الحساب المالي.",
  "This order already has an approved financial account": "تم اعتماد حساب مالي لهذا الطلب مسبقاً.",
  "Order changed before financial approval; reload and retry": "تغيّرت بيانات الطلب قبل اعتماد الحساب المالي؛ أعد التحميل وحاول مجدداً.",
  "Financial account not found": "لم يتم العثور على الحساب المالي.",
  "Only Admin can change an order commission rate": "يقتصر تعديل نسبة عمولة الطلب على مدير النظام.",
  "Financial adjustment failed; no changes were saved": "تعذّر تنفيذ التعديل المالي؛ لم يتم حفظ أي تغييرات.",
  "Financial account changed concurrently; reload and retry": "تغيّر الحساب المالي بالتزامن؛ أعد التحميل وحاول مجدداً.",
  "Database upgrade required: back up the database and apply the UUID migration before using this version.": "يلزم تحديث قاعدة البيانات: خذ نسخة احتياطية وطبّق ترحيل UUID قبل استخدام هذا الإصدار.",
  "Local development authentication is available only through local Wrangler dev": "المصادقة المحلية متاحة فقط عند تشغيل Wrangler في بيئة التطوير المحلية.",
  "Choose Admin or Operations": "اختر حساب مدير النظام أو العمليات.",
  "Local development authentication is unavailable": "المصادقة المحلية غير متاحة.",
  "Job not found": "لم يتم العثور على الطلب.",
  "Equipment must belong to the job customer": "يجب أن تكون المعدّة تابعة لعميل الطلب.",
  "AHLI orders cannot be deleted from the legacy Jobs endpoint": "لا يمكن حذف طلبات AHLI من واجهة الطلبات القديمة.",
  "This customer has AHLI orders. Keep the customer to preserve order and status history.": "لدى هذا العميل طلبات AHLI؛ احتفظ بسجل العميل للحفاظ على الطلبات وسجل الحالات.",
  "This customer has sites or equipment. Keep the customer to preserve equipment history.": "لدى هذا العميل مواقع أو معدات؛ احتفظ بسجل العميل للحفاظ على سجل المعدات.",
  "This service type is used by an AHLI order and cannot be deleted": "يُستخدم نوع الخدمة هذا في طلب AHLI ولا يمكن حذفه.",
  "Invoice not found": "لم يتم العثور على الفاتورة.",
  "AHLI orders cannot be invoiced through the legacy invoices endpoint": "لا يمكن إصدار فواتير لطلبات AHLI عبر مسار الفواتير القديم.",
  "AHLI-linked invoices cannot be updated through the legacy invoices endpoint": "لا يمكن تعديل فواتير طلبات AHLI عبر مسار الفواتير القديم.",
  "AHLI-linked invoices cannot be deleted through the legacy invoices endpoint": "لا يمكن حذف فواتير طلبات AHLI عبر مسار الفواتير القديم.",
  "Financial operations are not enabled for AHLI orders in this phase": "العمليات المالية لطلبات AHLI غير مفعّلة في هذه المرحلة.",
  "Invalid input": "البيانات المدخلة غير صالحة.",
  "Request failed": "فشل تنفيذ الطلب."
};

function localizeApiError(message: string): string {
  if (API_ERROR_TRANSLATIONS[message]) return API_ERROR_TRANSLATIONS[message];
  if (/^AHLI orders must be updated through \/api\/orders\/.+$/.test(message)) {
    return "يجب تحديث طلبات AHLI عبر واجهة الطلبات المخصصة.";
  }
  const transition = /^Cannot change order status from (.+) to (.+)$/.exec(message);
  if (transition) {
    const states: Record<string, string> = {
      new: "جديد", in_review: "قيد المراجعة", awaiting_provider: "بانتظار تأكيد مقدم الخدمة",
      confirmed: "مؤكد", in_progress: "قيد التنفيذ", completed: "مكتمل", cancelled: "ملغي",
    };
    return `لا يمكن تغيير حالة الطلب من ${states[transition[1]] ?? "الحالة الحالية"} إلى ${states[transition[2]] ?? "الحالة المطلوبة"}.`;
  }
  return /[\u0600-\u06FF]/.test(message) && !/[A-Za-z]{3,}/.test(message)
    ? message
    : "تعذّر تنفيذ العملية. تحقق من البيانات والاتصال ثم حاول مجدداً.";
}

export class OfflineError extends Error {
  readonly kind: "read" | "write";

  constructor(message: string, kind: "read" | "write") {
    super(message);
    this.name = "OfflineError";
    this.kind = kind;
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const upperMethod = method.toUpperCase();
  const canUseSavedData = isOfflineDataRequest(upperMethod, path);
  if (upperMethod !== "GET" && !navigator.onLine) {
    throw new OfflineError("أنت غير متصل بالإنترنت. يلزم الاتصال لإجراء التغييرات، ولم يتم حفظها.", "write");
  }

  const opts: RequestInit = { method, headers: {} };
  if (body) {
    (opts.headers as Record<string, string>)["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  let r: Response;
  let usedSavedData = false;
  try {
    r = await fetch(path, opts);
  } catch {
    if (!canUseSavedData) {
      if (upperMethod === "GET") {
        announceOfflineData();
        throw new OfflineError("بعض البيانات غير متاحة دون اتصال. ما زال بإمكانك استخدام الجداول وملفات الطلبات المحفوظة.", "read");
      }
      throw new OfflineError("تعذّر الاتصال بالخادم. لم يتم حفظ التغييرات.", "write");
    }
    const cached = await getOfflineResponse(path);
    if (!cached) {
      announceOfflineData();
      throw new OfflineError(path.startsWith("/api/schedule")
        ? "لم يتم حفظ هذا الجدول للاستخدام دون اتصال بعد. افتحه مرة واحدة أثناء الاتصال بالإنترنت."
        : "هذا الطلب غير متاح دون اتصال بعد. افتحه مرة واحدة أثناء الاتصال بالإنترنت.", "read");
    }
    r = cached;
    usedSavedData = true;
  }

  if (
    r.headers.get("X-Clawnify-Offline") === "true" ||
    r.headers.get("X-OpenFieldService-Offline") === "true"
  ) {
    usedSavedData = true;
  }
  if (usedSavedData) announceOfflineData();
  const responseForCache = canUseSavedData && !usedSavedData ? r.clone() : null;
  const text = await r.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`خطأ في الخادم: ${r.status} ${r.statusText}`);
  }
  if (!r.ok) {
    if (canUseSavedData && r.status === 503 && (usedSavedData || !navigator.onLine)) {
      throw new OfflineError(localizeApiError((data as { error?: string }).error || "Request failed"), "read");
    }
    throw new Error(localizeApiError((data as { error?: string }).error || "Request failed"));
  }
  if (!usedSavedData) announceLiveData();
  if (responseForCache) {
    void cacheOfflineResponse(path, responseForCache).catch(() => undefined);
  }
  return data as T;
}
