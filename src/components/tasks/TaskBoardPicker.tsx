import { useState } from "react";
import { Check, ChevronsUpDown, Kanban, LayoutGrid, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TaskBoard } from "@/hooks/use-task-boards";
import { cn } from "@/lib/utils";

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Escolhe o quadro num menu com busca (nome do quadro, cliente ou dono) */
export function TaskBoardPicker({ boards, selectedId, currentUserId, onSelect, onCreate }: {
  boards: TaskBoard[]; selectedId: string | null; currentUserId?: string; onSelect: (id: string) => void; onCreate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = boards.find((b) => b.id === selectedId);

  const owner = (b: TaskBoard) => (!b.is_global && b.created_by !== currentUserId ? b.creator_name?.split(" ")[0] : null);
  const term = plain(search.trim());
  const found = boards.filter((b) => plain(`${b.name} ${b.client_name || ""} ${owner(b) || ""}`).includes(term));
  const groups = [
    { label: "Quadros gerais", list: found.filter((b) => b.is_global) },
    { label: "Quadros pessoais", list: found.filter((b) => !b.is_global) },
  ].filter((g) => g.list.length > 0);

  const toggle = (v: boolean) => { setOpen(v); if (!v) setSearch(""); };
  const icon = (b: TaskBoard) => (b.is_global ? <LayoutGrid className="h-3.5 w-3.5 shrink-0" /> : <Kanban className="h-3.5 w-3.5 shrink-0" />);

  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" role="combobox" aria-expanded={open} aria-label="Escolher quadro" className="w-[220px] min-w-0 shrink justify-start gap-2 sm:w-[300px]">
          {selected && icon(selected)}
          <span className="truncate">{selected?.name || "Escolher quadro"}</span>
          {selected && <Badge variant="secondary" className="ml-auto shrink-0 text-xs">{selected.card_count || 0}</Badge>}
          <ChevronsUpDown className={cn("h-3.5 w-3.5 shrink-0 opacity-50", !selected && "ml-auto")} />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[320px] max-w-[calc(100vw-2rem)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Buscar quadro ou cliente..." value={search} onValueChange={setSearch} />
          <CommandList className="max-h-[min(300px,calc(var(--radix-popover-content-available-height)-6rem))]">
            {groups.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Nenhum quadro encontrado</p>}
            {groups.map((g) => (
              <CommandGroup key={g.label} heading={g.label}>
                {g.list.map((b) => (
                  <CommandItem key={b.id} value={b.id} onSelect={() => { onSelect(b.id); toggle(false); }} className="gap-2">
                    <Check className={cn("h-4 w-4 shrink-0", b.id !== selectedId && "invisible")} />
                    {icon(b)}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{b.name}</span>
                      {(b.client_name || owner(b)) && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {[b.client_name && `Cliente: ${b.client_name}`, owner(b) && `De ${owner(b)}`].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </span>
                    <Badge variant="secondary" className="shrink-0 text-xs">{b.card_count || 0}</Badge>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
          <div className="border-t p-1">
            <Button variant="ghost" size="sm" className="w-full justify-start gap-2" onClick={() => { toggle(false); onCreate(); }}>
              <Plus className="h-4 w-4" />Novo quadro
            </Button>
          </div>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
