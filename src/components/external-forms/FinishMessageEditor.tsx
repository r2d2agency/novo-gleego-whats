import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { StageWelcomeTemplate, isWelcomeTemplateIncomplete } from "@/components/crm/StageWelcomeTemplate";
import type { ExternalForm, OnFinish } from "@/hooks/use-external-forms";

type Connection = { id: string; name: string; provider?: string };

const SELLER = "__seller__";
const SUGGESTED = "Oi, {primeiro_nome}! Recebemos seu cadastro. Em breve alguém da equipe fala com você por aqui.";

const providerOf = (connections: Connection[], id: string) => connections.find((c) => c.id === id)?.provider;

/** Formulário salvo antes desta opção continua como era: fluxo pela conexão do vendedor */
export const parseOnFinish = (form?: ExternalForm): OnFinish => {
  const saved = form?.on_finish;
  if (saved) return { type: saved.type, connection_mode: saved.connection_mode, text: saved.text || "", template: saved.template || null };
  return {
    type: form?.trigger_flow_id ? "flow" : "none",
    connection_mode: form?.trigger_flow_id ? "seller" : "fixed",
    text: "",
    template: null,
  };
};

/** Mensagem de erro, ou null se dá para salvar */
export function finishError(value: OnFinish, flowId: string, connectionId: string, connections: Connection[]): string | null {
  if (value.type === "none") return null;
  if (value.connection_mode === "fixed" && !connectionId) return "Escolha a conexão da mensagem ao terminar o cadastro";
  if (value.type === "flow") return flowId ? null : "Escolha o fluxo que começa ao terminar o cadastro";
  const provider = value.connection_mode === "fixed" ? providerOf(connections, connectionId) : undefined;
  if (value.type === "text") {
    if (provider === "meta") return "Na conexão oficial da Meta, use um template ou um fluxo que comece com template";
    return value.text.trim() ? null : "Escreva a mensagem ao terminar o cadastro";
  }
  if (provider && provider !== "meta") return "Template só funciona na conexão oficial da Meta. Escolha Mensagem de texto";
  return !value.template?.name || isWelcomeTemplateIncomplete(value.template) ? "Escolha e preencha o template ao terminar o cadastro" : null;
}

interface Props {
  value: OnFinish;
  onChange: (value: OnFinish) => void;
  flowId: string;
  onFlowChange: (id: string) => void;
  connectionId: string;
  onConnectionChange: (id: string) => void;
  flows: { id: string; name: string }[];
  connections: Connection[];
}

export function FinishMessageEditor({ value, onChange, flowId, onFlowChange, connectionId, onConnectionChange, flows, connections }: Props) {
  const seller = value.connection_mode === "seller";
  const provider = seller ? undefined : providerOf(connections, connectionId);

  const chooseConnection = (id: string) => {
    if (id === SELLER) return onChange({ ...value, connection_mode: "seller" });
    onConnectionChange(id);
    // Troca o tipo que não funciona na conexão escolhida
    const meta = providerOf(connections, id) === "meta";
    const type = meta && value.type === "text" ? "template" : !meta && value.type === "template" ? "text" : value.type;
    onChange({ ...value, type, connection_mode: "fixed", text: type === "text" ? value.text || SUGGESTED : value.text });
  };

  return (
    <div className="border rounded-lg p-4 space-y-4">
      <div className="grid gap-1.5">
        <Label htmlFor="finish-type">Ao terminar o cadastro, enviar no WhatsApp</Label>
        <Select
          value={value.type}
          onValueChange={(type) =>
            onChange({ ...value, type: type as OnFinish["type"], text: type === "text" ? value.text || SUGGESTED : value.text })
          }
        >
          <SelectTrigger id="finish-type"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Nada</SelectItem>
            <SelectItem value="flow">Fluxo interno</SelectItem>
            <SelectItem value="text" disabled={provider === "meta"}>Mensagem de texto</SelectItem>
            <SelectItem value="template" disabled={!!provider && provider !== "meta"}>Template da Meta</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {value.type !== "none" && (
        <div className="grid gap-1.5">
          <Label htmlFor="finish-connection">Enviar pela conexão</Label>
          <Select value={seller ? SELLER : connectionId} onValueChange={chooseConnection}>
            <SelectTrigger id="finish-connection"><SelectValue placeholder="Escolha a conexão" /></SelectTrigger>
            <SelectContent>
              {connections.filter((c) => c.id).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              <SelectItem value={SELLER}>A do vendedor que receber o lead</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {value.type === "flow" && (
        <div className="grid gap-1.5">
          <Label htmlFor="finish-flow">Fluxo</Label>
          <Select value={flowId} onValueChange={onFlowChange}>
            <SelectTrigger id="finish-flow"><SelectValue placeholder="Escolha o fluxo" /></SelectTrigger>
            <SelectContent>
              {flows.filter((f) => f.id).map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
            </SelectContent>
          </Select>
          {provider === "meta" && (
            <p className="text-xs text-muted-foreground">
              Na conexão oficial da Meta, o fluxo precisa começar com um template aprovado. Texto comum não chega a quem ainda não escreveu para você.
            </p>
          )}
        </div>
      )}

      {value.type === "text" && (
        <div className="grid gap-1.5">
          <Label htmlFor="finish-text">Texto que a pessoa recebe</Label>
          <Textarea id="finish-text" rows={3} maxLength={1000} value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} />
        </div>
      )}

      {value.type === "template" && (
        <StageWelcomeTemplate
          value={value.template}
          onChange={(template) => onChange({ ...value, template })}
          connectionId={seller ? undefined : connectionId || undefined}
        />
      )}

      {(value.type === "text" || value.type === "template") && (
        <p className="text-xs text-muted-foreground">Use {"{primeiro_nome}"}, {"{nome}"} e {"{formulario}"}.</p>
      )}
    </div>
  );
}
