import { useState } from "react";
import { format, startOfMonth, subDays } from "date-fns";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Download, Kanban, Layers, ListChecks, Loader2 } from "lucide-react";
import { MonthlyReport } from "@/components/crm/MonthlyReport";
import { MainLayout } from "@/components/layout/MainLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ActivityKind, ProductivityReport, useProductivityReport } from "@/hooks/use-crm-reports";

const KINDS: Array<{ key: ActivityKind; label: string; column: string }> = [
  { key: "ligacao", label: "Ligação", column: "Ligações" },
  { key: "whatsapp", label: "WhatsApp", column: "WhatsApp" },
  { key: "email", label: "E-mail", column: "E-mails" },
  { key: "reuniao", label: "Reunião", column: "Reuniões" },
  { key: "outro", label: "Outro contato", column: "Outros contatos" },
  { key: "tarefa", label: "Tarefa concluída", column: "Tarefas concluídas" },
  { key: "nota", label: "Nota", column: "Notas" },
  { key: "etapa", label: "Mudou de etapa", column: "Mudanças de etapa" },
  { key: "criada", label: "Negociação criada", column: "Criadas" },
  { key: "convertida", label: "Virou negociação", column: "Viraram negociação" },
  { key: "ganha", label: "Ganha", column: "Ganhas" },
  { key: "perdida", label: "Perdida", column: "Perdidas" },
];
const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.key, k.label])) as Record<ActivityKind, string>;
const DETAIL: Record<string, string> = {
  answered: "Atendeu", no_answer: "Não atendeu", voicemail: "Caixa postal", busy: "Ocupado", scheduled_callback: "Retorno agendado",
  deal_closed: "Negócio fechado", not_interested: "Sem interesse", interested: "Interessado", follow_up: "Follow-up", other: "Outro",
  sem_resposta: "Não respondeu", respondeu: "Respondeu", interessado: "Interessado", sem_interesse: "Sem interesse", outro: "Outro",
  task: "Tarefa", call: "Ligação", email: "E-mail", meeting: "Reunião",
};
const AREA = {
  carteira: { label: "Carteira", icon: Layers },
  funil: { label: "Funil", icon: Kanban },
  outros: { label: "Outros", icon: ListChecks },
};
const PAGE = 50;
const day = (d: Date) => format(d, "yyyy-MM-dd");
const when = (v: string) => format(new Date(v), "dd/MM/yyyy HH:mm");
const detail = (v?: string | null) => (v ? DETAIL[v] || v : "");
type Area = ProductivityReport["areas"][number];
const columnsOf = (area: Area) => KINDS.filter((k) => area.totals[k.key]);

