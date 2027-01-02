import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Check, ExternalLink, Loader2, Users, Briefcase, AlertTriangle, Download, ChevronLeft, ChevronRight,
} from "lucide-react";
import { format, subDays, startOfMonth } from "date-fns";
import { toast } from "sonner";
import { useExternalForms, ExternalForm, FormSubmission } from "@/hooks/use-external-forms";

const PAGE_SIZE = 25;

type Status = "all" | "complete" | "incomplete";
type Period = "all" | "today" | "yesterday" | "last_7" | "last_30" | "this_month" | "custom";
const ymd = (d: Date) => format(d, "yyyy-MM-dd");

function periodRange(period: Exclude<Period, "custom">) {
  const now = new Date();
  switch (period) {
    case "all": return { start: "", end: "" };
    case "today": return { start: ymd(now), end: ymd(now) };
    case "yesterday": return { start: ymd(subDays(now, 1)), end: ymd(subDays(now, 1)) };
    case "last_7": return { start: ymd(subDays(now, 6)), end: ymd(now) };
    case "last_30": return { start: ymd(subDays(now, 29)), end: ymd(now) };
    case "this_month": return { start: ymd(startOfMonth(now)), end: ymd(now) };
  }
}

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  });

function statusLabel(sub: FormSubmission) {
  if (sub.deal_id) return "Criado no CRM";
  if (sub.routing_error) return "Erro ao criar no CRM";
  if (sub.prospect_converted_at) return "Convertido";
  if (sub.prospect_id) return "Prospect";
  return "Novo";
}

const asText = (v: unknown) =>
  v == null ? "" : Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v);

interface FormSubmissionsDialogProps {
  open: boolean;
  onClose: () => void;
  form: ExternalForm;
}

