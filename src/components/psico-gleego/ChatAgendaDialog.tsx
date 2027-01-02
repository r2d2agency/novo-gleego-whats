import { useState } from "react";
import { format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  usePsicoAgenda, usePsicoConnection, usePsicoContact, usePsicoSlots, type PsicoAppointment, type PsicoBooking,
} from "@/hooks/use-psico-gleego";
import { cn } from "@/lib/utils";
import { PatientPicker, type PatientChoice } from "./PatientPicker";
import { PsicoConnectionForm } from "./PsicoConnectionForm";

interface Props {
  conversationId: string;
  contactName?: string | null;
  readOnly?: boolean;
  onClose: () => void;
}

const dayLabel = (day: string) => format(parseISO(day), "EEE, dd/MM", { locale: ptBR });

/** Agenda da clínica (Psico Gleego) para o contato da conversa. */
export function ChatAgendaDialog({ conversationId, contactName, readOnly = false, onClose }: Props) {
  const { status } = usePsicoConnection();
  const agendas = status.data?.agendas || [];
  const canBook = !readOnly && !!status.data?.can_book;
  const { contact, book, change } = usePsicoContact(conversationId, !!status.data?.can_book);

  const [chosenAgenda, setChosenAgenda] = useState("");
  const [day, setDay] = useState(format(new Date(), "yyyy-MM-dd"));
  const [time, setTime] = useState("");
  const [mode, setMode] = useState<PsicoBooking["modalidade"]>("presencial");
  const [patient, setPatient] = useState<PatientChoice | null>(null);
  const [moving, setMoving] = useState<PsicoAppointment | null>(null);
  const [cancelling, setCancelling] = useState("");

  const agendaId = moving?.agenda_id || chosenAgenda || agendas[0]?.id || "";
  const agenda = usePsicoAgenda(day, !!day && !!agendaId);
  const slots = usePsicoSlots(agendaId, day, true);
  const patients = contact.data?.pacientes || [];
  const appointments = contact.data?.consultas || [];
  const agendaName = (id: string) => agendas.find((a) => a.id === id)?.nome || "Profissional";

  const rows = [
    ...(slots.data?.dias[0]?.horarios || []).map((hora) => ({ hora, taken: null as PsicoAppointment | null })),
    ...(agenda.data?.consultas || []).filter((c) => c.agenda_id === agendaId).map((c) => ({ hora: c.hora, taken: c })),
  ].sort((a, b) => a.hora.localeCompare(b.hora));

  const pending = book.isPending || change.isPending;
  const loadError = status.data?.error || ((contact.error || agenda.error || slots.error) as Error | null)?.message;

  const feedback = (message: string) => ({
    onSuccess: () => { setTime(""); setMoving(null); setCancelling(""); toast.success(message); },
    onError: (error: Error) => { setTime(""); toast.error(error.message); },
  });
  const submit = () => (moving
    ? change.mutate({ id: moving.id, action: "remarcar", data: day, hora: time }, feedback("Sessão remarcada"))
    : book.mutate({ agenda_id: agendaId, data: day, hora: time, modalidade: mode, ...patient }, feedback("Sessão agendada")));

  if (!status.data?.connected) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Conectar a agenda da clínica</DialogTitle>
            <DialogDescription>Cada pessoa usa o próprio acesso. A conexão do agente de IA não vale aqui.</DialogDescription>
          </DialogHeader>
          <PsicoConnectionForm />
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Agenda da clínica</DialogTitle>
          <DialogDescription>
            {canBook ? "Agende para o contato desta conversa." : "Seu acesso só permite ver. O dono da clínica libera o agendamento no Psico Gleego."}
          </DialogDescription>
        </DialogHeader>
        {loadError && <p className="text-sm text-destructive">{loadError}</p>}

        {appointments.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Próximas sessões</h3>
            <ul className="divide-y rounded-md border">
              {appointments.map((c) => (
                <li key={c.id} className="space-y-2 p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{dayLabel(c.data)}, {c.hora}</span>
                    {c.status === "confirmed" && <Badge variant="secondary">Confirmada</Badge>}
                    {c.status === "pending_approval" && <Badge variant="outline">Aguarda aprovação</Badge>}
                  </div>
                  <p className="text-muted-foreground">{c.titulo} com {agendaName(c.agenda_id)}</p>
                  {canBook && (cancelling === c.id ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span>Cancelar esta sessão?</span>
                      <Button size="sm" variant="destructive" disabled={pending} onClick={() => change.mutate({ id: c.id, action: "cancelar" }, feedback("Sessão cancelada"))}>Sim, cancelar</Button>
                      <Button size="sm" variant="ghost" onClick={() => setCancelling("")}>Não</Button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {!["confirmed", "pending_approval"].includes(c.status) && (
                        <Button size="sm" variant="outline" disabled={pending} onClick={() => change.mutate({ id: c.id, action: "confirmar" }, feedback("Presença confirmada"))}>
                          <Check className="mr-1.5 h-3.5 w-3.5" />Confirmar
                        </Button>
                      )}
                      <Button size="sm" variant="outline" disabled={pending} onClick={() => { setMoving(c); setDay(c.data); setTime(""); }}>Remarcar</Button>
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => setCancelling(c.id)}>Cancelar sessão</Button>
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {moving ? `Remarcar sessão de ${dayLabel(moving.data)}, ${moving.hora}` : canBook ? "Nova sessão" : "Horários"}
            </h3>
            {moving && <Button size="sm" variant="ghost" onClick={() => { setMoving(null); setTime(""); }}>Desistir</Button>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="chat-agenda">Profissional</Label>
              <Select value={agendaId} disabled={!!moving} onValueChange={(v) => { setChosenAgenda(v); setTime(""); }}>
                <SelectTrigger id="chat-agenda"><SelectValue placeholder="Escolha" /></SelectTrigger>
                <SelectContent>{agendas.map((a) => <SelectItem key={a.id} value={a.id}>{a.nome}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="chat-day">Dia</Label>
              <Input id="chat-day" type="date" value={day} onChange={(e) => { setDay(e.target.value); setTime(""); }} />
            </div>
          </div>

          {slots.isLoading || agenda.isLoading ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando" /> : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sem horários neste dia.</p>
          ) : (
            <ul className="max-h-56 space-y-1 overflow-y-auto pr-1">
              {rows.map(({ hora, taken }) => (taken ? (
                <li key={taken.id} className="flex gap-3 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                  <span className="tabular-nums">{hora}</span><span className="truncate">{taken.titulo}</span>
                </li>
              ) : (
                <li key={hora}>
                  <button
                    type="button" disabled={!canBook} aria-pressed={time === hora} onClick={() => setTime(hora)}
                    className={cn("flex w-full gap-3 rounded-md border px-3 py-2 text-left text-sm", canBook && "hover:border-primary", time === hora && "border-primary bg-primary/10 font-medium")}
                  >
                    <span className="tabular-nums">{hora}</span>Livre
                  </button>
                </li>
              )))}
            </ul>
          )}

          {canBook && !moving && contact.data && (
            <div className="space-y-4">
              <PatientPicker
                patients={patients}
                contactName={contactName && /\p{L}/u.test(contactName) ? contactName : ""}
                canRegister={!!status.data?.can_register}
                onChange={setPatient}
              />
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="chat-mode">Modalidade</Label>
                <Select value={mode} onValueChange={(v) => setMode(v as PsicoBooking["modalidade"])}>
                  <SelectTrigger id="chat-mode"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="presencial">Presencial</SelectItem>
                    <SelectItem value="online">Online</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          {canBook && (
            <Button className="w-full" onClick={submit} disabled={pending || !time || (!moving && (!contact.data || !patient))}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {moving ? "Remarcar" : "Agendar"}{time && ` ${dayLabel(day)}, ${time}`}
            </Button>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
