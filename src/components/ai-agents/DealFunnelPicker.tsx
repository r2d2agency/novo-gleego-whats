import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCRMFunnel, useCRMFunnels } from '@/hooks/use-crm';

interface DealFunnelPickerProps {
  funnelId: string;
  stageId: string;
  onChange: (funnelId: string, stageId: string) => void;
}

const AI_CHOOSES = 'ai';
const FIRST_STAGE = 'first';

/** Em qual funil e etapa o agente cria a negociação */
export function DealFunnelPicker({ funnelId, stageId, onChange }: DealFunnelPickerProps) {
  const { data: funnels, isSuccess } = useCRMFunnels(true);
  const { data: funnel } = useCRMFunnel(funnelId || null);
  const stages = (funnelId && funnel?.id === funnelId && funnel.stages) || [];
  const funnelGone = !!funnelId && isSuccess && !funnels.some((f) => f.id === funnelId);
  const stageGone = !!stageId && stages.length > 0 && !stages.some((s) => s.id === stageId);

  return (
    <div className="rounded-lg border p-3 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5 min-w-0">
          <Label htmlFor="deal-funnel">Funil</Label>
          <Select
            value={funnelGone ? '' : funnelId || AI_CHOOSES}
            onValueChange={(v) => onChange(v === AI_CHOOSES ? '' : v, '')}
          >
            <SelectTrigger id="deal-funnel"><SelectValue placeholder="Escolha o funil" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={AI_CHOOSES}>A IA escolhe</SelectItem>
              {(funnels || []).map((f) => (
                <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {funnelId && !funnelGone && (
          <div className="space-y-1.5 min-w-0">
            <Label htmlFor="deal-stage">Etapa</Label>
            <Select
              value={stageGone ? FIRST_STAGE : stageId || FIRST_STAGE}
              onValueChange={(v) => onChange(funnelId, v === FIRST_STAGE ? '' : v)}
            >
              <SelectTrigger id="deal-stage"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={FIRST_STAGE}>Primeira etapa</SelectItem>
                {stages.map((s) => s.id && <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      <p className={funnelGone ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
        {funnelGone
          ? 'O funil escolhido foi excluído ou desativado. Escolha outro: até lá, a IA decide sozinha.'
          : funnelId
            ? 'Este agente só cria negociação neste funil.'
            : 'A IA decide o funil e a etapa pela conversa. Escolha um funil para fixar.'}
      </p>
    </div>
  );
}
