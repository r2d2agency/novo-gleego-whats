import { useQuery } from "@tanstack/react-query";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TemplateHeaderMediaField } from "@/components/campanhas/TemplateHeaderMediaField";
import { WelcomeMetaTemplate } from "@/hooks/use-crm-automation";
import { api } from "@/lib/api";
import { MetaTemplate, TemplateComponent, findComponent, getMediaFormat, getTemplateParams, isTemplateIncomplete } from "@/lib/meta-template";

export function isWelcomeTemplateIncomplete(template?: WelcomeMetaTemplate | null) {
  if (!template?.name) return false;
  return isTemplateIncomplete((template.components || []) as TemplateComponent[], template.params);
}

interface Props {
  value?: WelcomeMetaTemplate | null;
  onChange: (template: WelcomeMetaTemplate | null) => void;
  /** Mostra só os templates desta conexão */
  connectionId?: string;
}

export function StageWelcomeTemplate({ value, onChange, connectionId }: Props) {
  const { data: all = [], isLoading, error } = useQuery({
    queryKey: ["meta-templates-approved"],
    queryFn: () => api<MetaTemplate[]>("/api/meta/_all/templates"),
  });

  const templates = connectionId ? all.filter((t) => t.connection_id === connectionId) : all;
  const components = (value?.components || []) as TemplateComponent[];
  const params = getTemplateParams(components);
  const mediaFormat = getMediaFormat(components);
  const setParam = (key: string, v: string) =>
    value && onChange({ ...value, params: { ...value.params, [key]: v } });

  const selectedMissing = !!value?.id && !templates.some((t) => t.id === value.id);

  return (
    <div className="space-y-2">
      <Label className="text-[10px] text-muted-foreground">Conexão Meta API: template aprovado</Label>
      <Select
        value={value?.id || "none"}
        disabled={isLoading}
        onValueChange={(id) => {
          if (id === "none") return onChange(null);
          const t = templates.find((x) => x.id === id);
          if (t) onChange({ id: t.id, name: t.name, language: t.language, components: t.components || [], params: {} });
        }}
      >
        <SelectTrigger className="h-8 text-xs">
          <SelectValue placeholder="Selecione um template" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">Nenhum template</SelectItem>
          {selectedMissing && <SelectItem value={value!.id}>{value!.name}</SelectItem>}
          {templates.map((t) => (
            <SelectItem key={t.id} value={t.id}>
              {t.name} ({t.language}){t.connection_name ? ` · ${t.connection_name}` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error ? (
        <p className="text-[10px] text-destructive">Não foi possível carregar os templates.</p>
      ) : !isLoading && templates.length === 0 ? (
        <p className="text-[10px] text-muted-foreground">
          Nenhum template aprovado. Sincronize em Templates Meta.
        </p>
      ) : selectedMissing && !isLoading ? (
        <p className="text-[10px] text-destructive">Este template não está mais na lista de aprovados.</p>
      ) : null}

      {value?.name && (
        <p className="text-xs whitespace-pre-wrap rounded border bg-muted/50 p-2">
          {findComponent(components, "BODY")?.text || value.name}
        </p>
      )}

      {mediaFormat && (
        <TemplateHeaderMediaField
          format={mediaFormat}
          value={value?.params?.["{{header_media}}"] || ""}
          onChange={(url) => setParam("{{header_media}}", url)}
        />
      )}

      {params.map((p) => (
        <div key={p.key} className="space-y-1">
          <Label className="text-[10px] text-muted-foreground">{p.label}</Label>
          <Input
            className="h-7 text-xs"
            placeholder="Ex.: {primeiro_nome}"
            value={value?.params?.[p.key] || ""}
            onChange={(e) => setParam(p.key, e.target.value)}
          />
        </div>
      ))}
      {isWelcomeTemplateIncomplete(value) && (
        <p className="text-[10px] text-destructive">Preencha todos os campos do template para salvar.</p>
      )}
    </div>
  );
}
