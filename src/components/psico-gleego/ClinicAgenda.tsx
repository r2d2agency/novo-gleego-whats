import { useState } from "react";
import { eachDayOfInterval, endOfMonth, endOfWeek, format, isSameMonth, isToday, startOfMonth, startOfWeek } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Loader2, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { usePsicoAgenda, usePsicoConnection, type PsicoAppointment } from "@/hooks/use-psico-gleego";
import { cn } from "@/lib/utils";
import { PsicoConnectionForm } from "./PsicoConnectionForm";

export type ClinicPeriod = "day" | "week" | "month";

interface Props {
  date: Date;
  period: ClinicPeriod;
  onOpenDay: (day: Date) => void;
}

interface Column {
  key: string;
  title: string;
  day?: Date;
  items: PsicoAppointment[];
}

const ALL = "todos";
const MONTH_LIMIT = 3;
const WORK_HOURS = Array.from({ length: 11 }, (_, i) => i + 8);
const COLORS = [
  "border-l-emerald-500 bg-emerald-500/10", "border-l-sky-500 bg-sky-500/10", "border-l-violet-500 bg-violet-500/10",
  "border-l-amber-500 bg-amber-500/10", "border-l-rose-500 bg-rose-500/10", "border-l-teal-500 bg-teal-500/10",
];
const hourOf = (time: string) => parseInt(time.split(":")[0], 10);
const dayKey = (day: Date) => format(day, "yyyy-MM-dd");

function daysOf(date: Date, period: ClinicPeriod) {
  if (period === "day") return [date];
  const [first, last] = period === "month" ? [startOfMonth(date), endOfMonth(date)] : [date, date];
  return eachDayOfInterval({ start: startOfWeek(first, { weekStartsOn: 0 }), end: endOfWeek(last, { weekStartsOn: 0 }) });
}

