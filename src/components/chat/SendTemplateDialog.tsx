import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TemplateHeaderMediaField } from "@/components/campanhas/TemplateHeaderMediaField";
import { FileText, Loader2, Search, Send } from "lucide-react";
import { api } from "@/lib/api";
import {
  HEADER_MEDIA_KEY, MetaTemplate, TemplateSelection, fillTemplate, findComponent, getMediaFormat, getTemplateParams, isTemplateIncomplete,
} from "@/lib/meta-template";
import { toast } from "sonner";

interface MetaConnection {
  id: string;
  name: string;
  provider?: string;
}

interface SendTemplateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sem conexão definida, a pessoa escolhe entre as conexões Meta que ela acessa */
  connectionId?: string;
  /** Quem vai receber, mostrado no topo */
  recipient?: string;
  /** Atalhos para preencher os campos, como nome do contato e empresa */
  suggestions?: Array<{ label: string; value?: string | null }>;
  submitLabel?: string;
  /** Se falhar, a janela continua aberta com o que foi preenchido */
  onSubmit: (selection: TemplateSelection) => Promise<void> | void;
}

const LAST_CONNECTION_KEY = "template-last-connection";

export function SendTemplateDialog({
  open, onOpenChange, connectionId, recipient, suggestions = [], submitLabel = "Enviar Template", onSubmit,
}: SendTemplateDialogProps) {
  const [connections, setConnections] = useState<MetaConnection[] | null>(null);
  const [pickedConnection, setPickedConnection] = useState("");
  const [templates, setTemplates] = useState<MetaTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<MetaTemplate | null>(null);
  const [params, setParams] = useState<Record<string, string>>({});

  const activeConnection = connectionId || pickedConnection;

  useEffect(() => {
    if (!open) return;
    setSelected(null);
    setParams({});
    setSearch("");
    if (connectionId) return;
    setConnections(null);
    api<MetaConnection[]>("/api/connections")
      .then((rows) => {
        const meta = (rows || []).filter((c) => c.provider === "meta");
        const last = localStorage.getItem(LAST_CONNECTION_KEY);
        setConnections(meta);
        setPickedConnection((meta.find((c) => c.id === last) || meta[0])?.id || "");
      })
      .catch((e) => {
        setConnections([]);
        setError(e?.message || "Erro ao carregar conexões");
      });
  }, [open, connectionId]);

  useEffect(() => {
    if (!open || !activeConnection) return;
    let stale = false;
    setLoading(true);
    setError("");
    setTemplates([]);
    api<MetaTemplate[]>(`/api/meta/${activeConnection}/templates?sync=true`)
      .then((rows) => { if (!stale) setTemplates((rows || []).filter((t) => String(t.status).toUpperCase() === "APPROVED")); })
      .catch((e) => { if (!stale) setError(e?.message || "Erro ao carregar templates"); })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
  }, [open, activeConnection]);

  const term = search.trim().toLowerCase();
  const filtered = templates.filter((t) =>
    `${t.name} ${findComponent(t.components, "BODY")?.text || ""}`.toLowerCase().includes(term));

  const components = selected?.components || [];
  const fields = getTemplateParams(components);
  const mediaFormat = getMediaFormat(components);
  const shortcuts = suggestions.filter((s) => s.value?.trim());
  const setParam = (key: string, value: string) => setParams((prev) => ({ ...prev, [key]: value }));
  const header = fillTemplate(findComponent(components, "HEADER")?.text, params);
  const body = fillTemplate(findComponent(components, "BODY")?.text, params);
  const footer = findComponent(components, "FOOTER")?.text;

  const handleSubmit = async () => {
    if (!selected || sending) return;
    setSending(true);
    try {
      await onSubmit({
        connection_id: activeConnection,
        template_name: selected.name,
        language: selected.language,
        components,
        param_values: params,
        preview: body || selected.name,
      });
      if (!connectionId) localStorage.setItem(LAST_CONNECTION_KEY, activeConnection);
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e?.message || "Erro ao enviar template");
    } finally {
      setSending(false);
    }
  };

  const noConnection = !connectionId && connections?.length === 0;
  const busy = loading || (!connectionId && connections === null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-primary" />
            {selected ? "Preencher Template" : "Escolher Template Meta"}
          </DialogTitle>
          <DialogDescription className={recipient ? undefined : "sr-only"}>
            {recipient ? `Para ${recipient}` : "Escolha um template aprovado"}
          </DialogDescription>
        </DialogHeader>

        {!selected ? (
          <>
            {!connectionId && (connections?.length || 0) > 1 && (
              <Select value={pickedConnection} onValueChange={setPickedConnection}>
                <SelectTrigger aria-label="Conexão"><SelectValue placeholder="Conexão" /></SelectTrigger>
                <SelectContent>
                  {connections!.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Buscar templates aprovados..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>

            <ScrollArea className="h-[min(52vh,420px)] min-h-[240px] w-full pr-2">
              {busy ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : filtered.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">
                  <FileText className="h-10 w-10 mx-auto mb-3 opacity-50" />
                  <p className="text-sm">
                    {error || (noConnection
                      ? "Você não tem acesso a uma conexão da Meta"
                      : templates.length === 0 ? "Nenhum template aprovado encontrado" : "Nenhum resultado para a busca")}
                  </p>
                  <p className="text-xs mt-1">
                    {noConnection
                      ? "Templates só funcionam em números conectados pela Meta API"
                      : "Crie e aprove templates na página de Meta Templates"}
                  </p>
                </div>
              ) : (
                <div className="space-y-2 pr-2">
                  {filtered.map((template) => (
                    <button
                      key={template.id}
                      type="button"
                      className="w-full text-left p-3 rounded-lg border hover:border-primary/50 hover:bg-accent/50 transition-colors"
                      onClick={() => { setSelected(template); setParams({}); }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                        <span className="font-medium text-sm break-all">{template.name}</span>
                        <div className="flex items-center gap-1.5">
                          <Badge variant="outline" className="text-[10px] h-5">{template.category}</Badge>
                          <Badge variant="outline" className="text-[10px] h-5">{template.language}</Badge>
                        </div>
                      </div>
                      <p className="text-xs text-muted-foreground line-clamp-2">
                        {findComponent(template.components, "BODY")?.text || "Sem conteúdo"}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </ScrollArea>
          </>
        ) : (
          <>
            <Button variant="ghost" size="sm" onClick={() => setSelected(null)} className="text-xs self-start">
              ← Voltar aos templates
            </Button>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-4 px-1">
              <div className="rounded-lg border bg-muted/30 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-sm break-all">{selected.name}</span>
                  <Badge variant="outline" className="text-[10px]">{selected.language}</Badge>
                </div>
                {header && <p className="text-sm font-semibold">{header}</p>}
                <p className="text-sm whitespace-pre-wrap break-words">{body}</p>
                {footer && <p className="text-xs text-muted-foreground">{footer}</p>}
              </div>

              {mediaFormat && (
                <TemplateHeaderMediaField
                  format={mediaFormat}
                  value={params[HEADER_MEDIA_KEY] || ""}
                  onChange={(url) => setParam(HEADER_MEDIA_KEY, url)}
                />
              )}

              {fields.length > 0 && (
                <div className="space-y-3">
                  <p className="text-sm font-medium">Preencha os campos:</p>
                  {fields.map(({ key, label }) => (
                    <div key={key} className="space-y-1">
                      <Label htmlFor={`tpl-${key}`} className="text-xs text-muted-foreground">{label}</Label>
                      <Input
                        id={`tpl-${key}`}
                        placeholder={`Valor para ${label}`}
                        value={params[key] || ""}
                        onChange={(e) => setParam(key, e.target.value)}
                      />
                      {shortcuts.length > 0 && !key.startsWith("{{button_") && (
                        <div className="flex flex-wrap gap-1">
                          {shortcuts.map((s) => (
                            <Button
                              key={s.label}
                              type="button"
                              variant="secondary"
                              size="sm"
                              className="h-6 px-2 text-[11px] font-normal"
                              title={s.value!}
                              onClick={() => setParam(key, s.value!.trim())}
                            >
                              {s.label}
                            </Button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <Button className="w-full" onClick={handleSubmit} disabled={sending || isTemplateIncomplete(components, params)}>
              {sending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Send className="h-4 w-4 mr-2" />}
              {submitLabel}
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
