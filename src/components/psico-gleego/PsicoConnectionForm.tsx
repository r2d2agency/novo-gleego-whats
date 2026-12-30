import { useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePsicoConnection } from "@/hooks/use-psico-gleego";

/** Conecta ou desconecta a agenda do Psico Gleego, do agente ou da pessoa logada. */
export function PsicoConnectionForm({ agentId }: { agentId?: string }) {
  const { status, connect, disconnect } = usePsicoConnection(agentId);
  const [apiUrl, setApiUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const showError = (error: Error) => toast.error(error.message);

  if (status.isLoading) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando" />;
  if (status.error) return <p className="text-sm text-destructive">{(status.error as Error).message}</p>;

  if (status.data?.connected) {
    const { clinic_name, access_name, agendas = [], error } = status.data;
    return (
      <div className="space-y-3">
        <div className="space-y-1 text-sm">
          <p className="flex items-center gap-2 font-medium">
            {!error && <CheckCircle2 className="h-4 w-4 text-primary" />}
            {clinic_name} ({access_name})
          </p>
          {error
            ? <p className="text-destructive">{error}</p>
            : <p className="text-muted-foreground">Agendas liberadas: {agendas.map((a) => a.nome).join(", ") || "nenhuma"}</p>}
          <p className="text-xs text-muted-foreground">As agendas são escolhidas no Psico Gleego, na tela Whats Gleego.</p>
        </div>
        <Button type="button" variant="outline" size="sm" disabled={disconnect.isPending} onClick={() => disconnect.mutate(undefined, { onError: showError })}>
          Desconectar
        </Button>
      </div>
    );
  }

  const submit = () => connect.mutate({ api_url: apiUrl.trim(), api_key: apiKey.trim() }, {
    onSuccess: () => { setApiKey(""); toast.success("Agenda conectada"); },
    onError: showError,
  });

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        No Psico Gleego, abra <strong>Whats Gleego</strong>, crie um acesso em{" "}
        <strong>{agentId ? "Agentes de IA" : "Usuários do Whats Gleego"}</strong> e cole aqui o endereço e a chave.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="psico-url">Endereço da conexão</Label>
        <Input id="psico-url" value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} placeholder="https://.../api/integracoes/gleego/v1" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="psico-key">Chave do acesso</Label>
        <Input id="psico-key" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="psg_..." />
      </div>
      <Button type="button" onClick={submit} disabled={connect.isPending || !apiUrl.trim() || !apiKey.trim()}>
        {connect.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Conectar
      </Button>
    </div>
  );
}
