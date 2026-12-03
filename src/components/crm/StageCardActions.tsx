import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CRMFunnel, useCRMFunnel } from "@/hooks/use-crm";
import { CardActionRule } from "@/hooks/use-crm-automation";
import { Copy, Plus, Trash2 } from "lucide-react";

interface RuleRowProps {
  stageId: string;
  rule: CardActionRule;
  funnels: CRMFunnel[];
  onChange: (patch: Partial<CardActionRule>) => void;
  onRemove: () => void;
}

function RuleRow({ stageId, rule, funnels, onChange, onRemove }: RuleRowProps) {
  const { data: funnel, isLoading } = useCRMFunnel(rule.funnel_id);
  const stages = (funnel?.stages || []).filter((s) => s.id && s.id !== stageId);

  return (
    <div className="space-y-1 p-2 bg-muted/50 rounded border">
      <div className="flex items-center justify-between">
        <Label className="text-[10px] text-muted-foreground">Quando</Label>
        <Button variant="ghost" size="icon" className="h-5 w-5" onClick={onRemove} aria-label="Remover ação">
          <Trash2 className="h-2.5 w-2.5" />
        </Button>
      </div>
      <Select value={rule.trigger} onValueChange={(v) => onChange({ trigger: v as CardActionRule["trigger"] })}>
        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="stage_enter">O card acabou de entrar nesta coluna</SelectItem>
          <SelectItem value="deal_won">O card desta coluna for marcado como Ganho</SelectItem>
        </SelectContent>
      </Select>

      <Label className="text-[10px] text-muted-foreground">Fazer</Label>
      <Select value={rule.action} onValueChange={(v) => onChange({ action: v as CardActionRule["action"] })}>
        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="copy">Criar uma cópia do card em</SelectItem>
          <SelectItem value="move">Mover o card para</SelectItem>
        </SelectContent>
      </Select>

      <div className="grid grid-cols-2 gap-1">
        <Select value={rule.funnel_id || ""} onValueChange={(v) => onChange({ funnel_id: v, stage_id: null })}>
          <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Funil" /></SelectTrigger>
          <SelectContent>
            {funnels.map((f) => (
              <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={rule.stage_id || ""}
          onValueChange={(v) => onChange({ stage_id: v })}
          disabled={!rule.funnel_id || isLoading}
        >
          <SelectTrigger className="h-8 text-xs">
            <SelectValue placeholder={rule.funnel_id && isLoading ? "Carregando..." : "Etapa"} />
          </SelectTrigger>
          <SelectContent>
            {stages.map((s) => (
              <SelectItem key={s.id} value={s.id!}>{s.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {(!rule.funnel_id || !rule.stage_id) && (
        <p className="text-[10px] text-destructive">Escolha o funil e a etapa de destino para salvar.</p>
      )}
    </div>
  );
}

interface StageCardActionsProps {
  stageId: string;
  rules: CardActionRule[];
  funnels: CRMFunnel[];
  onChange: (rules: CardActionRule[]) => void;
}

export function StageCardActions({ stageId, rules, funnels, onChange }: StageCardActionsProps) {
  const addRule = () =>
    onChange([
      ...rules,
      { id: `a_${Date.now()}`, trigger: "stage_enter", action: "copy", funnel_id: null, stage_id: null },
    ]);

  return (
    <div className="space-y-2 p-2 bg-background rounded border border-primary/30">
      <div className="flex items-center justify-between">
        <Label className="text-xs flex items-center gap-1 font-medium">
          <Copy className="h-3 w-3 text-primary" />
          Copiar ou mover card
        </Label>
        <Button variant="outline" size="sm" className="h-6 text-[10px] px-2" onClick={addRule}>
          <Plus className="h-2.5 w-2.5 mr-0.5" />
          Ação
        </Button>
      </div>

      {rules.map((rule) => (
        <RuleRow
          key={rule.id}
          stageId={stageId}
          rule={rule}
          funnels={funnels}
          onChange={(patch) => onChange(rules.map((r) => (r.id === rule.id ? { ...r, ...patch } : r)))}
          onRemove={() => onChange(rules.filter((r) => r.id !== rule.id))}
        />
      ))}

      <p className="text-[10px] text-muted-foreground">
        Executa na hora, em qualquer dia e horário. A cópia nasce aberta, com contatos, valor, campos e itens. Cada card é copiado uma única vez para o mesmo destino.
      </p>
    </div>
  );
}
