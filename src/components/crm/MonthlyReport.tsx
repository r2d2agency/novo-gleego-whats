import { useState } from "react";
import { addMonths, endOfMonth, format, startOfMonth } from "date-fns";
import { ptBR } from "date-fns/locale";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Download, FileText, Loader2, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MonthlyDeal, MonthlyMetric, MonthlyReportData, useMonthlyReport } from "@/hooks/use-crm-reports";
import { MonthlyReportSettings } from "./MonthlyReportSettings";

const COLUMNS = [
  { key: "contacts", label: "Registros de ligações/contatos" },
  { key: "post", label: "Ligações de pós-vendas" },
  { key: "update", label: "Ligações de atualizações cadastrais" },
  { key: "emails", label: "E-mails enviados" },
  { key: "proposals", label: "Propostas realizadas" },
  { key: "sales", label: "Vendas" },
] as const;
type ColumnKey = (typeof COLUMNS)[number]["key"];
const METRIC_LABEL: Record<MonthlyMetric, string> = {
  post: "Pós-vendas finalizados", update: "Atualizações cadastrais finalizadas", proposals: "Propostas em aberto", sales: "Vendas",
};
const DEAL_METRICS = Object.keys(METRIC_LABEL) as MonthlyMetric[];
const isDealMetric = (key: ColumnKey): key is MonthlyMetric => (DEAL_METRICS as string[]).includes(key);

