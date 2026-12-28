import { ChevronLeft, ChevronRight } from "lucide-preact";
import type { PaginatedState } from "../types";

interface Props {
  pag: PaginatedState;
  setPage: (page: number) => void;
}

export function Pagination({ pag, setPage }: Props) {
  const totalPages = Math.ceil(pag.total / pag.limit) || 1;
  if (totalPages <= 1) return null;

  return (
    <div class="pagination">
      <button
        class="pagination-btn"
        aria-label="الصفحة السابقة"
        disabled={pag.page <= 1}
        onClick={() => setPage(pag.page - 1)}
      >
        <ChevronLeft size={14} />
      </button>
      <span class="pagination-info">
        الصفحة {pag.page} من {totalPages} (الإجمالي: {pag.total})
      </span>
      <button
        class="pagination-btn"
        aria-label="الصفحة التالية"
        disabled={pag.page >= totalPages}
        onClick={() => setPage(pag.page + 1)}
      >
        <ChevronRight size={14} />
      </button>
    </div>
  );
}
