import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

interface Named { id: string; name: string }
interface Org extends Named {
  funnels: (Named & { stages: Named[] })[];
  members: Named[];
  connections: (Named & { phone_number: string | null; status: string; official: boolean })[];
}
interface Settings {
  organization_id?: string; funnel_id?: string; stage_id?: string; owner_id?: string;
  whatsapp_enabled?: boolean; whatsapp_connection_id?: string | null; whatsapp_phone?: string;
}

function Pick({ label, value, onChange, options, placeholder }: { label: string; value?: string | null; onChange: (v: string) => void; options: Named[]; placeholder: string }) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Select value={options.some((o) => o.id === value) ? value! : ""} onValueChange={onChange} disabled={!options.length}>
        <SelectTrigger aria-label={label}><SelectValue placeholder={options.length ? placeholder : "Nada para escolher"} /></SelectTrigger>
        <SelectContent className="max-h-72">{options.map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

/** Para onde vão os pedidos de teste da página do site e quem é avisado */
export function SiteLeadsTab() {
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [s, setS] = useState<Settings>({});
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [dirty, setDirty] = useState(false);
  const [configured, setConfigured] = useState(false);

  const load = () => {
    setState("loading");
    api<{ settings: Settings; organizations: Org[] }>("/api/admin/site-leads")
      .then((r) => {
        setOrgs(r.organizations);
        setConfigured(!!r.settings.funnel_id);
        setS(r.settings.organization_id ? r.settings : { organization_id: r.organizations.length === 1 ? r.organizations[0].id : undefined });
        setState("ready");
      })
      .catch(() => setState("error"));
  };
  useEffect(load, []);

  const change = (p: Settings) => { setS((c) => ({ ...c, ...p })); setDirty(true); };
  const org = orgs.find((o) => o.id === s.organization_id);
  const funnel = org?.funnels.find((f) => f.id === s.funnel_id);
  const connection = org?.connections.find((c) => c.id === s.whatsapp_connection_id);

  const save = async () => {
    setBusy("save");
    try {
      const r = await api<{ settings: Settings }>("/api/admin/site-leads", { method: "PUT", body: s });
      setS(r.settings);
      setDirty(false);
      setConfigured(true);
      toast.success("Configuração salva");
    } catch (e) {
      toast.error((e as Error).message || "Não foi possível salvar");
    } finally {
      setBusy(null);
    }
  };
  const test = async () => {
    setBusy("test");
    try {
      await api("/api/admin/site-leads/test", { method: "POST" });
      toast.success("Aviso de teste enviado. Confira o WhatsApp.");
    } catch (e) {
      toast.error((e as Error).message || "Não foi possível enviar o teste");
    } finally {
      setBusy(null);
    }
  };

  if (state === "loading") return <div className="flex justify-center py-10"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  if (state === "error") return <div className="py-10 text-center"><p className="mb-3">Não foi possível carregar.</p><Button variant="outline" onClick={load}>Tentar de novo</Button></div>;

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>Pedidos do site</CardTitle>
        <CardDescription>Escolha onde entra o card de quem pede o teste na página do site e quem é avisado.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {!configured && <p className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">Ainda não configurado. Por enquanto, os pedidos entram no funil mais antigo.</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Pick label="Empresa" value={s.organization_id} options={orgs} placeholder="Escolha a empresa" onChange={(v) => change({ organization_id: v, funnel_id: undefined, stage_id: undefined, owner_id: undefined, whatsapp_connection_id: null })} />
          <Pick label="Responsável" value={s.owner_id} options={org?.members || []} placeholder="Quem atende e recebe o aviso" onChange={(v) => change({ owner_id: v })} />
          <Pick label="Funil" value={s.funnel_id} options={org?.funnels || []} placeholder="Escolha o funil" onChange={(v) => change({ funnel_id: v, stage_id: org?.funnels.find((f) => f.id === v)?.stages[0]?.id })} />
          <Pick label="Etapa" value={s.stage_id} options={funnel?.stages || []} placeholder="Escolha a etapa" onChange={(v) => change({ stage_id: v })} />
        </div>
        <p className="text-sm text-muted-foreground">O responsável recebe o aviso dentro do sistema. Se ele ativou as notificações, recebe também no celular.</p>

        <div className="space-y-4 rounded-lg border p-4">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="site-whats" className="text-base">Avisar também no WhatsApp</Label>
            <Switch id="site-whats" checked={!!s.whatsapp_enabled} onCheckedChange={(v) => change({ whatsapp_enabled: v })} />
          </div>
          {s.whatsapp_enabled && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Pick label="Conexão que envia" value={s.whatsapp_connection_id} placeholder="Escolha a conexão" onChange={(v) => change({ whatsapp_connection_id: v })}
                  options={(org?.connections || []).map((c) => ({ id: c.id, name: `${c.name}${c.official ? " (oficial)" : ""}` }))} />
                <div className="space-y-2">
                  <Label htmlFor="site-phone">WhatsApp que recebe</Label>
                  <Input id="site-phone" type="tel" inputMode="tel" placeholder="(11) 99999-9999" value={s.whatsapp_phone || ""} onChange={(e) => change({ whatsapp_phone: e.target.value })} />
                </div>
              </div>
              {connection?.official && <p className="text-sm">Na conexão oficial, o aviso só chega se esse número escreveu para ela nas últimas 24 horas. Prefira uma conexão por QR Code.</p>}
              <Button variant="outline" onClick={test} disabled={dirty || !!busy}>{busy === "test" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{dirty ? "Salve para enviar um teste" : "Enviar aviso de teste"}</Button>
            </>
          )}
        </div>
        <Button onClick={save} disabled={!dirty || !!busy}>{busy === "save" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar</Button>
      </CardContent>
    </Card>
  );
}
