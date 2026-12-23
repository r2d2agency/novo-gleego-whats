import { ClipboardList, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { RequiredField, RequiredRules } from '@/hooks/use-ai-agents';

const TYPES: Array<{ value: NonNullable<RequiredField['type']>; label: string }> = [
  { value: 'text', label: 'Texto livre' },
  { value: 'phone', label: 'Telefone' },
  { value: 'email', label: 'E-mail' },
  { value: 'document', label: 'CPF ou CNPJ' },
  { value: 'number', label: 'Número' },
  { value: 'date', label: 'Data' },
  { value: 'options', label: 'Escolha entre opções' },
];

interface Props {
  fields: RequiredField[];
  rules: RequiredRules;
  onFieldsChange: (fields: RequiredField[]) => void;
  onRulesChange: (rules: RequiredRules) => void;
}

export function RequiredFieldsEditor({ fields, rules, onFieldsChange, onRulesChange }: Props) {
  const update = (index: number, patch: Partial<RequiredField>) =>
    onFieldsChange(fields.map((field, i) => (i === index ? { ...field, ...patch } : field)));

  return (
    <div className="border-t pt-4 space-y-4">
      <div className="flex items-center gap-2">
        <ClipboardList className="h-4 w-4 text-primary" />
        <h4 className="font-medium text-sm">Campos obrigatórios</h4>
      </div>
      <p className="text-xs text-muted-foreground">
        O que a IA precisa perguntar ao cliente. Enquanto faltar algum, o sistema não deixa ela transferir.
      </p>

      {fields.map((field, index) => (
        <div key={index} className="flex gap-2 items-start p-3 rounded-lg border">
          <div className="flex-1 min-w-0 grid gap-2 sm:grid-cols-2">
            <Input
              aria-label="Nome do campo"
              placeholder="Campo (ex: CPF)"
              value={field.name}
              onChange={(e) => update(index, { name: e.target.value })}
              className="h-9 text-sm"
            />
            <Input
              aria-label="Pergunta"
              placeholder="Pergunta (ex: Qual o seu CPF?)"
              value={field.question}
              onChange={(e) => update(index, { question: e.target.value })}
              className="h-9 text-sm"
            />
            <Select value={field.type || 'text'} onValueChange={(v) => update(index, { type: v as RequiredField['type'] })}>
              <SelectTrigger className="h-9 text-sm" aria-label="Tipo de resposta"><SelectValue /></SelectTrigger>
              <SelectContent>
                {TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={field.before || 'transfer'} onValueChange={(v) => update(index, { before: v as RequiredField['before'] })}>
              <SelectTrigger className="h-9 text-sm" aria-label="Quando é exigido"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="transfer">Antes de transferir</SelectItem>
                <SelectItem value="advance">Antes de avançar (negociação, agenda)</SelectItem>
              </SelectContent>
            </Select>
            {field.type === 'options' && (
              <Input
                aria-label="Opções"
                placeholder="Opções separadas por vírgula (ex: Compra, Suporte)"
                defaultValue={(field.options || []).join(', ')}
                onChange={(e) => update(index, { options: e.target.value.split(',').map((o) => o.trim()).filter(Boolean) })}
                className="h-9 text-sm sm:col-span-2"
              />
            )}
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0"
            aria-label={`Remover campo ${field.name}`}
            onClick={() => onFieldsChange(fields.filter((_, i) => i !== index))}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ))}

      <Button
        variant="outline"
        size="sm"
        onClick={() => onFieldsChange([...fields, { name: '', question: '', type: 'text', before: 'transfer' }])}
      >
        <Plus className="h-4 w-4 mr-2" />
        Adicionar campo
      </Button>

      {fields.length > 0 && (
        <div className="grid gap-2">
          <Label>Se o cliente não quiser informar</Label>
          <Select
            value={String(rules.max_attempts ?? 3)}
            onValueChange={(v) => onRulesChange({ ...rules, max_attempts: Number(v) })}
          >
            <SelectTrigger aria-label="Se o cliente não quiser informar"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="2">Transfere mesmo assim na 2ª tentativa</SelectItem>
              <SelectItem value="3">Transfere mesmo assim na 3ª tentativa</SelectItem>
              <SelectItem value="5">Transfere mesmo assim na 5ª tentativa</SelectItem>
              <SelectItem value="0">Nunca transfere sem os dados</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {rules.max_attempts === 0
              ? 'Cuidado: quem não informar fica só com a IA. Um atendente ainda pode assumir pelo chat.'
              : 'O atendente recebe o que foi coletado e o que ficou faltando nas anotações da conversa.'}
          </p>
        </div>
      )}
    </div>
  );
}
