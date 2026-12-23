import { useEffect, useState } from 'react';
import { ArrowRight, Loader2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { AIAgent, useAIAgents } from '@/hooks/use-ai-agents';
import { AGENT_TEMPLATES, buildTemplateAgent, buildTemplateLinks } from '@/lib/agent-templates';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agents: AIAgent[];
  onCreated: () => void;
}

const EMPTY = { company: '', offer: '', differentials: '' };

export function AgentTemplatesDialog({ open, onOpenChange, agents, onCreated }: Props) {
  const { createAgent, updateAgent } = useAIAgents();
  const [selected, setSelected] = useState<string[]>([]);
  const [answers, setAnswers] = useState(EMPTY);
  const [active, setActive] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelected(AGENT_TEMPLATES.map((t) => t.key));
    setActive(false);
  }, [open]);

  const chosen = AGENT_TEMPLATES.filter((t) => selected.includes(t.key));
  const repeated = chosen.filter((t) => agents.some((a) => a.name.trim().toLowerCase() === t.name.toLowerCase()));
  const ready = chosen.length > 0 && answers.company.trim() && answers.offer.trim();

  const handleCreate = async () => {
    setSaving(true);
    const created: Record<string, AIAgent> = {};
    // Mesma IA dos agentes que a empresa já usa
    const model = agents[0] ? { ai_provider: agents[0].ai_provider, ai_model: agents[0].ai_model } : {};
    try {
      for (const template of chosen) {
        const agent = await createAgent({ ...buildTemplateAgent(template, answers), ...model }, { throwOnError: true });
        if (!agent) throw new Error(`Não foi possível criar ${template.name}`);
        created[template.key] = agent;
      }
      // As ligações só podem ser gravadas depois que todos existem
      for (const template of chosen) {
        await updateAgent(created[template.key].id, {
          is_active: active,
          call_agent_config: buildTemplateLinks(template, created),
        }, { throwOnError: true });
      }
      toast.success(chosen.length === 1 ? 'Agente criado' : `${chosen.length} agentes criados e ligados entre si`);
      setAnswers(EMPTY);
      onOpenChange(false);
    } catch (err) {
      const done = Object.keys(created).length;
      const reason = err instanceof Error ? err.message : 'Erro ao criar os agentes';
      toast.error(done > 0 ? `${reason}. ${done} de ${chosen.length} foram criados: confira na lista antes de tentar de novo.` : reason);
    } finally {
      setSaving(false);
      if (Object.keys(created).length > 0) onCreated();
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !saving && onOpenChange(v)}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col p-0 gap-0">
        <DialogHeader className="p-6 pb-3">
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" />
            Modelos de agentes
          </DialogTitle>
          <DialogDescription>
            Escolha a equipe toda ou só alguns. Os escolhidos já nascem ligados: um passa o cliente para o outro.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 pb-4 space-y-5">
          <div className="grid gap-2 sm:grid-cols-2">
            {AGENT_TEMPLATES.map((template) => {
              const next = template.links
                .filter((l) => l.mode !== 'consult' && selected.includes(l.to))
                .map((l) => AGENT_TEMPLATES.find((t) => t.key === l.to)?.name);
              const checked = selected.includes(template.key);
              return (
                <label
                  key={template.key}
                  className={`flex gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${checked ? 'border-primary bg-primary/5' : ''}`}
                >
                  <Checkbox
                    className="mt-0.5"
                    checked={checked}
                    onCheckedChange={(v) => setSelected((prev) => (v ? [...prev, template.key] : prev.filter((k) => k !== template.key)))}
                  />
                  <span className="min-w-0 space-y-1">
                    <span className="block text-sm font-medium">{template.name}</span>
                    <span className="block text-xs text-muted-foreground">{template.description}</span>
                    {checked && next.length > 0 && (
                      <span className="flex items-start gap-1 text-xs text-primary">
                        <ArrowRight className="h-3 w-3 mt-0.5 shrink-0" />
                        {next.join(', ')}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="tpl-company">Nome da empresa *</Label>
            <Input id="tpl-company" value={answers.company} onChange={(e) => setAnswers((p) => ({ ...p, company: e.target.value }))} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="tpl-offer">O que a empresa vende? *</Label>
            <Textarea
              id="tpl-offer"
              rows={3}
              placeholder="Produtos ou serviços, para quem são e a faixa de preço, se puder informar"
              value={answers.offer}
              onChange={(e) => setAnswers((p) => ({ ...p, offer: e.target.value }))}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="tpl-diff">Por que o cliente escolhe vocês?</Label>
            <Textarea id="tpl-diff" rows={2} value={answers.differentials} onChange={(e) => setAnswers((p) => ({ ...p, differentials: e.target.value }))} />
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <div>
              <Label htmlFor="tpl-active">Já criar ativados</Label>
              <p className="text-xs text-muted-foreground">
                Mesmo ativados, só respondem clientes depois que você ligar o primeiro deles em uma conexão.
              </p>
            </div>
            <Switch id="tpl-active" checked={active} onCheckedChange={setActive} />
          </div>

          {repeated.length > 0 && (
            <p className="text-xs text-destructive">
              Você já tem agente com este nome: {repeated.map((t) => t.name).join(', ')}. Será criado outro igual; o atual não muda.
            </p>
          )}
        </div>

        <DialogFooter className="p-4 border-t gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancelar</Button>
          <Button onClick={handleCreate} disabled={!ready || saving}>
            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {chosen.length === 1 ? 'Criar agente' : `Criar ${chosen.length} agentes`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
