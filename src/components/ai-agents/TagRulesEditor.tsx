import { useEffect, useState } from 'react';
import { Plus, Tag, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import type { TagRule } from '@/hooks/use-ai-agents';

const MAX_RULES = 30;

const EXAMPLES: TagRule[] = [
  { tag: 'Interessado', when: 'O cliente pediu preço, prazo ou proposta' },
  { tag: 'Sem interesse', when: 'O cliente disse que não quer ou pediu para não receber mais mensagens' },
  { tag: 'Reclamação', when: 'O cliente reclamou de atraso, erro ou mau atendimento' },
];

/** Mensagem de erro, ou null se dá para salvar */
export const tagRulesError = (rules: TagRule[]): string | null => {
  const names = rules.map((r) => r.tag.trim().toLowerCase());
  const missing = rules.findIndex((r) => !r.tag.trim() || !r.when.trim());
  if (missing >= 0) return `Regra de tag ${missing + 1}: preencha a tag e quando aplicar`;
  const repeated = names.findIndex((n, i) => names.indexOf(n) !== i);
  return repeated >= 0 ? `A tag "${rules[repeated].tag}" está em duas regras. Junte em uma só.` : null;
};

interface Props {
  rules: TagRule[];
  onChange: (rules: TagRule[]) => void;
}

export function TagRulesEditor({ rules, onChange }: Props) {
  const [existing, setExisting] = useState<string[]>([]);

  useEffect(() => {
    api<Array<{ name: string }>>('/api/chat/tags')
      .then((tags) => setExisting(tags.map((t) => t.name)))
      .catch(() => setExisting([]));
  }, []);

  const update = (index: number, patch: Partial<TagRule>) =>
    onChange(rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));
  const isNew = (name: string) => !!name.trim() && !existing.some((t) => t.trim().toLowerCase() === name.trim().toLowerCase());

  return (
    <div className="mt-4 space-y-3 border-t pt-4">
      <div className="flex items-center gap-2">
        <Tag className="h-4 w-4 text-primary" />
        <h4 className="font-medium text-sm">Tags automáticas</h4>
      </div>
      <p className="text-xs text-muted-foreground">
        A IA coloca a tag na conversa quando a regra acontecer e tira se deixar de valer. Se a tag ainda não existir, ela é criada.
      </p>

      <datalist id="agent-tag-names">
        {existing.map((name) => <option key={name} value={name} />)}
      </datalist>

      {rules.map((rule, index) => (
        <div key={index} className="flex gap-2 items-start p-3 rounded-lg border">
          <div className="flex-1 min-w-0 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div className="space-y-1">
              <Input
                aria-label={`Tag da regra ${index + 1}`}
                list="agent-tag-names"
                maxLength={100}
                placeholder="Tag (ex: Interessado)"
                value={rule.tag}
                onChange={(e) => update(index, { tag: e.target.value })}
                className="h-9 text-sm"
              />
              {isNew(rule.tag) && <p className="text-xs text-muted-foreground">Tag nova: será criada no primeiro uso</p>}
            </div>
            <Textarea
              aria-label={`Quando aplicar a regra ${index + 1}`}
              maxLength={500}
              rows={2}
              placeholder="Quando aplicar (ex: o cliente pediu preço ou proposta)"
              value={rule.when}
              onChange={(e) => update(index, { when: e.target.value })}
              className="min-h-9 text-sm"
            />
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0"
            aria-label={`Remover regra ${rule.tag || index + 1}`}
            onClick={() => onChange(rules.filter((_, i) => i !== index))}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ))}

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={rules.length >= MAX_RULES} onClick={() => onChange([...rules, { tag: '', when: '' }])}>
          <Plus className="h-4 w-4 mr-2" />
          Adicionar regra
        </Button>
        {rules.length === 0 && (
          <Button variant="ghost" size="sm" onClick={() => onChange(EXAMPLES)}>Usar exemplos</Button>
        )}
      </div>
    </div>
  );
}
