import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { toast } from 'sonner';

export interface ScheduleWindow {
  days: number[];
  start: string;
  end: string;
}

export interface ScheduledAgentLink {
  link_id: string;
  kind: 'regular' | 'global';
  mode: string;
  schedule_windows?: ScheduleWindow[] | string | null;
  business_hours_start?: string | null;
  business_hours_end?: string | null;
  business_days?: number[] | null;
}

const DAYS = [
  { value: 0, short: 'D', label: 'Domingo' },
  { value: 1, short: 'S', label: 'Segunda' },
  { value: 2, short: 'T', label: 'Terça' },
  { value: 3, short: 'Q', label: 'Quarta' },
  { value: 4, short: 'Q', label: 'Quinta' },
  { value: 5, short: 'S', label: 'Sexta' },
  { value: 6, short: 'S', label: 'Sábado' },
];
const DAY_ABBR = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function parseWindows(value: ScheduledAgentLink['schedule_windows']): ScheduleWindow[] {
  let list: unknown = value;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter((w: any) => w && Array.isArray(w.days))
    .map((w: any) => ({ days: w.days.map(Number), start: String(w.start || '08:00').slice(0, 5), end: String(w.end || '18:00').slice(0, 5) }));
}

/** Situação atual do agente na conexão: sempre ativo ou com janelas de horário. */
export function readSchedule(link: ScheduledAgentLink): { schedule: 'always' | 'scheduled'; windows: ScheduleWindow[] } {
  if (link.mode === 'scheduled') return { schedule: 'scheduled', windows: parseWindows(link.schedule_windows) };
  if (link.mode === 'business_hours') {
    return {
      schedule: 'scheduled',
      windows: [{
        days: Array.isArray(link.business_days) ? link.business_days.map(Number) : [1, 2, 3, 4, 5],
        start: String(link.business_hours_start || '08:00').slice(0, 5),
        end: String(link.business_hours_end || '18:00').slice(0, 5),
      }],
    };
  }
  return { schedule: 'always', windows: [] };
}

function describeDays(days: number[]): string {
  const sorted = [...days].sort();
  if (sorted.length === 7) return 'Todos os dias';
  if (sorted.join() === '1,2,3,4,5') return 'Seg a Sex';
  if (sorted.join() === '1,2,3,4,5,6') return 'Seg a Sáb';
  return sorted.map((d) => DAY_ABBR[d]).join(', ');
}

export function describeSchedule(link: ScheduledAgentLink): string {
  const { schedule, windows } = readSchedule(link);
  if (schedule === 'always' || windows.length === 0) return '24 horas';
  return windows.map((w) => `${describeDays(w.days)} ${w.start}–${w.end}`).join(' · ');
}

export const DEFAULT_WINDOWS: ScheduleWindow[] = [{ days: [1, 2, 3, 4, 5], start: '08:00', end: '18:00' }];

/** Confere as faixas; devolve a mensagem de erro ou null. */
export function validateSchedule(schedule: 'always' | 'scheduled', windows: ScheduleWindow[]): string | null {
  if (schedule === 'always') return null;
  if (windows.length === 0) return 'Adicione pelo menos um horário';
  const invalid = windows.find((w) => w.days.length === 0 || !w.start || !w.end || w.start === w.end);
  return invalid ? 'Em cada horário, escolha pelo menos um dia e um início diferente do fim' : null;
}

interface FieldsProps {
  schedule: 'always' | 'scheduled';
  windows: ScheduleWindow[];
  onChange: (schedule: 'always' | 'scheduled', windows: ScheduleWindow[]) => void;
}

/** Campos de dias e horários (sem salvar): usados ao ativar e ao editar. */
export function ScheduleFields({ schedule, windows, onChange }: FieldsProps) {
  const setWindows = (next: ScheduleWindow[]) => onChange(schedule, next);
  const updateWindow = (index: number, patch: Partial<ScheduleWindow>) =>
    setWindows(windows.map((w, i) => (i === index ? { ...w, ...patch } : w)));
  const toggleDay = (index: number, day: number) => {
    const w = windows[index];
    updateWindow(index, { days: w.days.includes(day) ? w.days.filter((d) => d !== day) : [...w.days, day].sort() });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant={schedule === 'scheduled' ? 'default' : 'outline'} onClick={() => onChange('scheduled', windows.length > 0 ? windows : DEFAULT_WINDOWS)}>
          Só em dias e horários
        </Button>
        <Button type="button" size="sm" variant={schedule === 'always' ? 'default' : 'outline'} onClick={() => onChange('always', windows)}>
          24 horas, todos os dias
        </Button>
      </div>

      {schedule === 'scheduled' && (
        <div className="space-y-3">
          {windows.map((w, i) => (
            <div key={i} className="space-y-2 rounded-md border bg-background p-2">
              <div className="flex flex-wrap gap-1">
                {DAYS.map((d) => (
                  <Button
                    key={d.value}
                    type="button"
                    size="sm"
                    title={d.label}
                    variant={w.days.includes(d.value) ? 'default' : 'outline'}
                    className="h-8 w-8 p-0"
                    onClick={() => toggleDay(i, d.value)}
                  >
                    {d.short}
                  </Button>
                ))}
              </div>
              <div className="flex items-end gap-2">
                <div className="grid gap-1">
                  <Label className="text-xs">Das</Label>
                  <Input type="time" className="h-8 w-28" value={w.start} onChange={(e) => updateWindow(i, { start: e.target.value })} />
                </div>
                <div className="grid gap-1">
                  <Label className="text-xs">Até</Label>
                  <Input type="time" className="h-8 w-28" value={w.end} onChange={(e) => updateWindow(i, { end: e.target.value })} />
                </div>
                {windows.length > 1 && (
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-destructive" onClick={() => setWindows(windows.filter((_, idx) => idx !== i))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" onClick={() => setWindows([...windows, { days: [6], start: '08:00', end: '12:00' }])}>
            <Plus className="mr-1 h-3.5 w-3.5" />Outro horário
          </Button>
          <p className="text-xs text-muted-foreground">
            Horário de Brasília. Para passar da meia-noite, use por exemplo das 22:00 até 07:00. Fora desses horários a IA não responde nesta conexão.
          </p>
        </div>
      )}
    </div>
  );
}

interface Props {
  connectionId: string;
  link: ScheduledAgentLink;
  onSaved: () => void;
}

export function AgentScheduleEditor({ connectionId, link, onSaved }: Props) {
  const initial = readSchedule(link);
  const [schedule, setSchedule] = useState<'always' | 'scheduled'>(initial.schedule);
  const [windows, setWindows] = useState<ScheduleWindow[]>(initial.windows.length > 0 ? initial.windows : DEFAULT_WINDOWS);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const error = validateSchedule(schedule, windows);
    if (error) { toast.error(error); return; }
    setSaving(true);
    try {
      await api(`/api/connections/${connectionId}/ai-agents/${link.link_id}`, {
        method: 'PATCH',
        body: { kind: link.kind, schedule, windows: schedule === 'scheduled' ? windows : [] },
      });
      toast.success(schedule === 'always' ? 'Agente 24 horas nesta conexão' : 'Horários salvos');
      onSaved();
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao salvar horários');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 rounded-md border bg-muted/20 p-3">
      <ScheduleFields schedule={schedule} windows={windows} onChange={(s, w) => { setSchedule(s); setWindows(w); }} />
      <div className="flex justify-end">
        <Button type="button" size="sm" onClick={save} disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Salvar horários'}
        </Button>
      </div>
    </div>
  );
}
