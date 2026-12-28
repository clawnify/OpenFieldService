export const STATUS_LABELS: Record<string, string> = {
  scheduled: "مجدول",
  confirmed: "مؤكد",
  in_progress: "قيد التنفيذ",
  completed: "مكتمل",
  cancelled: "ملغي",
  draft: "مسودة",
  sent: "مرسلة",
  paid: "مسددة",
  overdue: "متأخرة",
  pending: "قيد المراجعة",
  active: "نشط",
  inactive: "غير نشط",
  suspended: "موقوف مؤقتاً",
  in_service: "قيد الخدمة",
  out_of_service: "خارج الخدمة",
  retired: "مستبعد من الخدمة",
};

export const PRIORITY_LABELS: Record<string, string> = {
  low: "منخفضة",
  normal: "عادية",
  high: "مرتفعة",
  urgent: "عاجلة",
};

export function statusLabel(value: string): string {
  return STATUS_LABELS[value] ?? value.replaceAll("_", " ");
}

export function priorityLabel(value: string): string {
  return PRIORITY_LABELS[value] ?? value;
}

const DISPLAY_LABELS: Record<string, string> = {
  daily: "يومي", weekly: "أسبوعي", biweekly: "كل أسبوعين", monthly: "شهري", quarterly: "ربع سنوي", yearly: "سنوي",
  none: "غير متكرر", once: "مرة واحدة",
};

export function displayLabel(value: string): string {
  return DISPLAY_LABELS[value] ?? value.replaceAll("_", " ");
}

const UNIT_LABELS: Record<string, string> = {
  ea: "قطعة", each: "قطعة", pcs: "قطع", piece: "قطعة", pieces: "قطع",
  tube: "أنبوب", kit: "طقم", kg: "كغ", g: "غرام", l: "لتر", liter: "لتر", m: "متر", meter: "متر", hr: "ساعة", hour: "ساعة",
};

const SERVICE_TYPE_LABELS: Record<string, string> = {
  "standard service": "خدمة اعتيادية",
  inspection: "معاينة وفحص",
  emergency: "خدمة طارئة",
  "follow-up": "زيارة متابعة",
  installation: "تركيب",
  maintenance: "صيانة",
};

/** Translate built-in catalog labels for display only; preserve custom names and stored values. */
export function serviceTypeLabel(value: string | null | undefined): string {
  if (!value) return "";
  return SERVICE_TYPE_LABELS[value.trim().toLowerCase()] ?? value;
}

const MATERIAL_LABELS: Record<string, string> = {
  "disposable supplies": "مستلزمات استهلاكية",
  "filter replacement": "استبدال الفلتر",
  sealant: "مادة مانعة للتسرّب",
  "service fee": "أجور الخدمة",
  "travel surcharge": "رسوم الانتقال",
};

/** Translate built-in material labels for display only; preserve stored values. */
export function materialLabel(value: string | undefined): string {
  if (!value) return "";
  return MATERIAL_LABELS[value.trim().toLowerCase()] ?? value;
}

export function unitLabel(value: string | undefined): string {
  if (!value) return "";
  return UNIT_LABELS[value.toLowerCase()] ?? value;
}
