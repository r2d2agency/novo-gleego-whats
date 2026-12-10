import { useEffect, useState } from "react";
import { MainLayout } from "@/components/layout/MainLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Facebook, Instagram, Phone, Wrench, CheckCircle2, AlertTriangle, Loader2, ArrowRight } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { api, API_URL } from "@/lib/api";

const META_SAAS_ENABLED = import.meta.env.VITE_META_SAAS_ENABLED === "true";

type MetaConnection = { id: string; provider: "facebook" | "instagram" | "whatsapp"; fb_user_id?: string; token_expires_at?: string | null; metadata?: { fb_user_name?: string; long_lived?: boolean; expired?: boolean } | null };
type MetaAsset = { id: string; kind: string; external_id: string; external_name?: string | null; status: string; metadata?: { subscribed_fields?: string[]; subscribe_error?: string | null } | null };
const PROVIDER_LABEL = { facebook: "Facebook", instagram: "Instagram", whatsapp: "WhatsApp" } as const;

/** Situação do acesso: válido, perto de vencer ou vencido */
function connectionState(c: MetaConnection) {
  const exp = c.token_expires_at ? new Date(c.token_expires_at).getTime() : null;
  const days = exp ? Math.ceil((exp - Date.now()) / 86400000) : null;
  if (c.metadata?.expired || (days !== null && days <= 0)) return { tone: "bad" as const, text: "Conexão vencida: conecte de novo" };
  if (days !== null && days <= 7) return { tone: "warn" as const, text: `Vence em ${days} dia(s): conecte de novo` };
  if (exp) return { tone: "ok" as const, text: `Válida até ${new Date(exp).toLocaleDateString("pt-BR")}` };
  return { tone: "ok" as const, text: "Conectada" };
}

function assetState(a: MetaAsset) {
  if (a.status !== "active") return { tone: "muted" as const, text: "Pausada (a Meta não devolveu mais este acesso)" };
  if (a.kind !== "facebook_page") return { tone: "ok" as const, text: "Ativa" };
  const f = a.metadata?.subscribed_fields || [];
  if (f.includes("leadgen") && f.includes("messages")) return { tone: "ok" as const, text: "Recebendo leads e mensagens" };
  if (f.includes("leadgen")) return { tone: "ok" as const, text: "Recebendo leads" };
  if (a.metadata?.subscribe_error) return { tone: "bad" as const, text: `Avisos da Meta não ligados: ${a.metadata.subscribe_error}` };
  return { tone: "warn" as const, text: "Clique em Sincronizar para ligar os avisos" };
}
const TONE = { ok: "text-emerald-600", warn: "text-amber-600", bad: "text-red-600", muted: "text-muted-foreground" } as const;

const previewSteps = [
  {
    icon: Facebook,
    title: "1. Clique em conectar",
    body: "Você será redirecionado ao login oficial do Facebook. Use a conta que administra sua Página, Instagram Business e/ou WhatsApp Business.",
  },
  {
    icon: ArrowRight,
    title: "2. Escolha o que deseja conectar",
    body: "Selecione sua Página do Facebook, conta Instagram Business e/ou número WhatsApp Business. Tudo na mesma tela.",
  },
  {
    icon: CheckCircle2,
    title: "3. Pronto — sua conta está integrada",
    body: "A Gleego já traz suas Páginas e o Instagram e liga o recebimento de leads. A conexão vale cerca de 60 dias e avisamos antes de vencer.",
  },
];

