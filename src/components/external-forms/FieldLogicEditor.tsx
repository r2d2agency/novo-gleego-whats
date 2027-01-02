import { GitBranch, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { FieldLogic, FieldRule, FormEnding, FormField } from "@/hooks/use-external-forms";
import { OPS, fieldOptions, isChoice, logicOf, needsValue } from "@/lib/form-logic";

const newRule = (source: FormField): FieldRule => ({
  field_key: source.field_key,
  op: isChoice(source) ? "eq" : "filled",
  value: isChoice(source) ? fieldOptions(source)[0] : "",
});

/** "[pergunta] [é / não é] [resposta]" */
function RuleRow({ rule, sources, name, onChange }: {
  rule: FieldRule;
  sources: FormField[];
  name: string;
  onChange: (patch: Partial<FieldRule>) => void;
}) {
  const source = sources.find((f) => f.field_key === rule.field_key);
  const options = source && isChoice(source) ? fieldOptions(source) : [];
  return (
    <div className="flex-1 min-w-0 grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.3fr)]">
      <Select
        value={source ? rule.field_key : ""}
        onValueChange={(key) => onChange(newRule(sources.find((f) => f.field_key === key)!))}
      >
        <SelectTrigger className="h-9 text-sm" aria-label={`${name}: pergunta`}><SelectValue placeholder="Escolha a pergunta" /></SelectTrigger>
        <SelectContent>
          {sources.map((f) => <SelectItem key={f.field_key} value={f.field_key}>{f.field_label || "Sem título"}</SelectItem>)}
        </SelectContent>
      </Select>
      <Select value={rule.op} onValueChange={(op) => onChange({ op: op as FieldRule["op"] })}>
        <SelectTrigger className="h-9 text-sm" aria-label={`${name}: comparação`}><SelectValue /></SelectTrigger>
        <SelectContent>
          {OPS.map((op) => <SelectItem key={op.value} value={op.value}>{op.label}</SelectItem>)}
        </SelectContent>
      </Select>
      {needsValue(rule.op) && (options.length > 0 && rule.op !== "contains" ? (
        <Select value={options.includes(rule.value) ? rule.value : ""} onValueChange={(value) => onChange({ value })}>
          <SelectTrigger className="h-9 text-sm" aria-label={`${name}: resposta`}><SelectValue placeholder="Resposta" /></SelectTrigger>
          <SelectContent>
            {options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
          </SelectContent>
        </Select>
      ) : (
        <Input
          aria-label={`${name}: resposta`}
          className="h-9 text-sm"
          placeholder="Resposta"
          value={rule.value}
          onChange={(e) => onChange({ value: e.target.value })}
        />
      ))}
    </div>
  );
}

interface FieldLogicEditorProps {
  fields: FormField[];
  index: number;
  onChange: (logic: FieldLogic) => void;
  /** Cria uma pergunta que só aparece com esta resposta */
  onAddPath: (answer: string) => void;
}

export function FieldLogicEditor({ fields, index, onChange, onAddPath }: FieldLogicEditorProps) {
  const field = fields[index];
  const logic = logicOf(field);
  // As que vêm depois também entram se já estiverem em uso, para o erro de ordem fazer sentido na tela
  const before = fields.filter((f, i) => i < index || (i > index && logic.rules.some((r) => r.field_key === f.field_key)));
  const setRules = (rules: FieldRule[]) => onChange({ ...logic, rules });
  const conditional = logic.rules.length > 0;

  return (
    <div className="space-y-3 rounded-md bg-muted/40 p-3">
      {isChoice(field) && (
        <div className="space-y-2">
          <Label className="text-xs flex items-center gap-1.5"><GitBranch className="h-3.5 w-3.5 text-primary" /> Caminho de cada resposta</Label>
          {fieldOptions(field).map((option) => {
            const finishes = logic.finish_on.includes(option);
            return (
              <div key={option} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="text-sm font-medium min-w-16 break-words">{option}</span>
                <Button type="button" variant="outline" size="sm" className="h-8 text-xs" disabled={finishes} onClick={() => onAddPath(option)}>
                  <Plus className="h-3.5 w-3.5 mr-1" /> Pergunta só para "{option}"
                </Button>
                <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                  <Checkbox
                    checked={finishes}
                    onCheckedChange={(checked) => onChange({
                      ...logic,
                      finish_on: checked ? [...logic.finish_on, option] : logic.finish_on.filter((v) => v !== option),
                    })}
                  />
                  Encerrar aqui
                </label>
              </div>
            );
          })}
        </div>
      )}

      {before.length > 0 && (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
            <Label className="text-xs">Quando mostrar</Label>
            <Select
              value={conditional ? "if" : "always"}
              onValueChange={(v) => setRules(v === "if" ? [newRule([...before].reverse().find(isChoice) || before[before.length - 1])] : [])}
            >
              <SelectTrigger className="h-9 text-sm sm:max-w-60" aria-label={`Quando mostrar a pergunta ${index + 1}`}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="always">Sempre</SelectItem>
                <SelectItem value="if">Só com uma condição</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {logic.rules.map((rule, i) => (
            <div key={i} className="flex gap-2 items-start">
              <RuleRow
                rule={rule}
                sources={before}
                name={`Condição ${i + 1} da pergunta ${index + 1}`}
                onChange={(patch) => setRules(logic.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)))}
              />
              <Button
                type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label="Remover condição"
                onClick={() => setRules(logic.rules.filter((_, j) => j !== i))}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}

          {conditional && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button" variant="ghost" size="sm" className="h-8 text-xs"
                onClick={() => setRules([...logic.rules, newRule(before[before.length - 1])])}
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Outra condição
              </Button>
              {logic.rules.length > 1 && (
                <Select value={logic.match} onValueChange={(match) => onChange({ ...logic, match: match as FieldLogic["match"] })}>
                  <SelectTrigger className="h-8 w-auto text-xs" aria-label="Como juntar as condições"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todas precisam valer</SelectItem>
                    <SelectItem value="any">Basta uma valer</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface EndingsEditorProps {
  fields: FormField[];
  endings: FormEnding[];
  onChange: (endings: FormEnding[]) => void;
}

/** Mensagem e link finais diferentes conforme a resposta */
export function EndingsEditor({ fields, endings, onChange }: EndingsEditorProps) {
  const update = (index: number, patch: Partial<FormEnding>) =>
    onChange(endings.map((e, i) => (i === index ? { ...e, ...patch } : e)));
  const source = fields.find(isChoice) || fields[0];

  return (
    <div className="grid gap-3 border rounded-lg p-4">
      <div>
        <Label className="text-sm font-medium flex items-center gap-1.5"><GitBranch className="h-4 w-4 text-primary" /> Final diferente por resposta</Label>
        <p className="text-xs text-muted-foreground mt-0.5">
          Quem der a resposta escolhida vê esta mensagem no lugar da padrão. Se mais de um final servir, vale o primeiro.
        </p>
      </div>
      {endings.map((ending, i) => (
        <div key={i} className="flex gap-2 items-start rounded-md bg-muted/40 p-3">
          <div className="flex-1 min-w-0 space-y-2">
            <RuleRow rule={ending} sources={fields} name={`Final ${i + 1}`} onChange={(patch) => update(i, patch)} />
            <Textarea
              aria-label={`Mensagem do final ${i + 1}`}
              className="min-h-[60px] text-sm"
              placeholder="Mensagem para quem deu essa resposta"
              value={ending.message}
              onChange={(e) => update(i, { message: e.target.value })}
            />
            <Input
              aria-label={`Link do final ${i + 1}`}
              className="h-9 text-sm"
              placeholder="Link para abrir depois (vazio = não abre nenhum)"
              value={ending.redirect_url || ""}
              onChange={(e) => update(i, { redirect_url: e.target.value })}
            />
          </div>
          <Button
            type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label={`Remover final ${i + 1}`}
            onClick={() => onChange(endings.filter((_, j) => j !== i))}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ))}
      {source && (
        <Button
          type="button" variant="outline" size="sm" className="justify-self-start"
          onClick={() => onChange([...endings, { ...newRule(source), message: "", redirect_url: "" }])}
        >
          <Plus className="h-4 w-4 mr-1" /> Adicionar final
        </Button>
      )}
    </div>
  );
}
