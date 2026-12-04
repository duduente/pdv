import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export function paginate<T>(items: T[], page: number, pageSize: number) {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(Math.max(1, page), pageCount);
  const start = (currentPage - 1) * pageSize;
  return { pageItems: items.slice(start, start + pageSize), currentPage, pageCount, start };
}

/** Local pagination state that returns to page 1 whenever the filters (resetKey) change. */
export function usePagination<T>(items: T[], resetKey: string = '') {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZE_OPTIONS[0]);
  useEffect(() => { setPage(1); }, [resetKey]);
  const result = paginate(items, page, pageSize);
  return {
    ...result,
    pageSize,
    total: items.length,
    setPage,
    setPageSize: (size: number) => { setPageSize(size); setPage(1); },
  };
}

export function PaginationControls({ pagination }: { pagination: Pick<ReturnType<typeof usePagination>, 'currentPage' | 'pageCount' | 'pageSize' | 'total' | 'start' | 'setPage' | 'setPageSize'> }) {
  const { currentPage, pageCount, pageSize, total, start, setPage, setPageSize } = pagination;
  if (!total) return null;
  const end = Math.min(total, start + pageSize);
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm">
      <label className="flex items-center gap-2 text-muted-foreground">
        Itens por página
        <select
          aria-label="Itens por página"
          value={pageSize}
          onChange={(event) => setPageSize(Number(event.target.value))}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
        >
          {PAGE_SIZE_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">{start + 1}–{end} de {total}</span>
        <Button type="button" size="icon" variant="outline" className="h-9 w-9" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} aria-label="Página anterior"><ChevronLeft className="h-4 w-4" /></Button>
        <span className="min-w-[4.5rem] text-center text-muted-foreground">Página {currentPage}/{pageCount}</span>
        <Button type="button" size="icon" variant="outline" className="h-9 w-9" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)} aria-label="Próxima página"><ChevronRight className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}
