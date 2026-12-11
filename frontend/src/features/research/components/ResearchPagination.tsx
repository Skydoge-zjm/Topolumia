type PageInfo = {
  items: unknown[];
  total: number;
  nextOffset: number | null;
};

export function ResearchPagination({ page, offset, pageSize, onChange, en }: {
  page?: PageInfo;
  offset: number;
  pageSize: number;
  onChange: (offset: number) => void;
  en: boolean;
}) {
  const next = page?.nextOffset ?? null;
  if (offset === 0 && next === null) return null;

  const first = page?.items.length ? offset + 1 : 0;
  const last = page?.items.length ? offset + page.items.length : 0;

  return (
    <nav className="research-pagination" aria-label={en ? "Pages" : "分页"}>
      <span className="research-pagination-status" aria-live="polite">
        {page && (en ? `${first}–${last} of ${page.total}` : `第 ${first}–${last} 项，共 ${page.total} 项`)}
      </span>
      <button type="button" className="button" disabled={!offset} onClick={() => onChange(Math.max(0, offset - pageSize))}>
        {en ? "Previous" : "上一页"}
      </button>
      <button type="button" className="button" disabled={next === null} onClick={() => { if (next !== null) onChange(next); }}>
        {en ? "Next" : "下一页"}
      </button>
    </nav>
  );
}
