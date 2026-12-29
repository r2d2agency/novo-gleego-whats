import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const fmt = (n: number) => n.toLocaleString("pt-BR");
export const PAGE_SIZES = [50, 100, 200, 500];

interface Props {
  page: number;
  pageSize: number;
  total: number;
  loading?: boolean;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}

export function CarteiraPager({ page, pageSize, total, loading, onPage, onPageSize }: Props) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= PAGE_SIZES[0]) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <span className="text-muted-foreground">
        {fmt(Math.min((page - 1) * pageSize + 1, total))}–{fmt(Math.min(page * pageSize, total))} de {fmt(total)} contatos
        {loading && <Loader2 className="ml-2 inline h-3.5 w-3.5 animate-spin" />}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={String(pageSize)} onValueChange={(v) => onPageSize(Number(v))}>
          <SelectTrigger className="h-8 w-[145px]" aria-label="Contatos por página"><SelectValue /></SelectTrigger>
          <SelectContent>
            {PAGE_SIZES.map((n) => <SelectItem key={n} value={String(n)}>{n} por página</SelectItem>)}
          </SelectContent>
        </Select>
        <Button variant="outline" size="sm" className="h-8" onClick={() => onPage(1)} disabled={page <= 1}>Primeira</Button>
        <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Página anterior" onClick={() => onPage(page - 1)} disabled={page <= 1}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <span className="tabular-nums">Página {fmt(page)} de {fmt(pages)}</span>
        <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Próxima página" onClick={() => onPage(page + 1)} disabled={page >= pages}>
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="sm" className="h-8" onClick={() => onPage(pages)} disabled={page >= pages}>Última</Button>
      </div>
    </div>
  );
}
