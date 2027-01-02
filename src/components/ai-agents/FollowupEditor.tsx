import { Plus, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import type { FollowupConfig, FollowupStep } from '@/hooks/use-ai-agents';

const MAX_STEPS = 5;
const UNIT_MINUTES = { minutes: 1, hours: 60, days: 1440 };

const SUGGESTED: FollowupStep[] = [
  { every: 30, unit: 'minutes', mode: 'ai', text: 'Pergunte de forma leve se ficou alguma dúvida e retome a última pergunta.' },
  { every: 4, unit: 'hours', mode: 'ai', text: 'Mostre um benefício ligado ao que a pessoa procura e ofereça ajuda para decidir.' },
  { every: 1, unit: 'days', mode: 'ai', text: 'Última tentativa: seja gentil, diga que fica à disposição e deixe a porta aberta.' },
];

export const defaultFollowup = (): FollowupConfig => ({ enabled: false, start: '08:00', end: '20:00', steps: [] });

export const parseFollowup = (value: unknown): FollowupConfig => {
  const config = (typeof value === 'string' ? JSON.parse(value || '{}') : value || {}) as Partial<FollowupConfig>;
  return { ...defaultFollowup(), ...config, steps: Array.isArray(config.steps) ? config.steps : [] };
};

/** Mensagem de erro, ou null se dá para salvar */
export const followupError = (config: FollowupConfig): string | null => {
  if (!config.enabled) return null;
  if (config.steps.length === 0) return 'Adicione pelo menos uma tentativa de retomar o contato';
  const empty = config.steps.findIndex((s) => s.mode === 'fixed' && !s.text.trim());
  return empty >= 0 ? `Escreva a mensagem da ${empty + 1}ª tentativa` : null;
};

interface Props {
  value: FollowupConfig;
  onChange: (value: FollowupConfig) => void;
}

export function FollowupEditor({ value, onChange }: Props) {
  const update = (index: number, patch: Partial<FollowupStep>) =>
    onChange({ ...value, steps: value.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  const total = value.steps.reduce((sum, s) => sum + (Number(s.every) || 0) * UNIT_MINUTES[s.unit], 0);

  return (
    <div className="border-t pt-4 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <RotateCcw className="h-4 w-4 text-primary shrink-0" />
            <Label htmlFor="followup-enabled" className="font-medium text-sm">Tentar de novo se o cliente não responder</Label>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            A IA volta a chamar o cliente. Se ele responder, as tentativas param e a conversa segue.
          </p>
        </div>
        <Switch
          id="followup-enabled"
          checked={value.enabled}
          onCheckedChange={(enabled) => onChange({
            ...value,
            enabled,
            steps: enabled && value.steps.length === 0 ? SUGGESTED.map((s) => ({ ...s })) : value.steps,
          })}
        />
      </div>

      {value.enabled && (
        <>
          {value.steps.map((step, index) => (
            <div key={index} className="p-3 rounded-lg border space-y-3">
              <div className="flex items-center justify-between">
                <p className="font-medium text-sm">{index + 1}ª tentativa</p>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  aria-label={`Remover ${index + 1}ª tentativa`}
                  onClick={() => onChange({ ...value, steps: value.steps.filter((_, i) => i !== index) })}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 min-w-0">
                  <Label htmlFor={`followup-every-${index}`}>
                    {index === 0 ? 'Sem resposta por' : 'Depois da anterior, esperar'}
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id={`followup-every-${index}`}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      className="w-20 shrink-0"
                      value={step.every || ''}
                      onChange={(e) => update(index, { every: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                      onBlur={() => !step.every && update(index, { every: 1 })}
                    />
                    <Select value={step.unit} onValueChange={(v) => update(index, { unit: v as FollowupStep['unit'] })}>
                      <SelectTrigger aria-label={`Unidade do prazo da ${index + 1}ª tentativa`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="minutes">minutos</SelectItem>
                        <SelectItem value="hours">horas</SelectItem>
                        <SelectItem value="days">dias</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-1.5 min-w-0">
                  <Label htmlFor={`followup-mode-${index}`}>Mensagem</Label>
                  <Select value={step.mode} onValueChange={(v) => update(index, { mode: v as FollowupStep['mode'] })}>
                    <SelectTrigger id={`followup-mode-${index}`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ai">A IA escreve</SelectItem>
                      <SelectItem value="fixed">Texto pronto</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`followup-text-${index}`}>
                  {step.mode === 'fixed' ? 'Texto que o cliente recebe' : 'Como abordar'}
                </Label>
                <Textarea
                  id={`followup-text-${index}`}
                  rows={2}
                  maxLength={1000}
                  value={step.text}
                  placeholder={step.mode === 'fixed' ? 'Ex: Oi! Conseguiu ver a proposta?' : 'Ex: Pergunte se ficou alguma dúvida sobre o preço'}
                  onChange={(e) => update(index, { text: e.target.value })}
                />
              </div>
            </div>
          ))}

          {value.steps.length < MAX_STEPS && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onChange({ ...value, steps: [...value.steps, { every: 1, unit: 'days', mode: 'ai', text: '' }] })}
            >
              <Plus className="h-4 w-4 mr-2" />
              Adicionar tentativa
            </Button>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="followup-start">Enviar só entre</Label>
            <div className="flex items-center gap-2">
              <Input id="followup-start" type="time" className="w-32" value={value.start} onChange={(e) => onChange({ ...value, start: e.target.value })} />
              <span className="text-sm text-muted-foreground">e</span>
              <Input aria-label="Até" type="time" className="w-32" value={value.end} onChange={(e) => onChange({ ...value, end: e.target.value })} />
            </div>
            <p className="text-xs text-muted-foreground">
              Fora desse horário, a tentativa espera. O prazo máximo de cada uma é de 7 dias.
            </p>
          </div>

          {total >= 1440 && (
            <p className="text-xs text-warning">
              No WhatsApp oficial (Meta), as tentativas só saem até 24 horas depois da última mensagem do cliente.
            </p>
          )}
        </>
      )}
    </div>
  );
}