function ActivitiesReport() {
  const [startDate, setStartDate] = useState(day(startOfMonth(new Date())));
  const [endDate, setEndDate] = useState(day(new Date()));
  const [userId, setUserId] = useState("all");
  const [area, setArea] = useState("all");
  const [kind, setKind] = useState("all");
  const [page, setPage] = useState(0);
  const { data, isLoading, isFetching, error } = useProductivityReport({
    startDate, endDate,
    userId: userId === "all" ? undefined : userId,
    area: area === "all" ? undefined : area,
  });

  const change = (fn: () => void) => { fn(); setPage(0); };
  const rows = (data?.rows || []).filter((r) => kind === "all" || r.kind === kind);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const current = Math.min(page, pages - 1);

  const exportXlsx = () => {
    if (!data) return;
    const used = KINDS.filter((k) => data.areas.some((a) => a.totals[k.key]));
    const summary = data.areas.flatMap((a) => a.users.map((u) => ({
      Onde: AREA[a.type].label, Nome: a.name, Pessoa: u.name,
      ...Object.fromEntries(used.map((k) => [k.column, u.totals[k.key] || 0])),
      Total: u.total,
    })));
    const list = rows.map((r) => ({
      Data: when(r.at), Pessoa: r.user_name || "Automático", Onde: AREA[r.area_type].label, Nome: r.area_name,
      Atividade: KIND_LABEL[r.kind], Cliente: r.subject || "", Empresa: r.company_name || "", Telefone: r.phone || "",
      Resultado: detail(r.detail), "Observações": (r.notes || "").slice(0, 32000),
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), "Resumo");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(list), "Atividades");
    XLSX.writeFile(wb, `produtividade-${startDate}-a-${endDate}.xlsx`);
    toast.success("Relatório exportado");
  };

  return (
      <div className="space-y-6">
        <p className="text-sm text-muted-foreground">O que cada pessoa fez em cada carteira e em cada funil.</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-wrap gap-1">
            {[
              { label: "Hoje", from: new Date() },
              { label: "7 dias", from: subDays(new Date(), 6) },
              { label: "Este mês", from: startOfMonth(new Date()) },
            ].map((p) => (
              <Button key={p.label} type="button" size="sm" className="h-10"
                variant={startDate === day(p.from) && endDate === day(new Date()) ? "default" : "outline"}
                onClick={() => change(() => { setStartDate(day(p.from)); setEndDate(day(new Date())); })}>
                {p.label}
              </Button>
            ))}
          </div>
          <div className="space-y-1">
            <Label className="text-xs" htmlFor="prod-de">De</Label>
            <Input id="prod-de" type="date" value={startDate} onChange={(e) => e.target.value && change(() => setStartDate(e.target.value))} className="w-40" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs" htmlFor="prod-ate">Até</Label>
            <Input id="prod-ate" type="date" value={endDate} onChange={(e) => e.target.value && change(() => setEndDate(e.target.value))} className="w-40" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Carteira ou funil</Label>
            <Select value={area} onValueChange={(v) => change(() => setArea(v))}>
              <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tudo</SelectItem>
                <SelectItem value="carteira">Todas as carteiras</SelectItem>
                <SelectItem value="funil">Todos os funis</SelectItem>
                <SelectItem value="outros">Fora dos funis</SelectItem>
                {!!data?.options.carteiras.length && (
                  <SelectGroup>
                    <SelectLabel>Carteiras</SelectLabel>
                    {data.options.carteiras.map((c) => <SelectItem key={c.id} value={`carteira:${c.id}`}>{c.name}</SelectItem>)}
                  </SelectGroup>
                )}
                {!!data?.options.funnels.length && (
                  <SelectGroup>
                    <SelectLabel>Funis</SelectLabel>
                    {data.options.funnels.map((f) => <SelectItem key={f.id} value={`funil:${f.id}`}>{f.name}</SelectItem>)}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
          </div>
          {!!data?.options.users.length && (
            <div className="space-y-1">
              <Label className="text-xs">Pessoa</Label>
              <Select value={userId} onValueChange={(v) => change(() => setUserId(v))}>
                <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas</SelectItem>
                  {data.options.users.map((u) => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <Button variant="outline" onClick={exportXlsx} disabled={!data?.total || isFetching}>
            {isFetching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}Exportar XLSX
          </Button>
        </div>

        {isLoading && <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>}
        {error && !isLoading && <p className="rounded-lg border border-destructive/40 p-4 text-sm text-destructive">Não foi possível carregar o relatório: {(error as Error).message}</p>}
        {data && data.areas.length === 0 && (
          <p className="rounded-lg border p-8 text-center text-sm text-muted-foreground">Nenhuma atividade registrada neste período.</p>
        )}

        {data?.areas.map((a) => {
          const Icon = AREA[a.type].icon;
          const cols = columnsOf(a);
          return (
            <Card key={a.key}>
              <CardHeader className="pb-3">
                <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                  <Icon className="h-4 w-4 text-primary" />{a.name}
                  <Badge variant="outline">{AREA[a.type].label}</Badge>
                  <span className="text-sm font-normal text-muted-foreground">
                    {a.total} {a.total === 1 ? "atividade" : "atividades"} · {a.clients} {a.clients === 1 ? "cliente" : "clientes"}
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pessoa</TableHead>
                      {cols.map((k) => <TableHead key={k.key} className="text-right">{k.column}</TableHead>)}
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {a.users.map((u) => (
                      <TableRow key={u.user_id || "auto"}>
                        <TableCell className="font-medium">{u.name}</TableCell>
                        {cols.map((k) => <TableCell key={k.key} className="text-right">{u.totals[k.key] || 0}</TableCell>)}
                        <TableCell className="text-right font-semibold">{u.total}</TableCell>
                      </TableRow>
                    ))}
                    {a.users.length > 1 && (
                      <TableRow className="bg-muted/40 font-semibold">
                        <TableCell>Total</TableCell>
                        {cols.map((k) => <TableCell key={k.key} className="text-right">{a.totals[k.key]}</TableCell>)}
                        <TableCell className="text-right">{a.total}</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          );
        })}

        {!!data?.total && (
          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
              <CardTitle className="text-base">Atividades uma a uma</CardTitle>
              <Select value={kind} onValueChange={(v) => change(() => setKind(v))}>
                <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas as atividades</SelectItem>
                  {KINDS.map((k) => <SelectItem key={k.key} value={k.key}>{k.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </CardHeader>
            <CardContent className="space-y-3">
              {data.truncated && (
                <p className="text-sm text-amber-700 dark:text-amber-400">
                  A lista e a planilha trazem as {data.rows.length.toLocaleString("pt-BR")} atividades mais recentes. Os totais acima contam todas. Para ver o resto, escolha um período menor.
                </p>
              )}
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Data</TableHead><TableHead>Pessoa</TableHead><TableHead>Carteira ou funil</TableHead>
                      <TableHead>Atividade</TableHead><TableHead>Cliente</TableHead><TableHead>Observações</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.slice(current * PAGE, (current + 1) * PAGE).map((r) => (
                      <TableRow key={`${r.kind}-${r.id}`}>
                        <TableCell className="whitespace-nowrap">{when(r.at)}</TableCell>
                        <TableCell>{r.user_name || "Automático"}</TableCell>
                        <TableCell>{r.area_name}</TableCell>
                        <TableCell>
                          <p>{KIND_LABEL[r.kind]}</p>
                          {r.detail && <p className="text-xs text-muted-foreground">{detail(r.detail)}</p>}
                        </TableCell>
                        <TableCell>
                          <p className="font-medium">{r.subject || "-"}</p>
                          {r.company_name && r.company_name !== r.subject && <p className="text-xs text-muted-foreground">{r.company_name}</p>}
                        </TableCell>
                        <TableCell className="max-w-72 truncate text-xs text-muted-foreground" title={r.notes || undefined}>{r.notes || "-"}</TableCell>
                      </TableRow>
                    ))}
                    {rows.length === 0 && (
                      <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Nenhuma atividade desse tipo no período.</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
              <div className="flex items-center justify-between text-sm text-muted-foreground">
                <span>{rows.length} {rows.length === 1 ? "atividade" : "atividades"}</span>
                <div className="flex items-center gap-2">
                  <Button size="icon" variant="outline" aria-label="Página anterior" disabled={current === 0} onClick={() => setPage(current - 1)}><ChevronLeft className="h-4 w-4" /></Button>
                  <span>{current + 1} de {pages}</span>
                  <Button size="icon" variant="outline" aria-label="Próxima página" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}><ChevronRight className="h-4 w-4" /></Button>
                </div>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
  );
}

export default function RelatorioProdutividade() {
  return (
    <MainLayout>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Relatório de Produtividade</h1>
        <Tabs defaultValue="mes">
          <TabsList>
            <TabsTrigger value="mes">Resumo do mês</TabsTrigger>
            <TabsTrigger value="atividades">Atividades</TabsTrigger>
          </TabsList>
          <TabsContent value="mes" className="mt-4"><MonthlyReport /></TabsContent>
          <TabsContent value="atividades" className="mt-4"><ActivitiesReport /></TabsContent>
        </Tabs>
      </div>
    </MainLayout>
  );
}
