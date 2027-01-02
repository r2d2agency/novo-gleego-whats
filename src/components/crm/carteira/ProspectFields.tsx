import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { normalizeCnpj } from "@/lib/cnpj";
import { CarteiraProspect, useCarteiraFields } from "@/hooks/use-carteira";

/** Diz, antes de salvar, a que empresa cadastrada o CNPJ vai ligar o contato */
export function CnpjCompanyHint({ cnpj }: { cnpj: string }) {
  const digits = cnpj.replace(/\D/g, "");
  const key = digits.length === 14 ? normalizeCnpj(digits) : "";
  const { data, isLoading, isError } = useQuery({
    queryKey: ["crm-companies", "check-cnpj", key],
    queryFn: () => api<{ existing: { id: string; name: string }[] }>("/api/crm/companies/check-cnpj", { method: "POST", body: { cnpjs: [key] } }),
    enabled: !!key,
    staleTime: 30000,
  });
  if (!digits) return null;
  if (!key) return <p className="text-xs text-muted-foreground">{digits.length < 14 ? "Digite os 14 números do CNPJ." : "CNPJ inválido. Confira os números."}</p>;
  if (isLoading || isError || !data) return null;
  const company = data.existing[0];
  return company ? (
    <p className="flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
      <Building2 className="h-3.5 w-3.5 shrink-0" />Vai ligar à empresa {company.name}
    </p>
  ) : (
    <p className="text-xs text-muted-foreground">Nenhuma empresa com este CNPJ ainda. Quando ela for cadastrada, o contato se liga sozinho.</p>
  );
}

/** Uma linha "rótulo: valor" que vira campo ao tocar em Alterar */
export function EditableRow({ label, value, shown, placeholder, numeric, saving, onSave, hint }: {
  label: string;
  value?: string | null;
  /** Valor formatado para ler */
  shown?: string | null;
  placeholder?: string;
  numeric?: boolean;
  saving?: boolean;
  onSave: (v: string) => Promise<unknown> | undefined;
  hint?: (v: string) => React.ReactNode;
}) {
  const [input, setInput] = useState<string | null>(null);
  const submit = async () => {
    try {
      await onSave((input || "").trim());
      setInput(null);
    } catch { /* erro já avisado */ }
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
        {input === null ? (
          <>
            <span className="min-w-0 flex-1 break-words">{shown || value || <span className="text-muted-foreground">Não informado</span>}</span>
            <Button size="sm" variant="ghost" className="h-7 text-xs" aria-label={`${value ? "Alterar" : "Informar"} ${label}`} onClick={() => setInput(value || "")}>{value ? "Alterar" : "Informar"}</Button>
          </>
        ) : (
          <>
            <Input className="h-8 min-w-0 flex-1" inputMode={numeric ? "numeric" : undefined} autoFocus aria-label={label} value={input} placeholder={placeholder}
              onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submit(); }} />
            <Button size="sm" className="h-8" disabled={saving} onClick={submit}>Salvar</Button>
            <Button size="sm" variant="ghost" className="h-8 px-2" onClick={() => setInput(null)}>Cancelar</Button>
          </>
        )}
      </div>
      {input !== null && hint?.(input)}
    </div>
  );
}

/** Campos extras do contato (planilha, formulário) com o nome que a pessoa conhece */
export function useExtraFields() {
  const { data: fields = [] } = useCarteiraFields();
  const labels = new Map(fields.map((f) => [f.key, f.label]));
  return (p: Pick<CarteiraProspect, "custom_fields">) =>
    Object.entries(p.custom_fields || {})
      .filter(([, v]) => ["string", "number", "boolean"].includes(typeof v) && String(v).trim())
      .map(([key, v]) => ({ key, label: labels.get(key) || key, value: v === true ? "Sim" : v === false ? "Não" : String(v) }));
}