export default function MetaConnect() {
  const { user } = useAuth();
  const [starting, setStarting] = useState<string | null>(null);
  const [currentOrgId, setCurrentOrgId] = useState<string>("");
  const [connections, setConnections] = useState<MetaConnection[]>([]);
  const [assets, setAssets] = useState<MetaAsset[]>([]);
  const [syncing, setSyncing] = useState<string | null>(null);

  useEffect(() => {
    const orgId = user?.organization_id || sessionStorage.getItem("user_org_id") || "";
    setCurrentOrgId(orgId);
  }, [user]);

  // Volta do login da Meta
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const status = q.get("meta");
    if (!status) return;
    if (status === "ok") toast.success(`Conectado! ${Number(q.get("synced") || 0)} Página(s)/Instagram encontrados.`);
    else toast.error(`Não foi possível conectar: ${q.get("message") || "erro"}`);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const load = () => {
    if (!META_SAAS_ENABLED || !currentOrgId) return;
    Promise.all([
      api<{ connections: MetaConnection[] }>(`/api/meta/oauth/connections?organization_id=${encodeURIComponent(currentOrgId)}`),
      api<{ assets: MetaAsset[] }>(`/api/meta/oauth/assets?organization_id=${encodeURIComponent(currentOrgId)}`),
    ]).then(([connectionData, assetData]) => {
      setConnections(connectionData.connections || []);
      setAssets(assetData.assets || []);
    }).catch(() => undefined);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [currentOrgId]);

  const syncAssets = async (connectionId: string) => {
    setSyncing(connectionId);
    try {
      const r = await api<{ synced: number; diagnostic?: { message?: string | null } }>('/api/meta/oauth/assets/sync', { method: 'POST', body: { organization_id: currentOrgId, connection_id: connectionId } });
      if (r.diagnostic?.message) toast.warning(r.diagnostic.message);
      else toast.success(`${r.synced} Página(s)/Instagram sincronizados`);
    } catch (e: any) {
      toast.error(e.message || 'Não foi possível sincronizar');
    } finally {
      load();
      setSyncing(null);
    }
  };

  const startOAuth = async (provider: "facebook" | "instagram" | "whatsapp") => {
    if (!currentOrgId) {
      toast.error("Selecione uma organização antes de conectar.");
      return;
    }
    if (!META_SAAS_ENABLED) {
      toast.info("Ative VITE_META_SAAS_ENABLED para habilitar a conexão Meta.");
      return;
    }

    setStarting(provider);
    try {
      const data = await api<{ url: string }>("/api/meta/oauth/start", {
        method: "POST",
        body: {
          provider,
          organization_id: currentOrgId,
          redirect_uri: `${API_URL}/api/meta/oauth/callback`,
        },
      });
      if (data.url) window.location.href = data.url;
    } catch (e: any) {
      toast.error(e.message || "Erro ao iniciar conexão");
    } finally {
      setStarting(null);
    }
  };

  return (
    <MainLayout>
      <div className="container mx-auto max-w-4xl py-6 space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Facebook className="h-6 w-6 text-primary" />
            Conectar Meta
          </h1>
          <p className="text-muted-foreground">
            Integre Página do Facebook, Instagram Business e WhatsApp Business à Gleego em poucos cliques.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Wrench className="h-5 w-5 text-primary" />
              Conexão simplificada
              <Badge variant="secondary">Em desenvolvimento</Badge>
            </CardTitle>
            <CardDescription>
              Em breve você poderá conectar suas contas Meta diretamente por aqui, sem precisar criar App ou copiar tokens.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid gap-3 md:grid-cols-3">
              {previewSteps.map(({ icon: Icon, title, body }) => (
                <div key={title} className="rounded-lg border bg-card p-4 space-y-2">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Icon className="h-4 w-4" />
                  </div>
                  <p className="text-sm font-semibold">{title}</p>
                  <p className="text-sm text-muted-foreground leading-relaxed">{body}</p>
                </div>
              ))}
            </div>

            <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm flex gap-3">
              <AlertTriangle className="h-5 w-5 flex-shrink-0 text-primary" />
              <div className="space-y-1">
                <p className="font-medium">Enquanto isso não é liberado</p>
                <p className="text-muted-foreground">
                  Fale com o suporte da Gleego para que sua conta Meta seja ativada manualmente. Seu fluxo atual continua funcionando normalmente.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {META_SAAS_ENABLED && (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Ativos conectados</CardTitle>
                <CardDescription>As Pages e contas Instagram ficam isoladas nesta organização.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {connections.map((connection) => {
                  const st = connectionState(connection);
                  return (
                    <div key={connection.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                      <div className="min-w-0">
                        <p className="font-medium">{PROVIDER_LABEL[connection.provider] || connection.provider} · {connection.metadata?.fb_user_name || connection.fb_user_id || "Conta Meta"}</p>
                        <p className={`text-xs ${TONE[st.tone]}`}>{st.text}</p>
                      </div>
                      <div className="flex gap-2">
                        {st.tone !== "ok" && (
                          <Button size="sm" onClick={() => startOAuth(connection.provider)} disabled={!!starting}>
                            {starting === connection.provider && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Conectar de novo
                          </Button>
                        )}
                        {connection.provider !== "whatsapp" && (
                          <Button size="sm" variant="outline" onClick={() => syncAssets(connection.id)} disabled={syncing === connection.id || st.tone === "bad"}>
                            {syncing === connection.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} Sincronizar
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {connections.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma conexão Meta nesta organização.</p>}
                {assets.length > 0 && (
                  <div className="grid gap-2 pt-2 md:grid-cols-2">
                    {assets.map((asset) => {
                      const st = assetState(asset);
                      return (
                        <div key={asset.id} className="flex gap-3 rounded-lg bg-muted/50 p-3 text-sm">
                          {asset.kind === "instagram_account" ? <Instagram className="h-4 w-4 shrink-0 text-pink-600" /> : <Facebook className="h-4 w-4 shrink-0 text-blue-600" />}
                          <div className="min-w-0">
                            <p className="truncate font-medium">{asset.external_name || asset.external_id}</p>
                            <p className={`text-xs ${TONE[st.tone]}`}>{asset.kind === "instagram_account" ? "Instagram" : "Página do Facebook"} · {st.text}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
            <Tabs defaultValue="whatsapp" className="space-y-4">
            <TabsList>
              <TabsTrigger value="whatsapp">WhatsApp</TabsTrigger>
              <TabsTrigger value="facebook">Facebook / Messenger</TabsTrigger>
              <TabsTrigger value="instagram">Instagram</TabsTrigger>
            </TabsList>

            <TabsContent value="whatsapp">
              <ConnectCard
                icon={Phone}
                title="WhatsApp Business"
                description="Conecte seu número WhatsApp Business Cloud API."
                onConnect={() => startOAuth("whatsapp")}
                loading={starting === "whatsapp"}
              />
            </TabsContent>
            <TabsContent value="facebook">
              <ConnectCard
                icon={Facebook}
                title="Página do Facebook"
                description="Conecte sua Página para receber mensagens do Messenger."
                onConnect={() => startOAuth("facebook")}
                loading={starting === "facebook"}
              />
            </TabsContent>
            <TabsContent value="instagram">
              <ConnectCard
                icon={Instagram}
                title="Instagram Business"
                description="Conecte sua conta Instagram Business para receber DMs."
                onConnect={() => startOAuth("instagram")}
                loading={starting === "instagram"}
              />
            </TabsContent>
            </Tabs>
          </>
        )}
      </div>
    </MainLayout>
  );
}

function ConnectCard({
  icon: Icon,
  title,
  description,
  onConnect,
  loading,
}: {
  icon: React.ElementType;
  title: string;
  description: string;
  onConnect: () => void;
  loading: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className="h-5 w-5 text-primary" />
          {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button onClick={onConnect} disabled={loading} className="gap-2">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
          Conectar com Facebook
        </Button>
      </CardContent>
    </Card>
  );
}