/** Agenda da clínica (Psico Gleego) por dia, semana ou mês, com filtro por profissional. Só leitura. */
export function ClinicAgenda({ date, period, onOpenDay }: Props) {
  const { status } = usePsicoConnection();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chosen, setChosen] = useState(ALL);
  const connected = !!status.data?.connected;
  const days = daysOf(date, period);
  const agenda = usePsicoAgenda(dayKey(days[0]), connected, dayKey(days[days.length - 1]));

  if (status.isLoading) return <Loader2 className="mx-auto mt-12 h-6 w-6 animate-spin text-muted-foreground" />;
  if (!connected) {
    return (
      <Card className="mx-auto mt-6 max-w-lg space-y-4 p-6">
        <h2 className="text-lg font-semibold">Conectar a agenda da clínica</h2>
        <PsicoConnectionForm />
      </Card>
    );
  }

  const agendas = status.data?.agendas || [];
  // A agenda escolhida pode ter sido retirada do acesso.
  const selected = agendas.some((a) => a.id === chosen) ? chosen : ALL;
  const shown = selected === ALL ? agendas : agendas.filter((a) => a.id === selected);
  const appointments = (agenda.data?.consultas || []).filter((c) => selected === ALL || c.agenda_id === selected);
  const nameOf = (id: string) => agendas.find((a) => a.id === id)?.nome || "Profissional";
  const colorOf = (c: PsicoAppointment) => (c.status === "blocked"
    ? "border-l-muted-foreground bg-muted"
    : COLORS[Math.max(agendas.findIndex((a) => a.id === c.agenda_id), 0) % COLORS.length]);
  const itemsOf = (day: Date) => appointments.filter((c) => c.data === dayKey(day));
  const sessions = appointments.filter((c) => c.status !== "blocked" && (period !== "month" || c.data.startsWith(format(date, "yyyy-MM")))).length;
  const error = status.data?.error || (agenda.error as Error | null)?.message;

  const columns: Column[] = period === "day"
    ? shown.map((a) => ({ key: a.id, title: a.nome, items: appointments.filter((c) => c.agenda_id === a.id) }))
    : days.map((day) => ({ key: dayKey(day), title: format(day, "EEE dd", { locale: ptBR }), day, items: itemsOf(day) }));
  // Na semana com todos os profissionais, cada sessão mostra de quem é.
  const showName = period !== "day" && selected === ALL && agendas.length > 1;

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate font-semibold">{status.data?.clinic_name}</h2>
          <p className="text-sm text-muted-foreground">
            {agenda.isLoading ? "Carregando..." : `${sessions} ${sessions === 1 ? "sessão" : "sessões"} ${{ day: "no dia", week: "na semana", month: "no mês" }[period]}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {agendas.length > 1 && (
            <Select value={selected} onValueChange={setChosen}>
              <SelectTrigger className="w-[230px]" aria-label="Filtrar por profissional"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Todos os profissionais</SelectItem>
                {agendas.map((a) => <SelectItem key={a.id} value={a.id}>{a.nome}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Button variant="ghost" size="icon" aria-label="Conexão com a agenda" onClick={() => setSettingsOpen(true)}>
            <Settings className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {error ? (
        <p className="p-6 text-sm text-destructive">{error}</p>
      ) : agendas.length === 0 ? (
        <p className="p-6 text-sm text-muted-foreground">Nenhuma agenda liberada para este acesso.</p>
      ) : period === "month" ? (
        <div className="grid grid-cols-7">
          {days.slice(0, 7).map((day) => (
            <span key={dayKey(day)} className="border-b py-2 text-center text-xs font-semibold capitalize text-muted-foreground">{format(day, "EEEEEE", { locale: ptBR })}</span>
          ))}
          {days.map((day) => {
            const items = itemsOf(day);
            return (
              <button
                key={dayKey(day)} type="button" onClick={() => onOpenDay(day)}
                aria-label={`${format(day, "dd 'de' MMMM", { locale: ptBR })}, ${items.length} na agenda`}
                className={cn("flex min-h-[4.5rem] min-w-0 flex-col items-stretch gap-1 border-b border-r p-1.5 text-left align-top hover:bg-muted/50 sm:min-h-[7rem]", !isSameMonth(day, date) && "bg-muted/40 text-muted-foreground")}
              >
                <span className={cn("flex h-6 w-6 items-center justify-center rounded-full text-xs tabular-nums", isToday(day) && "bg-primary font-semibold text-primary-foreground")}>{format(day, "d")}</span>
                {items.length > 0 && <span className="text-center text-sm font-semibold text-primary sm:hidden">{items.length}</span>}
                {items.slice(0, items.length > MONTH_LIMIT ? MONTH_LIMIT - 1 : MONTH_LIMIT).map((c) => (
                  <span key={c.id} title={`${c.hora} ${c.titulo}, ${nameOf(c.agenda_id)}`} className={cn("hidden truncate rounded border-l-2 px-1.5 py-0.5 text-xs text-foreground sm:block", colorOf(c))}>
                    {c.hora} {c.titulo}
                  </span>
                ))}
                {items.length > MONTH_LIMIT && <span className="hidden text-xs text-muted-foreground sm:block">mais {items.length - MONTH_LIMIT + 1}</span>}
              </button>
            );
          })}
        </div>
      ) : (
        <TimeGrid columns={columns} minWidth={period === "week" ? "7.5rem" : "9rem"} colorOf={colorOf} nameOf={showName ? nameOf : undefined} onOpenDay={onOpenDay} />
      )}

      {period === "month" && showName && !error && (
        <ul className="hidden flex-wrap gap-x-4 gap-y-1 px-4 py-3 text-xs text-muted-foreground sm:flex">
          {agendas.map((a, i) => <li key={a.id} className={cn("border-l-4 bg-transparent pl-1.5", COLORS[i % COLORS.length].split(" ")[0])}>{a.nome}</li>)}
        </ul>
      )}

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Agenda da clínica</DialogTitle>
            <DialogDescription>Conexão com o Psico Gleego. Só você vê esta agenda com este acesso.</DialogDescription>
          </DialogHeader>
          <PsicoConnectionForm />
        </DialogContent>
      </Dialog>
    </Card>
  );
}

interface TimeGridProps {
  columns: Column[];
  minWidth: string;
  colorOf: (c: PsicoAppointment) => string;
  nameOf?: (agendaId: string) => string;
  onOpenDay: (day: Date) => void;
}

/** Horas nas linhas; nas colunas, os profissionais do dia ou os dias da semana. */
function TimeGrid({ columns, minWidth, colorOf, nameOf, onOpenDay }: TimeGridProps) {
  const hours = [...new Set([...WORK_HOURS, ...columns.flatMap((c) => c.items.map((a) => hourOf(a.hora)))])].sort((a, b) => a - b);
  return (
    <div className="max-h-[calc(100vh-260px)] overflow-auto">
      <div className="grid min-w-full" style={{ gridTemplateColumns: `3.5rem repeat(${columns.length}, minmax(${minWidth}, 1fr))` }}>
        <span className="sticky left-0 top-0 z-20 border-b bg-card" />
        {columns.map(({ key, title, day }) => (
          <div key={key} className="sticky top-0 z-10 min-w-0 border-b border-l bg-card">
            {day ? (
              <button type="button" title="Abrir o dia" onClick={() => onOpenDay(day)} className={cn("w-full px-3 py-2.5 text-left text-sm font-semibold first-letter:uppercase hover:bg-muted", isToday(day) && "text-primary")}>{title}</button>
            ) : (
              <span title={title} className="block truncate px-3 py-2.5 text-sm font-semibold">{title}</span>
            )}
          </div>
        ))}
        {hours.map((hour) => (
          <div key={hour} className="contents">
            <span className="sticky left-0 z-10 border-b bg-card px-2 pt-2 text-right text-xs tabular-nums text-muted-foreground">
              {String(hour).padStart(2, "0")}:00
            </span>
            {columns.map((column) => (
              <div key={column.key} className="min-h-[3.75rem] min-w-0 space-y-1 border-b border-l p-1">
                {column.items.filter((c) => hourOf(c.hora) === hour).map((c) => (
                  <div key={c.id} className={cn("rounded-md border-l-4 px-2 py-1.5", colorOf(c))}>
                    <p className="truncate text-sm font-medium" title={c.titulo}>{c.titulo}</p>
                    <p className="text-xs text-muted-foreground">
                      {c.hora} · {c.duracao} min{c.modalidade === "video" && c.status !== "blocked" ? " · online" : ""}
                      {c.status === "pending_approval" ? " · aguarda aprovação" : ""}
                    </p>
                    {nameOf && <p className="truncate text-xs text-muted-foreground">{nameOf(c.agenda_id)}</p>}
                  </div>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
