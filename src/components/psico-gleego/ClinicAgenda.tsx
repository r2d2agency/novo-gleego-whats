import { useState } from "react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Loader2, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePsicoAgenda, usePsicoConnection } from "@/hooks/use-psico-gleego";
import { cn } from "@/lib/utils";
import { PsicoConnectionForm } from "./PsicoConnectionForm";

const WORK_HOURS = Array.from({ length: 11 }, (_, i) => i + 8);
const hourOf = (time: string) => parseInt(time.split(":")[0], 10);

/** Dia da clínica (Psico Gleego), uma coluna por agenda liberada. Só leitura. */
export function ClinicAgenda({ date }: { date: Date }) {
  const { status } = usePsicoConnection();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const connected = !!status.data?.connected;
  const agenda = usePsicoAgenda(format(date, "yyyy-MM-dd"), connected);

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
  const appointments = agenda.data?.consultas || [];
  const hours = [...new Set([...WORK_HOURS, ...appointments.map((a) => hourOf(a.hora))])].sort((a, b) => a - b);
  const error = status.data?.error || (agenda.error as Error | null)?.message;

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate font-semibold">{status.data?.clinic_name}</h2>
          <p className="text-sm text-muted-foreground first-letter:uppercase">{format(date, "EEEE, dd 'de' MMMM", { locale: ptBR })}</p>
        </div>
        <Button variant="ghost" size="icon" aria-label="Conexão com a agenda" onClick={() => setSettingsOpen(true)}>
          <Settings className="h-4 w-4" />
        </Button>
      </div>

      {error ? (
        <p className="p-6 text-sm text-destructive">{error}</p>
      ) : agendas.length === 0 ? (
        <p className="p-6 text-sm text-muted-foreground">Nenhuma agenda liberada para este acesso.</p>
      ) : (
        <div className="max-h-[calc(100vh-260px)] overflow-auto">
          <div className="grid min-w-full" style={{ gridTemplateColumns: `3.5rem repeat(${agendas.length}, minmax(9rem, 1fr))` }}>
            <span className="sticky left-0 top-0 z-20 border-b bg-card" />
            {agendas.map((a) => (
              <span key={a.id} title={a.nome} className="sticky top-0 z-10 truncate border-b border-l bg-card px-3 py-2.5 text-sm font-semibold">{a.nome}</span>
            ))}
            {hours.map((hour) => (
              <div key={hour} className="contents">
                <span className="sticky left-0 z-10 border-b bg-card px-2 pt-2 text-right text-xs tabular-nums text-muted-foreground">
                  {String(hour).padStart(2, "0")}:00
                </span>
                {agendas.map((a) => (
                  <div key={a.id} className="min-h-[3.75rem] min-w-0 space-y-1 border-b border-l p-1">
                    {appointments.filter((c) => c.agenda_id === a.id && hourOf(c.hora) === hour).map((c) => (
                      <div key={c.id} className={cn("rounded-md px-2.5 py-1.5", c.status === "blocked" ? "bg-muted" : "bg-primary/10")}>
                        <p className="truncate text-sm font-medium">{c.titulo}</p>
                        <p className="text-xs text-muted-foreground">
                          {c.hora} · {c.duracao} min{c.modalidade === "video" && c.status !== "blocked" ? " · online" : ""}
                          {c.status === "pending_approval" ? " · aguarda aprovação" : ""}
                        </p>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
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
