import { useState, useEffect, useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { GitBranch, Loader2, Play, Zap, Search, ChevronRight, ChevronDown, FolderOpen, History } from "lucide-react";
import { toast } from "sonner";
import { Flow } from "@/hooks/use-flows";
import { api } from "@/lib/api";

interface FlowWithCategory extends Omit<Flow, 'node_count'> {
  node_count?: number;
  category_name?: string | null;
  category_color?: string | null;
}

const plain = (text?: string | null) => (text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Últimos fluxos iniciados neste aparelho, para não procurar de novo os de todo dia
const RECENT_KEY = "gleego:recent-flows";
const readRecent = (): string[] => {
  try {
    const ids = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
};
const rememberFlow = (id: string) => {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((x) => x !== id)].slice(0, 20)));
  } catch { /* sem espaço ou bloqueado: só não lembra */ }
};

interface StartFlowDialogProps {
  open: boolean;
  onClose: () => void;
  conversationId: string;
  connectionId: string;
  onFlowStarted?: () => void;
}

export function StartFlowDialog({
  open,
  onClose,
  conversationId,
  connectionId,
  onFlowStarted,
}: StartFlowDialogProps) {
  const [flows, setFlows] = useState<FlowWithCategory[]>([]);
  const [loadingFlows, setLoadingFlows] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (open && connectionId) {
      loadFlows();
      setSearchQuery("");
    }
  }, [open, connectionId]);

  const loadFlows = async () => {
    setLoadingFlows(true);
    try {
      const result = await api<FlowWithCategory[]>(
        `/api/flows/available/${connectionId}`,
        { auth: true }
      );
      setFlows(result);
      // Expand all categories by default
      const cats = new Set(result.map(f => f.category_name || '__uncategorized__'));
      setExpandedCategories(cats);
    } catch (error) {
      console.error("Error loading flows:", error);
      setFlows([]);
    }
    setLoadingFlows(false);
  };

  const filteredFlows = useMemo(() => {
    if (!searchQuery.trim()) return flows;
    const words = plain(searchQuery).split(/\s+/).filter(Boolean);
    return flows.filter(f => {
      const text = plain(`${f.name} ${f.description || ""} ${f.category_name || ""}`);
      return words.every(w => text.includes(w));
    });
  }, [flows, searchQuery]);

  const groupedFlows = useMemo(() => {
    const groups: Record<string, { name: string; color: string; flows: FlowWithCategory[] }> = {};
    for (const flow of filteredFlows) {
      const key = flow.category_name || '__uncategorized__';
      if (!groups[key]) {
        groups[key] = {
          name: flow.category_name || 'Sem categoria',
          color: flow.category_color || '#6b7280',
          flows: []
        };
      }
      groups[key].flows.push(flow);
    }
    return groups;
  }, [filteredFlows]);

  const searching = searchQuery.trim() !== "";
  const recentFlows = useMemo(
    () => (flows.length > 6 ? readRecent() : [])
      .map((id) => flows.find((f) => f.id === id))
      .filter((f): f is FlowWithCategory => !!f)
      .slice(0, 4),
    [flows]
  );

  const toggleCategory = (cat: string) => {
    setExpandedCategories(prev => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const handleStartFlow = async (flow: FlowWithCategory) => {
    if (starting) return;
    setStarting(flow.id);
    try {
      const result = await api<{ success: boolean; execution?: { success: boolean; error?: string; nodesProcessed?: number } }>(
        `/api/flows/conversation/${conversationId}/start`,
        { method: 'POST', body: { flow_id: flow.id }, auth: true }
      );
      if (result.execution?.nodesProcessed) {
        toast.success(`Fluxo "${flow.name}" iniciado! (${result.execution.nodesProcessed} nós processados)`);
      } else {
        toast.success(`Fluxo "${flow.name}" iniciado!`);
      }
      rememberFlow(flow.id);
      onFlowStarted?.();
      onClose();
    } catch (error: any) {
      const errorMsg = error?.message || "Erro ao iniciar fluxo";
      toast.error(errorMsg);
    }
    setStarting(null);
  };

  const categoryKeys = Object.keys(groupedFlows);

  const flowRow = (flow: FlowWithCategory) => (
    <button
      key={flow.id}
      type="button"
      disabled={!!starting}
      onClick={() => handleStartFlow(flow)}
      className="flex w-full items-center gap-2 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-muted disabled:opacity-60"
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="line-clamp-2 break-words text-sm font-medium">{flow.name}</span>
          {flow.trigger_enabled && (
            <Badge variant="outline" className="shrink-0 text-xs"><Zap className="mr-1 h-3 w-3" />Auto</Badge>
          )}
        </span>
        {flow.description && <span className="block truncate text-xs text-muted-foreground">{flow.description}</span>}
      </span>
      {starting === flow.id
        ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
        : <Play className="h-4 w-4 shrink-0 text-primary" />}
    </button>
  );

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent
        className="flex max-h-[85dvh] max-w-md flex-col"
        onOpenAutoFocus={(e) => {
          // No celular, o teclado abriria sozinho e taparia a lista
          if (window.matchMedia("(pointer: coarse)").matches) e.preventDefault();
        }}
      >
        <DialogHeader className="flex-shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <GitBranch className="h-5 w-5 text-primary" />
            Iniciar Fluxo
          </DialogTitle>
          <DialogDescription>
            Selecione um fluxo para executar nesta conversa
          </DialogDescription>
        </DialogHeader>

        {/* Search */}
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Buscar fluxo..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>

        {loadingFlows ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : flows.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <GitBranch className="h-12 w-12 mx-auto mb-4 opacity-50" />
            <p>Nenhum fluxo disponível para esta conexão</p>
            <p className="text-sm mt-1">Configure fluxos em Atendimento → Fluxos</p>
          </div>
        ) : filteredFlows.length === 0 ? (
          <div className="text-center py-6 text-muted-foreground">
            <Search className="h-8 w-8 mx-auto mb-2 opacity-50" />
            <p className="text-sm">Nenhum fluxo encontrado para "{searchQuery}"</p>
          </div>
        ) : (
          <div className="-mr-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-3">
            {!searching && recentFlows.length > 0 && (
              <div className="mb-2 border-b pb-2">
                <p className="flex items-center gap-2 px-2 py-2 text-sm font-medium">
                  <History className="h-4 w-4 text-muted-foreground" />Usados recentemente
                </p>
                <div className="ml-4">{recentFlows.map(flowRow)}</div>
              </div>
            )}
            {categoryKeys.map((catKey) => {
              const group = groupedFlows[catKey];
              const isExpanded = searching || expandedCategories.has(catKey);

              return (
                <div key={catKey}>
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    className="sticky top-0 z-10 flex w-full items-center gap-2 bg-background px-2 py-2 text-left"
                    onClick={() => toggleCategory(catKey)}
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-4 w-4 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    )}
                    <FolderOpen className="h-4 w-4" style={{ color: group.color }} />
                    <span className="flex-1 text-sm font-medium">{group.name}</span>
                    <Badge variant="secondary" className="text-xs">{group.flows.length}</Badge>
                  </button>
                  {isExpanded && <div className="mb-2 ml-4">{group.flows.map(flowRow)}</div>}
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
