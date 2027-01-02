import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertCircle, Building2, Check, CheckCircle2, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { normalizeCnpj } from "@/lib/cnpj";
import { readSpreadsheet } from "@/lib/read-spreadsheet";
import { segmentKey } from "@/lib/segment-match";
import { useAuth } from "@/contexts/AuthContext";
import { useProspects } from "@/hooks/use-prospects";
import { useCarteiras } from "@/hooks/use-carteira";
import { useCRMSegments } from "@/hooks/use-crm-config";
import { CompanyImportSegments, SegmentRow, buildSegmentRows, isSegmentRowPending } from "./CompanyImportSegments";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Carteira sugerida (a que está aberta na tela) */
  carteiraId?: string;
}

type Step = "upload" | "mapping" | "segments" | "review" | "importing";
type OnExisting = "update" | "overwrite" | "keep";
type ExistingCompany = { cnpj: string; id: string; name: string; city: string | null; segment_name: string | null };
type Totals = { done: number; created: number; duplicates: number; newCompanies: number; updatedCompanies: number };

const IGNORE = "__ignore__";
const NEW_FIELD = "__new__";
const BATCH = 500;
const ZERO: Totals = { done: 0, created: 0, duplicates: 0, newCompanies: 0, updatedCompanies: 0 };
const fmt = (n: number) => n.toLocaleString("pt-BR");
const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

/** Campos do sistema e os nomes de coluna que cada um reconhece (o primeiro é o preferido) */
const FIELDS: { key: string; label: string; aliases: string[]; /** Só com o nome igualzinho */ exact?: string[] }[] = [
  { key: "name", label: "Nome do contato", aliases: ["nome", "nome do contato", "contato", "nome completo", "cliente", "nome do cliente", "name", "responsavel"] },
  { key: "phone", label: "Telefone", aliases: ["telefone", "whatsapp", "celular", "fone", "phone", "mobile", "tel", "numero"] },
  { key: "company_name", label: "Empresa", aliases: ["empresa", "nome da empresa", "nome fantasia", "razao social", "fantasia", "company"] },
  { key: "cnpj", label: "CNPJ", aliases: ["cnpj", "cpf/cnpj", "cnpj/cpf", "documento"] },
  { key: "internal_code", label: "Código interno", exact: ["codigo", "cod", "cod."], aliases: ["codigo interno", "cod interno", "cod. interno", "codigo do cliente", "cod cliente", "cod. cliente"] },
  { key: "segment", label: "Segmento", aliases: ["segmento", "categoria", "setor", "ramo", "ramo de atividade", "nicho", "area de atuacao", "segment"] },
  { key: "email", label: "E-mail", aliases: ["email", "e-mail", "correio eletronico", "mail"] },
  { key: "source", label: "Origem", aliases: ["origem", "fonte", "canal", "campanha", "source"] },
  { key: "city", label: "Cidade", aliases: ["cidade", "municipio", "city"] },
  { key: "state", label: "Estado", aliases: ["estado", "uf", "state"] },
  { key: "address", label: "Endereço", aliases: ["endereco", "logradouro", "rua", "avenida", "address"] },
  { key: "zip_code", label: "CEP", aliases: ["cep", "codigo postal", "zip"] },
  { key: "is_company", label: "É empresa (sim ou não)", aliases: ["e empresa", "pessoa juridica", "pj"] },
];
const FIELD_KEYS = new Set(FIELDS.map((f) => f.key));

const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
const fieldKeyOf = (label: string) => {
  const key = plain(label).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "campo";
  return FIELD_KEYS.has(key) ? `campo_${key}` : key;
};

/** Nome igual vale mais que "começa com", que vale mais que "contém"; cada campo e cada coluna só uma vez */
function detectColumns(headers: string[], custom: { field_key: string; field_label: string }[]) {
  const options: { col: number; field: string; score: number }[] = [];
  headers.forEach((header, col) => {
    const h = plain(header);
    if (!h) return;
    for (const f of FIELDS) {
      if (f.exact?.includes(h)) options.push({ col, field: f.key, score: 260 });
      f.aliases.forEach((alias, i) => {
        const score = h === alias ? 300 : h.startsWith(`${alias} `) ? 200 : alias.length >= 4 && h.includes(alias) ? 100 : 0;
        if (score) options.push({ col, field: f.key, score: score - i });
      });
    }
    const own = custom.find((f) => plain(f.field_label) === h || f.field_key === fieldKeyOf(header));
    if (own) options.push({ col, field: own.field_key, score: 250 });
  });
  const targets = headers.map(() => IGNORE);
  const used = new Set<string>();
  for (const o of options.sort((a, b) => b.score - a.score)) {
    if (targets[o.col] !== IGNORE || used.has(o.field)) continue;
    targets[o.col] = o.field;
    used.add(o.field);
  }
  return targets;
}

