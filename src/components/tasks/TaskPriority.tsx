import { cn } from "@/lib/utils";

/** Da mais importante para a menos importante */
export const TASK_PRIORITIES = [
  { value: "urgent", label: "Urgente", hint: "Começar por esta", dot: "bg-red-500", badge: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300" },
  { value: "high", label: "Alta", hint: "Logo depois das urgentes", dot: "bg-orange-500", badge: "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300" },
  { value: "medium", label: "Média", hint: "Na ordem normal", dot: "bg-yellow-500", badge: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300" },
  { value: "low", label: "Baixa", hint: "Pode esperar", dot: "bg-slate-400", badge: "bg-muted text-muted-foreground" },
] as const;

export function TaskPriorityBadge({ priority, className }: { priority: string | null | undefined; className?: string }) {
  const p = TASK_PRIORITIES.find((x) => x.value === priority);
  if (!p) return null;
  return (
    <span className={cn("inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold", p.badge, className)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", p.dot)} />Prioridade {p.label.toLowerCase()}
    </span>
  );
}

export function TaskPriorityPicker({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const current = TASK_PRIORITIES.find((p) => p.value === value);
  return (
    <div className="space-y-2" role="group" aria-label="Prioridade">
      <p className="text-sm font-medium leading-none">Prioridade</p>
      <div className="flex flex-wrap gap-2">
        {TASK_PRIORITIES.map((p) => (
          <button
            key={p.value} type="button" disabled={disabled} aria-pressed={value === p.value} onClick={() => onChange(p.value)}
            className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition disabled:opacity-60",
              value === p.value ? cn("border-current", p.badge) : "hover:bg-muted")}
          >
            <span className={cn("h-2 w-2 rounded-full", p.dot)} />{p.label}
          </button>
        ))}
      </div>
      {current && <p className="text-xs text-muted-foreground">{current.hint}</p>}
    </div>
  );
}
