import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Loader2, MessageSquare, MoreHorizontal, Search, Send } from "lucide-react";
import { toast } from "sonner";
import { MainLayout } from "@/components/layout/MainLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RecoveryLead, RecoveryStatus, useExternalForms } from "@/hooks/use-external-forms";
import { api } from "@/lib/api";

const PAGE_SIZE = 25;

const STATUS: Record<RecoveryStatus, { label: string; className: string }> = {
  waiting: { label: "Aguardando", className: "border-amber-500 text-amber-600" },
  sent: { label: "Mensagem enviada", className: "border-blue-500 text-blue-600" },
  replied: { label: "Respondeu", className: "border-violet-500 text-violet-600" },
  recovered: { label: "Recuperado", className: "border-green-600 text-green-600" },
  converted: { label: "Virou lead", className: "border-green-600 text-green-600" },
  discarded: { label: "Descartado", className: "text-muted-foreground" },
  error: { label: "Falha no envio", className: "border-destructive text-destructive" },
};
const CARDS: RecoveryStatus[] = ["waiting", "sent", "replied", "recovered"];

const when = (value: string) =>
  new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

type Action = "send" | "convert" | "discard" | "restore";
const DONE: Record<Action, string> = {
  send: "Mensagem enviada",
  convert: "Enviado como lead",
  discard: "Descartado. Não recebe mais mensagens",
  restore: "Voltou para a recuperação",
};

export default function RecuperacaoLeads() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { forms } = useExternalForms();
  const [status, setStatus] = useState<RecoveryStatus | "all">("all");
  const [formId, setFormId] = useState("all");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => { setSearch(typed.trim()); setPage(1); }, 400);
    return () => clearTimeout(timer);
  }, [typed]);

  const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
  if (status !== "all") params.set("status", status);
  if (formId !== "all") params.set("form_id", formId);
  if (search) params.set("search", search);

  const { data, isLoading, error } = useQuery({
    queryKey: ["form-recovery", params.toString()],
    queryFn: () => api<{ rows: RecoveryLead[]; total: number; totals: Partial<Record<RecoveryStatus, number>> }>(`/api/external-forms/recovery?${params}`),
    placeholderData: keepPreviousData,
    refetchInterval: 30000,
  });
  const rows = data?.rows || [];
  const total = data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: Action }) =>
      api(`/api/external-forms/recovery/${id}/${action}`, { method: "POST" }),
    onSuccess: (_result, { action }) => toast.success(DONE[action]),
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["form-recovery"] }),
  });

  const filterStatus = (value: RecoveryStatus | "all") => { setStatus(value); setPage(1); };
  const answers = (lead: RecoveryLead) => Object.values(lead.data || {}).filter((v) => String(v || "").trim()).length;

  return (
    <MainLayout>
      <div className="space-y-4 min-w-0">
        <div>
          <h1 className="text-2xl font-bold">Recuperação de Leads</h1>
          <p className="text-muted-foreground">
            Quem começou um formulário e não terminou. A mensagem automática fica em{" "}
            <Link to="/fluxos-externos" className="text-primary underline">Fluxos Externos</Link>, na aba Ações de cada formulário.
          </p>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {CARDS.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={status === key}
              onClick={() => filterStatus(status === key ? "all" : key)}
              className={`rounded-lg border bg-card p-3 text-left hover:border-primary ${status === key ? "border-primary ring-1 ring-primary" : ""}`}
            >
              <p className="text-xs text-muted-foreground">{STATUS[key].label}</p>
              <p className="text-2xl font-bold">{data?.totals?.[key] || 0}</p>
            </button>
          ))}
        </div>

        <div className="grid sm:grid-cols-3 gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input aria-label="Buscar" className="pl-9" placeholder="Nome, telefone ou e-mail" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
          <Select value={formId} onValueChange={(v) => { setFormId(v); setPage(1); }}>
            <SelectTrigger aria-label="Formulário"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os formulários</SelectItem>
              {forms.map((f) => <SelectItem key={f.id} value={f.id!}>{f.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={(v) => filterStatus(v as RecoveryStatus | "all")}>
            <SelectTrigger aria-label="Situação"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas as situações</SelectItem>
              {(Object.keys(STATUS) as RecoveryStatus[]).map((key) => <SelectItem key={key} value={key}>{STATUS[key].label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : error ? (
          <p className="py-12 text-center text-destructive">{(error as Error).message}</p>
        ) : rows.length === 0 ? (
          <p className="py-12 text-center text-muted-foreground">
            {status !== "all" || formId !== "all" || search
              ? "Ninguém com esse filtro."
              : "Ninguém parou no meio do cadastro. Confira se Salvar cadastro incompleto está ligado no formulário."}
          </p>
        ) : (
          <div className="space-y-2">
            {rows.map((lead) => {
              const open = !["recovered", "converted"].includes(lead.status);
              const sending = act.isPending && act.variables?.id === lead.id;
              return (
                <Card key={lead.id}>
                  <CardContent className="p-4 flex flex-col md:flex-row md:items-center gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium break-words">{lead.name}</span>
                        <Badge variant="outline" className={STATUS[lead.status].className}>{STATUS[lead.status].label}</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground break-words">{lead.phone} · {lead.form_name}</p>
                      <p className="text-xs text-muted-foreground">
                        Respondeu {answers(lead)} {answers(lead) === 1 ? "pergunta" : "perguntas"}. Última atividade em {when(lead.updated_at)}.
                        {lead.recovery_step > 0 && lead.recovery_at
                          && ` ${lead.recovery_step} ${lead.recovery_step === 1 ? "mensagem enviada" : "mensagens enviadas"}, a última em ${when(lead.recovery_at)}.`}
                        {lead.next_at && ` Próxima mensagem a partir de ${when(lead.next_at)}.`}
                      </p>
                      {lead.recovery_error && open && <p className="text-xs text-destructive break-words">{lead.recovery_error}</p>}
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <Button variant="outline" size="sm" onClick={() => navigate(`/chat?phone=${encodeURIComponent(lead.phone)}`)}>
                        <MessageSquare className="h-4 w-4 mr-1" />
                        Chat
                      </Button>
                      {open && (
                        <>
                          <Button size="sm" disabled={act.isPending} onClick={() => act.mutate({ id: lead.id, action: "send" })}>
                            {sending ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Send className="h-4 w-4 mr-1" />}
                            Enviar agora
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`Mais opções de ${lead.name}`}>
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => act.mutate({ id: lead.id, action: "convert" })}>
                                Virar lead mesmo incompleto
                              </DropdownMenuItem>
                              {lead.status === "discarded" ? (
                                <DropdownMenuItem onClick={() => act.mutate({ id: lead.id, action: "restore" })}>Voltar a tentar</DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem onClick={() => act.mutate({ id: lead.id, action: "discard" })}>Descartar e não chamar mais</DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
            <div className="flex items-center justify-between pt-2">
              <p className="text-sm text-muted-foreground">{total} {total === 1 ? "pessoa" : "pessoas"}</p>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="icon" aria-label="Página anterior" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="text-sm">Página {page} de {pages}</span>
                <Button variant="outline" size="icon" aria-label="Próxima página" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </MainLayout>
  );
}
