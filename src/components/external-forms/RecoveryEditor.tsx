import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { StageWelcomeTemplate, isWelcomeTemplateIncomplete } from "@/components/crm/StageWelcomeTemplate";
import type { FormRecovery, RecoveryStep } from "@/hooks/use-external-forms";

const MAX_STEPS = 3;
const SUGGESTED: RecoveryStep = {
  every: 15,
  unit: "minutes",
  text: "Oi, {primeiro_nome}! Vi que você começou o cadastro e não terminou. Ficou alguma dúvida? Para continuar de onde parou, é só tocar aqui: {link}",
};

type Connection = { id: string; name: string; provider?: string };

const isMeta = (connections: Connection[], id: string | null) => connections.find((c) => c.id === id)?.provider === "meta";

export const parseRecovery = (value?: Partial<FormRecovery> | null): FormRecovery => ({
  enabled: !!value?.enabled,
  connection_id: value?.connection_id || null,
  start: value?.start || "08:00",
  end: value?.end || "20:00",
  steps: value?.steps || [],
});

/** Mensagem de erro, ou null se dá para salvar */
export function recoveryError(value: FormRecovery, connections: Connection[]): string | null {
  if (!value.connection_id) return "Escolha a conexão da mensagem de recuperação";
  if (value.steps.length === 0) return "Adicione a mensagem de recuperação";
  const meta = isMeta(connections, value.connection_id);
  const bad = value.steps.findIndex((s) => (meta ? !s.template?.name || isWelcomeTemplateIncomplete(s.template) : !s.text.trim()));
  if (bad < 0) return null;
  return meta ? `Escolha e preencha o template da ${bad + 1}ª mensagem de recuperação` : `Escreva a ${bad + 1}ª mensagem de recuperação`;
}

interface Props {
  value: FormRecovery;
  onChange: (value: FormRecovery) => void;
  connections: Connection[];
}

export function RecoveryEditor({ value, onChange, connections }: Props) {
  const meta = isMeta(connections, value.connection_id);
  const update = (index: number, patch: Partial<RecoveryStep>) =>
    onChange({ ...value, steps: value.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)) });

  return (
    <div className="border-t pt-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Label htmlFor="recovery-enabled" className="text-sm font-medium">Mensagem de recuperação</Label>
          <p className="text-xs text-muted-foreground mt-1">
            Chama no WhatsApp quem parou no meio. Se a pessoa terminar ou responder, as mensagens param.
          </p>
        </div>
        <Switch
          id="recovery-enabled"
          checked={value.enabled}
          onCheckedChange={(enabled) =>
            onChange({ ...value, enabled, steps: enabled && value.steps.length === 0 ? [{ ...SUGGESTED }] : value.steps })
          }
        />
      </div>

      {value.enabled && (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor="recovery-connection">Enviar pela conexão</Label>
            <Select value={value.connection_id || ""} onValueChange={(connection_id) => onChange({ ...value, connection_id })}>
              <SelectTrigger id="recovery-connection"><SelectValue placeholder="Escolha a conexão" /></SelectTrigger>
              <SelectContent>
                {connections.filter((c) => c.id).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          {value.steps.map((step, index) => (
            <div key={index} className="rounded-lg border p-3 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium">{index + 1}ª mensagem</p>
                {value.steps.length > 1 && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    aria-label={`Remover ${index + 1}ª mensagem`}
                    onClick={() => onChange({ ...value, steps: value.steps.filter((_, i) => i !== index) })}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`recovery-every-${index}`}>{index === 0 ? "Depois de parar por" : "Depois da anterior, esperar"}</Label>
                <div className="flex gap-2">
                  <Input
                    id={`recovery-every-${index}`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    className="w-20 shrink-0"
                    value={step.every || ""}
                    onChange={(e) => update(index, { every: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                    onBlur={() => !step.every && update(index, { every: 1 })}
                  />
                  <Select value={step.unit} onValueChange={(unit) => update(index, { unit: unit as RecoveryStep["unit"] })}>
                    <SelectTrigger aria-label={`Unidade do prazo da ${index + 1}ª mensagem`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="minutes">minutos</SelectItem>
                      <SelectItem value="hours">horas</SelectItem>
                      <SelectItem value="days">dias</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {meta ? (
                <StageWelcomeTemplate
                  value={step.template}
                  onChange={(template) => update(index, { template })}
                  connectionId={value.connection_id || undefined}
                />
              ) : (
                <div className="grid gap-1.5">
                  <Label htmlFor={`recovery-text-${index}`}>Texto que a pessoa recebe</Label>
                  <Textarea
                    id={`recovery-text-${index}`}
                    rows={4}
                    maxLength={1000}
                    value={step.text}
                    onChange={(e) => update(index, { text: e.target.value })}
                  />
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                Use {"{primeiro_nome}"}, {"{nome}"}, {"{formulario}"} e {"{link}"}. O link abre o cadastro na pergunta em que a pessoa parou.
              </p>
            </div>
          ))}

          {value.steps.length < MAX_STEPS && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onChange({ ...value, steps: [...value.steps, { every: 1, unit: "days", text: "" }] })}
            >
              <Plus className="h-4 w-4 mr-2" />
              Adicionar mensagem
            </Button>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="recovery-start">Enviar só entre</Label>
            <div className="flex items-center gap-2">
              <Input id="recovery-start" type="time" className="w-28" value={value.start} onChange={(e) => onChange({ ...value, start: e.target.value })} />
              <span className="text-sm">e</span>
              <Input aria-label="Até" type="time" className="w-28" value={value.end} onChange={(e) => onChange({ ...value, end: e.target.value })} />
            </div>
            <p className="text-xs text-muted-foreground">Fora desse horário, a mensagem espera o próximo dia. Horário de Brasília.</p>
          </div>
        </>
      )}
    </div>
  );
}