export function FormSubmissionsDialog({
  open,
  onClose,
  form,
}: FormSubmissionsDialogProps) {
  const [submissions, setSubmissions] = useState<FormSubmission[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [period, setPeriod] = useState<Period>("all");
  const [range, setRange] = useState({ start: "", end: "" });
  const [status, setStatus] = useState<Status>("all");
  const filters = { ...range, status: status === "all" ? undefined : status };
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [exporting, setExporting] = useState(false);

  const { getForm, getSubmissions } = useExternalForms();

  const invalidRange = !!range.start && !!range.end && range.start > range.end;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  useEffect(() => {
    if (!open || !form.id || invalidRange) return;
    let current = true; // ignora a resposta de um filtro que já mudou
    setLoading(true);
    setError(null);
    getSubmissions(form.id, { page, limit: PAGE_SIZE, ...filters })
      .then((data) => {
        if (!current) return;
        setSubmissions(data.rows);
        setTotal(data.total);
      })
      .catch((err) => { if (current) setError(err instanceof Error ? err.message : "Erro ao carregar os leads"); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, form.id, page, range.start, range.end, status, invalidRange, reloadKey]);

  const changeRange = (next: { start: string; end: string }) => {
    setRange(next);
    setPage(1);
  };

  const changePeriod = (value: Period) => {
    setPeriod(value);
    if (value !== "custom") changeRange(periodRange(value));
  };

  // Exporta todos os leads do filtro, não só a página aberta
  const exportXlsx = async () => {
    setExporting(true);
    try {
      const all = new Map<string, FormSubmission>();
      for (let p = 1; ; p++) {
        const data = await getSubmissions(form.id, { page: p, limit: 1000, ...filters });
        data.rows.forEach((r) => all.set(r.id, r));
        if (data.rows.length < 1000) break;
      }

      // Uma coluna por pergunta do formulário; respostas de perguntas já removidas vão no fim
      const standard = new Set(["name", "phone", "email", "city", "state"]);
      const questions = new Map<string, string>();
      const full = await getForm(form.id);
      (full?.fields || []).forEach((f) => { if (!standard.has(f.field_key)) questions.set(f.field_key, f.field_label); });
      all.forEach((s) => Object.keys(s.data || {}).forEach((k) => {
        if (!standard.has(k) && !questions.has(k)) questions.set(k, k);
      }));

      const header = [
        "Data", "Nome", "Telefone", "E-mail", "Cidade", "UF", ...questions.values(),
        "Cadastro", "Mensagem ao terminar", "Status", "Funil", "Etapa", "Dono", "Erro", "Indicações", "UTM origem", "UTM mídia", "UTM campanha",
      ];
      const rows = [...all.values()].map((s) => [
        formatDateTime(s.created_at),
        s.name || s.data?.name, s.phone || s.data?.phone, s.email || s.data?.email,
        s.city || s.data?.city, s.state || s.data?.state,
        ...[...questions.keys()].map((k) => s.data?.[k]),
        s.is_partial ? "Incompleto" : "Completo", s.finish_error ? `Não enviada: ${s.finish_error}` : "", statusLabel(s), s.funnel_name, s.stage_name, s.deal_owner_name, s.routing_error,
        Array.isArray(s.referrals) ? s.referrals.map((r) => `${r.name} (${r.phone})`).join("; ") : "",
        s.utm_source, s.utm_medium, s.utm_campaign,
      ].map(asText));

      const XLSX = await import("xlsx");
      const sheet = XLSX.utils.aoa_to_sheet([header, ...rows]);
      sheet["!cols"] = header.map((h, i) => ({
        wch: Math.min(40, Math.max(h.length, ...rows.slice(0, 200).map((r) => r[i].length)) + 2),
      }));
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, "Leads");
      const days = range.start || range.end ? `_${range.start || "inicio"}_a_${range.end || ymd(new Date())}` : "";
      XLSX.writeFile(book, `leads_${form.slug}${days}.xlsx`);
      toast.success(`${rows.length} leads exportados`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao exportar");
    } finally {
      setExporting(false);
    }
  };

  const navigateToProspects = () => {
    window.location.href = `/crm/prospects?source=${encodeURIComponent(form.name)}`;
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" />
            Leads Capturados - {form.name}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1.5 w-full sm:w-44">
            <Label>Período</Label>
            <Select value={period} onValueChange={(v) => changePeriod(v as Period)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os dias</SelectItem>
                <SelectItem value="today">Hoje</SelectItem>
                <SelectItem value="yesterday">Ontem</SelectItem>
                <SelectItem value="last_7">Últimos 7 dias</SelectItem>
                <SelectItem value="last_30">Últimos 30 dias</SelectItem>
                <SelectItem value="this_month">Este mês</SelectItem>
                <SelectItem value="custom">Escolher dias</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {period === "custom" && (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="leads-start">De</Label>
                <Input id="leads-start" type="date" value={range.start}
                  onChange={(e) => changeRange({ ...range, start: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="leads-end">Até</Label>
                <Input id="leads-end" type="date" value={range.end}
                  onChange={(e) => changeRange({ ...range, end: e.target.value })} />
              </div>
            </>
          )}
          <div className="grid gap-1.5 w-full sm:w-40">
            <Label>Cadastro</Label>
            <Select value={status} onValueChange={(v) => { setStatus(v as Status); setPage(1); }}>
              <SelectTrigger aria-label="Cadastro"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="complete">Completos</SelectItem>
                <SelectItem value="incomplete">Incompletos</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex gap-2 sm:ml-auto">
            <Button variant="outline" size="sm" onClick={navigateToProspects}>
              <ExternalLink className="h-4 w-4 mr-2" />
              Ver no CRM
            </Button>
            <Button size="sm" onClick={exportXlsx} disabled={exporting || loading || invalidRange || !!error || total === 0}>
              {exporting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
              Exportar XLSX
            </Button>
          </div>
        </div>

        {invalidRange ? (
          <p className="py-12 text-center text-sm text-muted-foreground">
            A data inicial precisa ser antes da data final.
          </p>
        ) : error ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={() => setReloadKey((k) => k + 1)}>Tentar de novo</Button>
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        ) : submissions.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <Users className="h-12 w-12 text-muted-foreground mb-4" />
            <p className="text-muted-foreground">
              {range.start || range.end || status !== "all" ? "Nenhum lead com esse filtro" : "Nenhum lead capturado ainda"}
            </p>
            {!range.start && !range.end && status === "all" && (
              <p className="text-sm text-muted-foreground">
                Compartilhe o link do formulário para começar a receber leads
              </p>
            )}
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-0 overflow-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nome</TableHead>
                    <TableHead>Telefone</TableHead>
                    <TableHead>Cidade/UF</TableHead>
                    <TableHead>Data</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {submissions.map((sub) => (
                    <TableRow key={sub.id}>
                      <TableCell className="font-medium">
                        {sub.name || sub.data?.name || "-"}
                        {sub.is_partial && (
                          <Badge variant="outline" className="ml-2 border-amber-500 text-amber-600">Incompleto</Badge>
                        )}
                        {sub.finish_error && (
                          <p className="text-xs font-normal text-destructive">Mensagem não enviada: {sub.finish_error}</p>
                        )}
                      </TableCell>
                      <TableCell>
                        {sub.phone || sub.data?.phone || "-"}
                      </TableCell>
                      <TableCell>
                        {[sub.city, sub.state].filter(Boolean).join(", ") || "-"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {formatDateTime(sub.created_at)}
                      </TableCell>
                      <TableCell>
                        {sub.deal_id ? (
                          <>
                            <Badge className="bg-blue-600">
                              <Briefcase className="h-3 w-3 mr-1" />
                              Criado no CRM
                            </Badge>
                            <p className="text-xs text-muted-foreground mt-1">
                              {sub.funnel_name || "—"} · {sub.stage_name || "—"}
                              {sub.deal_owner_name && (
                                <>
                                  <br />
                                  Dono: {sub.deal_owner_name}
                                </>
                              )}
                            </p>
                          </>
                        ) : sub.routing_error ? (
                          <Badge variant="destructive" className="cursor-help" title={sub.routing_error}>
                            <AlertTriangle className="h-3 w-3 mr-1" />
                            Erro ao criar no CRM
                          </Badge>
                        ) : sub.prospect_converted_at ? (
                          <Badge className="bg-green-600">
                            <Check className="h-3 w-3 mr-1" />
                            Convertido
                          </Badge>
                        ) : sub.prospect_id ? (
                          <Badge variant="secondary">Prospect</Badge>
                        ) : (
                          <Badge variant="outline">Novo</Badge>
                        )}
                        {sub.routing_error && (
                          <p className="text-xs text-destructive mt-1 max-w-[220px] truncate" title={sub.routing_error}>
                            {sub.routing_error}
                          </p>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                {(page - 1) * PAGE_SIZE + 1}–{(page - 1) * PAGE_SIZE + submissions.length} de {total} leads
              </p>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Página anterior">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="text-sm whitespace-nowrap">Página {page} de {pages}</span>
                <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Próxima página">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