function normalizePhone(value: string) {
  const digits = value.replace(/\D/g, "").replace(/^0+/, "");
  return digits && digits.length <= 11 ? `55${digits}` : digits;
}

export default function ProspectImportDialog({ open, onOpenChange, carteiraId }: Props) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const canCreateSegments = !!user?.is_superadmin || ["owner", "admin", "manager"].includes(user?.role || "");
  const { data: carteirasData } = useCarteiras();
  const carteiras = useMemo(() => carteirasData?.carteiras || [], [carteirasData]);
  const { data: segments = [] } = useCRMSegments();
  const { customFields } = useProspects();

  const [step, setStep] = useState<Step>("upload");
  const [targetCarteira, setTargetCarteira] = useState("");
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  /** Destino de cada coluna, na mesma ordem de headers */
  const [targets, setTargets] = useState<string[]>([]);
  /** Segmento para quem não traz um na planilha */
  const [defaultSegment, setDefaultSegment] = useState("");
  const [segmentRows, setSegmentRows] = useState<SegmentRow[]>([]);
  const [checking, setChecking] = useState(false);
  const [existing, setExisting] = useState<ExistingCompany[]>([]);
  const [onExisting, setOnExisting] = useState<OnExisting>("update");
  const [totals, setTotals] = useState<Totals>(ZERO);
  const [status, setStatus] = useState<"running" | "error" | "done">("running");
  const [errorText, setErrorText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) setTargetCarteira((c) => c || carteiraId || carteiras.find((x) => x.is_default)?.id || "");
  }, [open, carteiraId, carteiras]);

  const reset = () => {
    setStep("upload"); setTargetCarteira(""); setFileName(""); setHeaders([]); setRows([]); setTargets([]);
    setDefaultSegment(""); setSegmentRows([]); setExisting([]); setOnExisting("update"); setTotals(ZERO); setErrorText("");
  };
  const busy = step === "importing" && status === "running";
  const close = () => {
    if (busy) return toast.info("Espere a importação terminar");
    onOpenChange(false);
    reset();
  };

  const openFile = async (file?: File) => {
    if (!file) return;
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return toast.error("Envie um arquivo .xlsx, .xls ou .csv");
    setReading(true);
    try {
      const sheet = await readSpreadsheet(file);
      if (!sheet.rows.length) return toast.error("Arquivo vazio ou sem dados");
      setFileName(file.name);
      setHeaders(sheet.headers);
      setRows(sheet.rows);
      setTargets(detectColumns(sheet.headers, customFields));
      setSegmentRows([]);
      setStep("mapping");
    } catch (e) {
      console.error("Error parsing file:", e);
      toast.error("Não foi possível ler o arquivo");
    } finally {
      setReading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const colOf = (field: string) => targets.indexOf(field);
  const setTarget = (col: number, target: string) => setTargets((prev) => prev.map((t, i) => (i === col ? target : t)));
  const hasName = colOf("name") >= 0 || colOf("company_name") >= 0;
  const hasPhone = colOf("phone") >= 0;

  /** Linhas prontas, sem os segmentos escolhidos na etapa seguinte */
  const contacts = useMemo(() => {
    const at = (r: string[], field: string) => { const i = targets.indexOf(field); return i >= 0 ? (r[i] || "").trim() : ""; };
    const newKeys = new Map<number, string>();
    headers.forEach((h, i) => {
      if (targets[i] !== NEW_FIELD) return;
      const base = fieldKeyOf(h);
      let key = base;
      for (let n = 2; [...newKeys.values()].includes(key); n++) key = `${base}_${n}`;
      newKeys.set(i, key);
    });
    const list = rows.map((r) => {
      const c: Record<string, string> = {};
      targets.forEach((t, i) => {
        const value = (r[i] || "").trim();
        if (!value || t === IGNORE || t === "segment") return;
        c[t === NEW_FIELD ? newKeys.get(i)! : t] = value;
      });
      c.phone = normalizePhone(at(r, "phone"));
      c.name = at(r, "name") || at(r, "company_name");
      return { data: c, segment: at(r, "segment"), cnpj: normalizeCnpj(at(r, "cnpj")), rawCnpj: at(r, "cnpj") };
    }).filter((c) => c.data.name && c.data.phone.length >= 10);
    return {
      list,
      createFields: [...newKeys].map(([i, field_key]) => ({ field_key, field_label: headers[i] })),
    };
  }, [rows, headers, targets]);

  const cnpjs = useMemo(() => new Map(contacts.list.filter((c) => c.cnpj).map((c) => [c.cnpj, c.data.company_name || c.data.name])), [contacts]);
  const badCnpj = contacts.list.filter((c) => c.rawCnpj && !c.cnpj).length;
  const newCompanies = cnpjs.size - existing.length;

  const goReview = async () => {
    setChecking(true);
    try {
      const all = [...cnpjs.keys()];
      const found: ExistingCompany[] = [];
      for (let i = 0; i < all.length; i += 5000) {
        const r = await api<{ existing: ExistingCompany[] }>("/api/crm/companies/check-cnpj", { method: "POST", body: { cnpjs: all.slice(i, i + 5000) } });
        found.push(...r.existing);
      }
      setExisting(found);
      setStep("review");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível conferir os CNPJs");
    } finally {
      setChecking(false);
    }
  };

  const afterMapping = () => {
    const previous = new Map(segmentRows.map((r) => [r.key, r]));
    const next = buildSegmentRows(contacts.list.map((c) => c.segment), segments).map((row) => {
      const p = previous.get(row.key);
      return p ? { ...row, choice: p.choice, segmentId: p.segmentId, newName: p.newName } : row;
    });
    setSegmentRows(next);
    if (next.length) setStep("segments");
    else goReview();
  };

  const payload = useRef<Record<string, unknown>[]>([]);
  const send = async (from: number, start: Totals) => {
    setStep("importing");
    setStatus("running");
    let sum = start;
    try {
      for (let i = from; i < payload.current.length; i += BATCH) {
        const batch = payload.current.slice(i, i + BATCH);
        const r = await api<{ created: number; duplicates: number; companies: { imported: number; updated: number } | null }>("/api/crm/prospects/bulk", {
          method: "POST",
          body: {
            prospects: batch, carteira_id: targetCarteira || undefined, create_companies: true, existing_companies: onExisting,
            createFields: i === 0 && contacts.createFields.length ? contacts.createFields : undefined,
            more: i + BATCH < payload.current.length,
          },
        });
        sum = {
          done: i + batch.length,
          created: sum.created + r.created, duplicates: sum.duplicates + r.duplicates,
          newCompanies: sum.newCompanies + (r.companies?.imported || 0), updatedCompanies: sum.updatedCompanies + (r.companies?.updated || 0),
        };
        setTotals(sum);
      }
      setStatus("done");
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : "Erro ao importar");
      setStatus("error");
    }
    for (const key of ["crm-prospects", "carteira", "crm-prospect-fields", "crm-companies", "crm-segments"]) qc.invalidateQueries({ queryKey: [key] });
  };

  const startImport = () => {
    const bySegment = new Map(segmentRows.map((r) => [r.key, r]));
    const seen = new Set<string>();
    payload.current = contacts.list.map((c) => {
      const row = bySegment.get(segmentKey(c.segment));
      // A mesma empresa em várias linhas: vale a primeira
      const first = !!c.cnpj && !seen.has(c.cnpj);
      if (first) seen.add(c.cnpj);
      return {
        ...c.data,
        ...(c.cnpj ? { cnpj: c.cnpj, new_company: first } : {}),
        segment_id: row?.choice === "link" ? row.segmentId : !row && defaultSegment ? defaultSegment : undefined,
        segment_name: row?.choice === "create" ? row.newName.trim() : undefined,
      };
    });
    setTotals(ZERO);
    send(0, ZERO);
  };

  const steps: Step[] = colOf("segment") >= 0 && (step === "mapping" || segmentRows.length) ? ["mapping", "segments", "review"] : ["mapping", "review"];
  const TITLE: Record<Step, string> = {
    upload: "Importar contatos", mapping: "Ligar as colunas", segments: "Segmentos da planilha", review: "Conferir e importar", importing: "Importando",
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="flex max-h-[92dvh] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-0 overflow-hidden rounded-lg p-0">
        <div className="shrink-0 border-b px-4 py-3 pr-12">
          <DialogTitle className="text-base">{TITLE[step]}</DialogTitle>
          <DialogDescription className="truncate text-xs">
            {step === "upload" ? "Planilha .xlsx, .xls ou .csv"
              : `${fileName} · ${plural(rows.length, "linha", "linhas")}${steps.includes(step) ? ` · passo ${steps.indexOf(step) + 1} de ${steps.length}` : ""}`}
          </DialogDescription>
        </div>

        <div className={cn("min-h-0 flex-1 p-4", step === "segments" ? "flex flex-col overflow-hidden" : "overflow-y-auto overscroll-contain")} data-testid="import-body">
          {step === "upload" && (
            <div className="space-y-4">
              <button
                type="button" disabled={reading} onClick={() => inputRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); openFile(e.dataTransfer.files[0]); }}
                className={cn("w-full rounded-lg border-2 border-dashed p-8 text-center transition-colors hover:border-primary", dragging && "border-primary bg-primary/5")}
              >
                {reading ? <Loader2 className="mx-auto mb-3 h-10 w-10 animate-spin text-primary" /> : <FileSpreadsheet className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />}
                <span className="block font-medium">{reading ? "Lendo a planilha..." : "Arraste ou clique para escolher"}</span>
              </button>
              <input ref={inputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => openFile(e.target.files?.[0])} />
              <ul className="list-inside list-disc space-y-1 text-sm text-muted-foreground">
                <li>A planilha precisa ter nome e telefone.</li>
                <li>Com CNPJ, a empresa também é cadastrada no CRM.</li>
              </ul>
            </div>
          )}

          {step === "mapping" && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                {carteiras.length > 1 && (
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="imp-carteira" className="text-xs">Entrar na carteira</Label>
                    <Select value={targetCarteira} onValueChange={setTargetCarteira}>
                      <SelectTrigger id="imp-carteira"><SelectValue placeholder="Escolha a carteira" /></SelectTrigger>
                      <SelectContent>{carteiras.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                )}
                <div className="min-w-0 space-y-1">
                  <Label htmlFor="imp-segmento" className="text-xs">{colOf("segment") >= 0 ? "Segmento das linhas em branco" : "Segmento de todos"}</Label>
                  <Select value={defaultSegment || IGNORE} onValueChange={(v) => setDefaultSegment(v === IGNORE ? "" : v)}>
                    <SelectTrigger id="imp-segmento"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={IGNORE}>Sem segmento</SelectItem>
                      {segments.filter((s) => s.is_active !== false).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="divide-y rounded-lg border">
                {headers.map((header, i) => {
                  if (!header) return null;
                  const target = targets[i];
                  const sample = rows.find((r) => r[i])?.[i];
                  const free = (key: string) => target === key || !targets.includes(key);
                  return (
                    <div key={i} data-testid="map-row" className="grid gap-1.5 p-2.5 sm:grid-cols-2 sm:items-center sm:gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium" title={header}>{header}</p>
                        <p className="truncate text-xs text-muted-foreground" title={sample}>{sample ? `Ex: ${sample}` : "Coluna vazia"}</p>
                      </div>
                      <Select value={target} onValueChange={(v) => setTarget(i, v)}>
                        <SelectTrigger aria-label={`Campo da coluna ${header}`} className={cn("h-9 min-w-0", target === IGNORE && "text-muted-foreground")}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value={IGNORE}>Não importar</SelectItem>
                          <SelectItem value={NEW_FIELD}>Guardar como campo extra</SelectItem>
                          {FIELDS.filter((f) => free(f.key)).map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}
                          {customFields.filter((f) => !FIELD_KEYS.has(f.field_key) && free(f.field_key)).map((f) => <SelectItem key={f.field_key} value={f.field_key}>{f.field_label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {step === "segments" && (
            <CompanyImportSegments rows={segmentRows} segments={segments} canCreate={canCreateSegments} onChange={setSegmentRows} />
          )}

          {step === "review" && (
            <div className="space-y-4 text-sm">
              <ul className="space-y-1.5">
                <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />{plural(contacts.list.length, "contato entra", "contatos entram")} na carteira. Quem já está nela não repete.</li>
                {newCompanies > 0 && <li className="flex gap-2"><Building2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />{plural(newCompanies, "empresa nova será cadastrada", "empresas novas serão cadastradas")} no CRM pelo CNPJ.</li>}
                {rows.length > contacts.list.length && <li className="flex gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />{plural(rows.length - contacts.list.length, "linha fica de fora", "linhas ficam de fora")}: sem nome ou sem telefone válido.</li>}
                {badCnpj > 0 && <li className="flex gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />{plural(badCnpj, "CNPJ inválido", "CNPJs inválidos")}: entra só o contato, sem criar empresa.</li>}
              </ul>

              {existing.length > 0 && (
                <div className="space-y-3 rounded-lg border border-amber-300 p-3 dark:border-amber-800">
                  <p className="font-medium">{plural(existing.length, "CNPJ já tem empresa cadastrada", "CNPJs já têm empresa cadastrada")}. Quer atualizar?</p>
                  <ul className="max-h-40 divide-y overflow-y-auto rounded-md border">
                    {existing.slice(0, 200).map((c) => (
                      <li key={c.id} className="px-2.5 py-1.5">
                        <p className="truncate font-medium">{c.name}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {c.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")} · {c.segment_name || "sem segmento"}
                          {segmentKey(cnpjs.get(c.cnpj) || "") !== segmentKey(c.name) ? ` · na planilha: ${cnpjs.get(c.cnpj)}` : ""}
                        </p>
                      </li>
                    ))}
                    {existing.length > 200 && <li className="px-2.5 py-1.5 text-xs text-muted-foreground">e mais {fmt(existing.length - 200)}</li>}
                  </ul>
                  <div className="space-y-1.5" role="radiogroup" aria-label="Empresas que já existem">
                    {([
                      ["update", "Completar só o que falta", "Preenche os campos vazios e não troca nada."],
                      ["overwrite", "Atualizar com a planilha", "Troca nome, telefone, segmento e o que mais vier preenchido."],
                      ["keep", "Não mexer na empresa", "Só liga o contato a ela."],
                    ] as const).map(([v, label, hint]) => (
                      <button key={v} type="button" role="radio" aria-checked={onExisting === v} onClick={() => setOnExisting(v)}
                        className={cn("flex w-full items-start gap-2.5 rounded-md border p-2.5 text-left", onExisting === v ? "border-primary bg-primary/5" : "hover:bg-muted/50")}>
                        <span className={cn("mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border", onExisting === v && "border-primary")}>
                          {onExisting === v && <span className="h-2 w-2 rounded-full bg-primary" />}
                        </span>
                        <span><span className="block font-medium">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {step === "importing" && (
            <div className="space-y-4 py-4 text-center">
              {status === "done" ? <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" /> : status === "error" ? <AlertCircle className="mx-auto h-10 w-10 text-destructive" /> : <Loader2 className="mx-auto h-10 w-10 animate-spin text-primary" />}
              <p className="font-medium">
                {status === "done" ? "Importação concluída" : status === "error" ? `Parou: ${errorText}` : `${fmt(totals.done)} de ${fmt(payload.current.length)}`}
              </p>
              {status !== "done" && <Progress value={payload.current.length ? (totals.done / payload.current.length) * 100 : 0} />}
              <ul className="space-y-1 text-sm text-muted-foreground">
                <li>{plural(totals.created, "contato novo", "contatos novos")}</li>
                {totals.duplicates > 0 && <li>{plural(totals.duplicates, "já estava", "já estavam")} na carteira</li>}
                {totals.newCompanies > 0 && <li>{plural(totals.newCompanies, "empresa cadastrada", "empresas cadastradas")}</li>}
                {totals.updatedCompanies > 0 && <li>{plural(totals.updatedCompanies, "empresa atualizada", "empresas atualizadas")}</li>}
              </ul>
              {status === "error" && <p className="text-xs text-muted-foreground">O que já entrou está salvo. Continue de onde parou.</p>}
            </div>
          )}
        </div>

        {step !== "upload" && (
          <div className="shrink-0 space-y-2 border-t px-4 py-3">
            {step === "mapping" && (!hasName || !hasPhone) && (
              <p className="flex items-center gap-1.5 text-xs text-destructive">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />Falta indicar a coluna de {[!hasName && "nome (ou empresa)", !hasPhone && "telefone"].filter(Boolean).join(" e de ")}.
              </p>
            )}
            {step === "mapping" && hasName && hasPhone && (
              <p className="text-xs text-muted-foreground">{fmt(contacts.list.length)} de {plural(rows.length, "linha pronta", "linhas prontas")} para importar.</p>
            )}
            <div className="flex justify-between gap-2">
              {step === "importing" ? (
                <>
                  <span />
                  {status === "error" && <Button onClick={() => send(totals.done, totals)}>Continuar</Button>}
                  {status !== "error" && <Button onClick={close} disabled={busy}>Fechar</Button>}
                </>
              ) : (
                <>
                  <Button variant="outline" disabled={checking}
                    onClick={() => (step === "mapping" ? reset() : setStep(step === "review" && segmentRows.length ? "segments" : "mapping"))}>
                    Voltar
                  </Button>
                  {step === "review" ? (
                    <Button onClick={startImport}><Upload className="mr-2 h-4 w-4" />Importar {fmt(contacts.list.length)}</Button>
                  ) : (
                    <Button
                      onClick={step === "mapping" ? afterMapping : goReview}
                      disabled={checking || !hasName || !hasPhone || !contacts.list.length || (step === "segments" && segmentRows.some(isSegmentRowPending))}
                    >
                      {checking && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Continuar
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
