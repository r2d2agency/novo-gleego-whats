import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MonthlyConfig, MonthlyReportData, useSaveMonthlySettings } from "@/hooks/use-crm-reports";

type Funnel = MonthlyReportData["options"]["funnels"][number];

function StagePicker({ funnels, value, onChange, showFunnel = true }: {
  funnels: Funnel[]; value: string[]; onChange: (ids: string[]) => void; showFunnel?: boolean;
}) {
  return (
    <div className="space-y-3">
      {funnels.map((f) => (
        <div key={f.id}>
          {showFunnel && <p className="mb-1 text-xs font-medium text-muted-foreground">{f.name}</p>}
          <div className="grid gap-x-4 sm:grid-cols-2">
            {f.stages.map((s) => (
              <label key={s.id} className="flex cursor-pointer items-center gap-2 py-1.5 text-sm">
                <Checkbox checked={value.includes(s.id)}
                  onCheckedChange={(on) => onChange(on ? [...value, s.id] : value.filter((id) => id !== s.id))} />
                {s.name}
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Section({ title, help, children }: { title: string; help: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-t pt-4 first:border-t-0 first:pt-0">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-xs text-muted-foreground">{help}</p>
      {children}
    </section>
  );
}

export function MonthlyReportSettings({ data, onClose }: { data: MonthlyReportData; onClose: () => void }) {
  const [config, setConfig] = useState<MonthlyConfig>(data.config);
  const save = useSaveMonthlySettings();
  const { funnels, sources } = data.options;
  const selling = funnels.filter((f) => f.id !== config.post.funnel_id && f.id !== config.update.funnel_id);

  const submit = async () => {
    try {
      // Etapa de funil que virou pós-venda ou atualização não conta como venda nem proposta
      const allowed = new Set(selling.flatMap((f) => f.stages.map((s) => s.id)));
      await save.mutateAsync({
        ...config,
        proposal: { ...config.proposal, stage_ids: config.proposal.stage_ids.filter((id) => allowed.has(id)) },
        sales: { stage_ids: config.sales.stage_ids.filter((id) => allowed.has(id)) },
      });
      toast.success("Configuração salva");
      onClose();
    } catch (e) {
      toast.error((e as Error).message || "Não foi possível salvar");
    }
  };

  const finishing = (key: "post" | "update", title: string) => {
    const other = key === "post" ? config.update.funnel_id : config.post.funnel_id;
    const funnel = funnels.find((f) => f.id === config[key].funnel_id);
    return (
      <Section title={title} help="Conta o card marcado como Ganho ou que chegou na etapa de finalizado.">
        <Select value={config[key].funnel_id || "none"}
          onValueChange={(v) => setConfig({ ...config, [key]: { funnel_id: v === "none" ? null : v, stage_ids: [] } })}>
          <SelectTrigger aria-label={`Funil de ${title}`}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Não temos esse funil</SelectItem>
            {funnels.filter((f) => f.id !== other).map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
          </SelectContent>
        </Select>
        {funnel && (
          <>
            <p className="text-xs font-medium">Etapas que valem como finalizado:</p>
            <StagePicker funnels={[funnel]} showFunnel={false} value={config[key].stage_ids}
              onChange={(stage_ids) => setConfig({ ...config, [key]: { ...config[key], stage_ids } })} />
          </>
        )}
      </Section>
    );
  };

  const source = (key: "modality" | "origin", title: string, help: string) => (
    <Section title={title} help={help}>
      <Select value={config[key]} onValueChange={(v) => setConfig({ ...config, [key]: v })}>
        <SelectTrigger aria-label={title}><SelectValue /></SelectTrigger>
        <SelectContent>{sources.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
      </Select>
    </Section>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>O que conta no relatório</DialogTitle>
          <DialogDescription>Vale para todos da empresa e para qualquer mês.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-2">
          {finishing("post", "Pós-vendas")}
          {finishing("update", "Atualização cadastral")}
          <Section title="Propostas" help="Conta a negociação em aberto que está nestas etapas.">
            <StagePicker funnels={selling} value={config.proposal.stage_ids}
              onChange={(stage_ids) => setConfig({ ...config, proposal: { ...config.proposal, stage_ids } })} />
            <Select value={config.proposal.date}
              onValueChange={(v) => setConfig({ ...config, proposal: { ...config.proposal, date: v as MonthlyConfig["proposal"]["date"] } })}>
              <SelectTrigger aria-label="Mês da proposta"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="created">Pelo mês em que a negociação foi criada</SelectItem>
                <SelectItem value="entered">Pelo mês em que entrou na etapa</SelectItem>
              </SelectContent>
            </Select>
          </Section>
          <Section title="Vendas" help="Conta a negociação marcada como Ganho e também a que está nestas etapas. O card que a automação copia para outro funil não conta de novo.">
            <StagePicker funnels={selling} value={config.sales.stage_ids}
              onChange={(stage_ids) => setConfig({ ...config, sales: { stage_ids } })} />
          </Section>
          {source("modality", "Modalidade (pré-pago ou pós-pago)", "Onde essa informação é preenchida na negociação.")}
          {source("origin", "Origem (receptivo ou ativo)", "Onde essa informação é preenchida na negociação.")}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={submit} disabled={save.isPending}>{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