const percent = (n: number) => `${n.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const brDate = (v: string) => new Date(v).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const ORDER = ["Pré-pago", "Pós-pago", "Receptivo", "Ativo"];
const rank = (name: string) => (name === "Não informado" ? 99 : ORDER.includes(name) ? ORDER.indexOf(name) : 50);

/** Vendas de cada pessoa separadas por modalidade ou por origem. */
function breakdown(data: MonthlyReportData, field: "modality" | "origin") {
  const sales = data.deals.filter((d) => d.metric === "sales");
  const known = field === "modality" ? ["Pré-pago", "Pós-pago"] : ["Receptivo", "Ativo"];
  const columns = [...new Set([...known, ...sales.map((d) => d[field] || "Não informado")])]
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "pt-BR"));
  const count = (list: MonthlyDeal[]) => columns.map((c) => list.filter((d) => (d[field] || "Não informado") === c).length);
  const rows = data.users.filter((u) => u.sales > 0)
    .map((u) => ({ name: u.name, counts: count(sales.filter((d) => d.user_id === u.user_id)), total: u.sales }));
  return { columns, rows, totals: count(sales), total: sales.length };
}

function BreakdownCard({ title, data, field }: { title: string; data: MonthlyReportData; field: "modality" | "origin" }) {
  const b = breakdown(data, field);
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Colaborador(a)</TableHead>
              {b.columns.map((c) => <TableHead key={c} className="text-right">{c}</TableHead>)}
              <TableHead className="text-right">Vendas</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {b.rows.map((r) => (
              <TableRow key={r.name}>
                <TableCell className="font-medium">{r.name}</TableCell>
                {r.counts.map((n, i) => <TableCell key={b.columns[i]} className="text-right tabular-nums">{n}</TableCell>)}
                <TableCell className="text-right font-semibold tabular-nums">{r.total}</TableCell>
              </TableRow>
            ))}
            <TableRow className="bg-muted/40 font-semibold">
              <TableCell>Total</TableCell>
              {b.totals.map((n, i) => (
                <TableCell key={b.columns[i]} className="text-right tabular-nums">
                  {n}{b.total > 0 && <span className="block text-xs font-normal text-muted-foreground">{percent((n / b.total) * 100)}</span>}
                </TableCell>
              ))}
              <TableCell className="text-right tabular-nums">{b.total}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function MonthlyReport() {
  const [month, setMonth] = useState(startOfMonth(new Date()));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [detail, setDetail] = useState<{ metric: MonthlyMetric; userId?: string | null; name: string } | null>(null);
  const { data, isLoading, isFetching, isPlaceholderData, error } = useMonthlyReport({
    startDate: format(month, "yyyy-MM-dd"), endDate: format(endOfMonth(month), "yyyy-MM-dd"),
  });

  const monthName = format(month, "MMMM 'de' yyyy", { locale: ptBR });
  const isCurrentMonth = month >= startOfMonth(new Date());
  const active = (data?.users || []).filter((u) => u.total + u.sales > 0);
  const idle = (data?.users.length || 0) - active.length;
  const sum = (key: ColumnKey | "total") => active.reduce((acc, u) => acc + u[key], 0);
  const salesTotal = sum("sales");
  const missing = data ? [
    !data.config.post.funnel_id && "pós-venda",
    !data.config.update.funnel_id && "atualização cadastral",
    !data.config.proposal.stage_ids.length && "propostas",
  ].filter(Boolean) as string[] : [];
  const detailDeals = detail && data
    ? data.deals.filter((d) => d.metric === detail.metric && (detail.userId === undefined || d.user_id === detail.userId))
    : [];

  const exportXlsx = () => {
    if (!data) return;
    const wb = XLSX.utils.book_new();
    const line = (name: string, values: Record<ColumnKey, number>, share: number, total: number) => ({
      "Colaborador(a)": name,
      ...Object.fromEntries(COLUMNS.map((c) => [c.label, values[c.key]])),
      "% das vendas": percent(share), "Total de atividades": total,
    });
    const totals = Object.fromEntries(COLUMNS.map((c) => [c.key, sum(c.key)])) as Record<ColumnKey, number>;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
      ...active.map((u) => line(u.name, u, u.sales_percent, u.total)),
      line("Total", totals, salesTotal ? 100 : 0, sum("total")),
    ]), "Produtividade");
    for (const [sheet, field] of [["Modalidade das vendas", "modality"], ["Origem das vendas", "origin"]] as const) {
      const b = breakdown(data, field);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
        ["Colaborador(a)", ...b.columns, "Vendas"],
        ...b.rows.map((r) => [r.name, ...r.counts, r.total]),
        ["Total", ...b.totals, b.total],
      ]), sheet);
    }
    const nameOf = new Map(data.users.map((u) => [u.user_id, u.name]));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.deals.map((d) => ({
      Tipo: METRIC_LABEL[d.metric], "Colaborador(a)": nameOf.get(d.user_id) || "", Data: brDate(d.at), "Negociação": d.title,
      Empresa: d.company || "", Funil: d.funnel || "", Etapa: d.stage || "", Valor: d.value,
      Modalidade: d.modality || "", Origem: d.origin || "",
    }))), "Conferência");
    XLSX.writeFile(wb, `produtividade-${format(month, "yyyy-MM")}.xlsx`);
    toast.success("Relatório exportado");
  };

  const exportPdf = async () => {
    if (!data) return;
    setPdfBusy(true);
    try {
      const { saveMonthlyReportPdf } = await import("@/lib/monthly-report-pdf");
      const share = (n: number, total: number) => (total ? `${n} (${percent((n / total) * 100)})` : String(n));
      const sales = ([["Modalidade das vendas", "modality"], ["Origem das vendas", "origin"]] as const).map(([title, field]) => {
        const b = breakdown(data, field);
        return {
          title, head: ["Colaborador(a)", ...b.columns, "Vendas"],
          rows: b.rows.map((r) => [r.name, ...r.counts, r.total]),
          total: ["Total", ...b.totals.map((n) => share(n, b.total)), b.total],
        };
      });
      saveMonthlyReportPdf({
        monthName,
        fileName: `produtividade-${format(month, "yyyy-MM")}.pdf`,
        note: "O total de atividades não soma as vendas.",
        tables: [
          {
            title: "Produtividade por colaborador(a)",
            head: ["Colaborador(a)", ...COLUMNS.map((c) => c.label), "% das vendas", "Total de atividades"],
            rows: active.map((u) => [u.name, ...COLUMNS.map((c) => u[c.key]), percent(u.sales_percent), u.total]),
            total: ["Total", ...COLUMNS.map((c) => sum(c.key)), percent(salesTotal ? 100 : 0), sum("total")],
          },
          ...(salesTotal ? sales : []),
        ],
      });
      toast.success("PDF gerado");
    } catch (e) {
      console.error(e);
      toast.error("Não foi possível gerar o PDF. Atualize a página e tente de novo.");
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-md border">
          <Button variant="ghost" size="icon" aria-label="Mês anterior" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <span className="min-w-36 text-center text-sm font-medium first-letter:uppercase">{monthName}</span>
          <Button variant="ghost" size="icon" aria-label="Próximo mês" disabled={isCurrentMonth} onClick={() => setMonth(addMonths(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
        </div>
        <Button variant="outline" onClick={exportXlsx} disabled={!active.length || isFetching}>
          {isFetching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}Exportar XLSX
        </Button>
        <Button variant="outline" onClick={exportPdf} disabled={!active.length || isFetching || pdfBusy}>
          {pdfBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}Exportar PDF
        </Button>
        {data?.can_configure && (
          <Button variant="outline" onClick={() => setSettingsOpen(true)}><Settings2 className="mr-2 h-4 w-4" />O que conta</Button>
        )}
      </div>

      {data?.can_configure && (!data.configured || missing.length > 0) && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          {missing.length > 0 && <>Falta dizer onde fica: <strong>{missing.join(", ")}</strong>. Até lá, essa coluna fica em zero. </>}
          {!data.configured && "As etapas foram sugeridas pelo nome. "}
          Confira em <strong>O que conta</strong>.
        </p>
      )}

      {isLoading && <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>}
      {error && !isLoading && <p className="rounded-lg border border-destructive/40 p-4 text-sm text-destructive">Não foi possível carregar o relatório: {(error as Error).message}</p>}

      {data && !error && (
        <div className={isPlaceholderData ? "space-y-4 opacity-50" : "space-y-4"}>
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Produtividade por colaborador(a)</CardTitle></CardHeader>
            <CardContent>
              {active.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">Nada registrado neste mês.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="sticky left-0 z-10 bg-card">Colaborador(a)</TableHead>
                      {COLUMNS.map((c) => <TableHead key={c.key} className="min-w-24 text-right">{c.label}</TableHead>)}
                      <TableHead className="text-right">% das vendas</TableHead>
                      <TableHead className="text-right">Total de atividades</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {active.map((u) => (
                      <TableRow key={u.user_id || "none"}>
                        <TableCell className="sticky left-0 z-10 max-w-36 bg-card font-medium">{u.name}</TableCell>
                        {COLUMNS.map((c) => {
                          const metric = c.key;
                          return (
                            <TableCell key={metric} className="text-right tabular-nums">
                              {isDealMetric(metric) && u[metric] > 0 ? (
                                <button type="button" className="px-2 py-1 font-medium text-primary underline underline-offset-4"
                                  aria-label={`Ver ${METRIC_LABEL[metric]} de ${u.name}`}
                                  onClick={() => setDetail({ metric, userId: u.user_id, name: u.name })}>{u[metric]}</button>
                              ) : <span className={isDealMetric(metric) ? "px-2" : undefined}>{u[metric]}</span>}
                            </TableCell>
                          );
                        })}
                        <TableCell className="text-right tabular-nums">{percent(u.sales_percent)}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{u.total}</TableCell>
                      </TableRow>
                    ))}
                    {active.length > 1 && (
                      <TableRow className="bg-muted/40 font-semibold">
                        <TableCell className="sticky left-0 z-10 bg-muted">Total</TableCell>
                        {COLUMNS.map((c) => (
                          <TableCell key={c.key} className="text-right tabular-nums"><span className={isDealMetric(c.key) ? "px-2" : undefined}>{sum(c.key)}</span></TableCell>
                        ))}
                        <TableCell className="text-right tabular-nums">{percent(salesTotal ? 100 : 0)}</TableCell>
                        <TableCell className="text-right tabular-nums">{sum("total")}</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              )}
              <p className="mt-3 text-xs text-muted-foreground">
                O total de atividades não soma as vendas. Toque em um número sublinhado para ver as negociações.
                {idle > 0 && ` ${idle} ${idle === 1 ? "pessoa sem registro" : "pessoas sem registro"} neste mês.`}
              </p>
            </CardContent>
          </Card>

          {data.deals.some((d) => d.metric === "sales") && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <BreakdownCard title="Modalidade das vendas" data={data} field="modality" />
              <BreakdownCard title="Origem das vendas" data={data} field="origin" />
            </div>
          )}
        </div>
      )}

      <Dialog open={!!detail} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{detail && METRIC_LABEL[detail.metric]}</DialogTitle>
            <DialogDescription>{detail?.name} · {monthName} · {detailDeals.length}</DialogDescription>
          </DialogHeader>
          <ul className="min-h-0 flex-1 divide-y overflow-y-auto">
            {detailDeals.map((d) => (
              <li key={d.id} className="py-2 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="font-medium">{d.title}</span>
                  <span className="shrink-0 text-muted-foreground">{brDate(d.at)}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {[d.company !== d.title && d.company, d.funnel, d.stage, d.modality, d.origin].filter(Boolean).join(" · ")}
                </p>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      {data?.can_configure && settingsOpen && <MonthlyReportSettings data={data} onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
