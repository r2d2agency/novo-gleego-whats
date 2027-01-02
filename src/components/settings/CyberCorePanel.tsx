import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Copy, ExternalLink, KeyRound, Loader2, MessageSquare, Wrench } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";

type Overview = {
  link: { token_prefix: string; created_at: string; company_name: string | null; connected_at: string | null; connected: boolean } | null;
  agents: { name: string; active: boolean; connections: number }[];
};
type Ticket = {
  id: string; number: number; title: string; state: string; severity: string; openedAt: string; company: string; person: string | null;
  technician: string | null; late: boolean; conversationId: string | null; url: string;
};
const STATE: Record<string, string> = {
  open: "Aberto", reopened: "Reaberto", in_progress: "Em atendimento", waiting_person: "Aguardando a pessoa",
  waiting_third: "Aguardando terceiro", resolved: "Resolvido", closed: "Fechado",
};
const SEVERITY: Record<string, string> = { critical: "Crítica", high: "Alta", normal: "Normal", low: "Baixa" };
const fmt = (d: string) => new Date(d).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** Token que liga esta conta ao cyberCore, e os chamados de lá */
export function CyberCorePanel() {
  const [data, setData] = useState<Overview | null>(null);
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<Overview>("/api/cybercore");
      setData(d);
      setError(null);
      setTickets(d.link?.connected ? (await api<{ items: Ticket[] }>("/api/cybercore/tickets")).items : null);
    } catch (e) {
      setError(message(e, "Erro ao carregar a integração"));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const generate = async () => {
    if (data?.link && !confirm("Gerar outro token? O atual para de funcionar e será preciso conectar de novo no cyberCore.")) return;
    setBusy(true);
    try {
      setToken((await api<{ token: string }>("/api/cybercore/token", { method: "POST" })).token);
      await load();
    } catch (e) {
      toast.error(message(e, "Erro ao gerar o token"));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async () => {
    if (!confirm("Desligar a integração? A IA para de consultar o cyberCore e de abrir chamados.")) return;
    setBusy(true);
    try {
      await api("/api/cybercore", { method: "DELETE" });
      setToken(null);
      await load();
    } catch (e) {
      toast.error(message(e, "Erro ao desligar"));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    await navigator.clipboard.writeText(token!);
    toast.success("Token copiado");
  };

  const link = data?.link;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Wrench className="h-5 w-5" />Suporte de TI (cyberCore)</CardTitle>
        <CardDescription>
          A IA reconhece a pessoa pelo número, consulta a máquina dela no cyberCore e abre o chamado. A resposta do técnico chega nesta conta, na mesma conversa.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6 min-w-0">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!data && !error && <p className="text-sm text-muted-foreground">Carregando...</p>}
        {data && (
          <>
            {token && !link?.connected && (
              <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 space-y-2">
                <p className="text-sm font-medium">Copie agora: este token não aparece de novo.</p>
                <div className="flex gap-2 min-w-0">
                  <pre className="flex-1 min-w-0 rounded-md bg-muted p-3 text-xs whitespace-pre-wrap break-all font-mono">{token}</pre>
                  <Button type="button" size="icon" variant="outline" onClick={copy} aria-label="Copiar token"><Copy className="h-4 w-4" /></Button>
                </div>
                <p className="text-sm">No cyberCore, abra Chamados &gt; WhatsApp, cole o token e clique em Conectar.</p>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Badge variant={link?.connected ? "default" : "secondary"}>{link?.connected ? "Conectado" : link ? "Esperando o cyberCore" : "Desligado"}</Badge>
              {link?.connected && <span className="text-sm">{link.company_name}, desde {fmt(link.connected_at!)}</span>}
              {link && !link.connected && !token && <span className="text-sm text-muted-foreground">Token {link.token_prefix}… criado em {fmt(link.created_at)}</span>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={generate} disabled={busy} variant={link ? "outline" : "default"}>
                {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <KeyRound className="h-4 w-4 mr-2" />}{link ? "Gerar outro token" : "Gerar token"}
              </Button>
              {link && <Button onClick={revoke} disabled={busy} variant="ghost" className="text-destructive">Desligar</Button>}
              {link?.connected && <Button onClick={load} variant="ghost">Atualizar</Button>}
            </div>
            {link?.connected && !data.agents.some((a) => a.active && a.connections > 0) && (
              <p className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
                Falta a IA: em <Link to="/agentes-ia" className="underline">Agentes de IA</Link>, edite o agente, ligue a capacidade Suporte de TI e ative o agente em uma conexão.
              </p>
            )}
            {tickets && (
              <div className="space-y-2">
                <h3 className="text-sm font-medium">Chamados em aberto e dos últimos 7 dias</h3>
                {tickets.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum chamado.</p> : (
                  <div className="rounded-lg border divide-y max-h-[420px] overflow-y-auto">
                    {tickets.map((t) => (
                      <div key={t.id} className="flex flex-wrap sm:flex-nowrap items-center gap-3 p-3 min-w-0">
                        <div className="basis-full sm:basis-0 sm:flex-1 min-w-0">
                          <p className="text-sm font-medium sm:truncate">{t.number} · {t.title}</p>
                          <p className="text-xs text-muted-foreground">{[t.company, t.person, t.technician ? `técnico ${t.technician}` : "sem técnico", fmt(t.openedAt)].filter(Boolean).join(" · ")}</p>
                        </div>
                        <div className="flex flex-1 sm:flex-none sm:flex-col items-center sm:items-end gap-2 sm:gap-1 shrink-0">
                          <Badge variant={t.late ? "destructive" : "secondary"}>{t.late ? "Fora do prazo" : STATE[t.state] ?? t.state}</Badge>
                          <span className="text-xs text-muted-foreground">{SEVERITY[t.severity] ?? t.severity}</span>
                        </div>
                        {t.conversationId && <Button asChild variant="ghost" size="icon"><Link to={`/chat?conversation=${t.conversationId}`} aria-label={`Abrir a conversa do chamado ${t.number}`}><MessageSquare className="h-4 w-4" /></Link></Button>}
                        <Button asChild variant="ghost" size="icon"><a href={t.url} target="_blank" rel="noreferrer" aria-label={`Abrir o chamado ${t.number} no cyberCore`}><ExternalLink className="h-4 w-4" /></a></Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
