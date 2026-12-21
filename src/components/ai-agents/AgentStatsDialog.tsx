import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { BarChart3, Loader2 } from 'lucide-react';
import { useAIAgents, AIAgent, AgentReport } from '@/hooks/use-ai-agents';
import { XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar, Legend } from 'recharts';
import { format, parseISO, startOfMonth, subDays, subMonths, endOfMonth } from 'date-fns';
import { ptBR } from 'date-fns/locale';

interface AgentStatsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Agente já escolhido ao abrir; null = todos */
  agent: AIAgent | null;
  agents: AIAgent[];
}

type Preset = 'today' | 'last_7' | 'last_30' | 'this_month' | 'last_month' | 'custom';

const ymd = (d: Date) => format(d, 'yyyy-MM-dd');

function presetRange(preset: Exclude<Preset, 'custom'>) {
  const now = new Date();
  switch (preset) {
    case 'today': return { start: ymd(now), end: ymd(now) };
    case 'last_7': return { start: ymd(subDays(now, 6)), end: ymd(now) };
    case 'last_30': return { start: ymd(subDays(now, 29)), end: ymd(now) };
    case 'this_month': return { start: ymd(startOfMonth(now)), end: ymd(now) };
    case 'last_month': {
      const last = subMonths(now, 1);
      return { start: ymd(startOfMonth(last)), end: ymd(endOfMonth(last)) };
    }
  }
}

const num = (n: number) => n.toLocaleString('pt-BR');

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-2xl font-bold">{num(value)}</p>
        {hint && <p className="text-xs text-muted-foreground mt-1">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export function AgentStatsDialog({ open, onOpenChange, agent, agents }: AgentStatsDialogProps) {
  const { getAgentReport } = useAIAgents();
  const [agentId, setAgentId] = useState('all');
  const [preset, setPreset] = useState<Preset>('last_7');
  const [range, setRange] = useState(() => presetRange('last_7'));
  const [report, setReport] = useState<AgentReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (open) setAgentId(agent?.id || 'all');
  }, [open, agent]);

  const validRange = !!range.start && !!range.end && range.start <= range.end;

  useEffect(() => {
    if (!open || !validRange) return;
    let current = true; // ignora a resposta de um filtro que já mudou
    setLoading(true);
    setError(null);
    getAgentReport(range.start, range.end, agentId === 'all' ? undefined : agentId)
      .then((data) => { if (current) setReport(data); })
      .catch((err) => {
        if (!current) return;
        setReport(null);
        setError(err instanceof Error ? err.message : 'Erro ao carregar o relatório');
      })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [open, agentId, range.start, range.end, validRange, reloadKey, getAgentReport]);

  const changePreset = (value: Preset) => {
    setPreset(value);
    if (value !== 'custom') setRange(presetRange(value));
  };

  const pct = (n: number) =>
    report && report.attendances > 0 ? `${Math.round((n / report.attendances) * 100)}% dos atendimentos` : undefined;
  const dayLabel = (v: string) => format(parseISO(v), 'dd/MM', { locale: ptBR });
  const dayTitle = (v: string) => format(parseISO(v), "dd 'de' MMMM", { locale: ptBR });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-primary" />
            Relatório da IA
          </DialogTitle>
          <DialogDescription>
            Atendimentos automáticos e mensagens trocadas, no horário de Brasília
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="grid gap-1.5">
            <Label>Agente</Label>
            <Select value={agentId} onValueChange={setAgentId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os agentes</SelectItem>
                {agents.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label>Período</Label>
            <Select value={preset} onValueChange={(v) => changePreset(v as Preset)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="today">Hoje</SelectItem>
                <SelectItem value="last_7">Últimos 7 dias</SelectItem>
                <SelectItem value="last_30">Últimos 30 dias</SelectItem>
                <SelectItem value="this_month">Este mês</SelectItem>
                <SelectItem value="last_month">Mês passado</SelectItem>
                <SelectItem value="custom">Escolher datas</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {preset === 'custom' && (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="ia-report-start">De</Label>
                <Input id="ia-report-start" type="date" value={range.start}
                  onChange={(e) => setRange((r) => ({ ...r, start: e.target.value }))} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="ia-report-end">Até</Label>
                <Input id="ia-report-end" type="date" value={range.end}
                  onChange={(e) => setRange((r) => ({ ...r, end: e.target.value }))} />
              </div>
            </>
          )}
        </div>

        {!validRange ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            A data inicial precisa ser antes da data final.
          </p>
        ) : error ? (
          <div className="py-8 text-center space-y-3">
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={() => setReloadKey((k) => k + 1)}>Tentar de novo</Button>
          </div>
        ) : loading || !report ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Stat label="Atendimentos da IA" value={report.attendances} />
              <Stat label="Clientes diferentes" value={report.contacts} />
              <Stat label="Só com a IA" value={report.ai_only} hint={pct(report.ai_only)} />
              <Stat label="Foram para um humano" value={report.handoffs + report.takeovers}
                hint={pct(report.handoffs + report.takeovers)} />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Stat label="Mensagens trocadas" value={report.messages.total} />
              <Stat label="Dos clientes" value={report.messages.customer} />
              <Stat label="Da IA" value={report.messages.ai} />
            </div>

            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Atendimentos por dia</CardTitle></CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={report.daily}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-muted" vertical={false} />
                    <XAxis dataKey="day" tickFormatter={dayLabel} className="text-xs" />
                    <YAxis allowDecimals={false} width={36} className="text-xs" />
                    <Tooltip labelFormatter={(v) => dayTitle(String(v))} contentStyle={{ color: '#111' }} />
                    <Bar dataKey="attendances" name="Atendimentos" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Mensagens por dia</CardTitle></CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={report.daily}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-muted" vertical={false} />
                    <XAxis dataKey="day" tickFormatter={dayLabel} className="text-xs" />
                    <YAxis allowDecimals={false} width={36} className="text-xs" />
                    <Tooltip labelFormatter={(v) => dayTitle(String(v))} contentStyle={{ color: '#111' }} />
                    <Legend />
                    <Bar dataKey="customer" name="Clientes" stackId="m" fill="hsl(var(--muted-foreground))" />
                    <Bar dataKey="ai" name="IA" stackId="m" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Stat label="Reuniões agendadas" value={report.meetings_scheduled} />
              <Stat label="Negociações criadas" value={report.deals_created} />
              <Stat label="Leads qualificados" value={report.leads_qualified} />
              <Stat label="Tokens usados" value={report.tokens} />
            </div>

            <p className="text-xs text-muted-foreground">
              Um atendimento é uma conversa em que a IA respondeu ou transferiu no período. Se ela durar vários dias,
              conta uma vez no total e aparece em cada dia no gráfico. Mensagens seguidas do cliente, respondidas
              juntas pela IA, contam como uma.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
