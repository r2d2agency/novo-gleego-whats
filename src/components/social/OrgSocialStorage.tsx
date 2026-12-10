import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { formatBytes, useOrgStorage } from "@/hooks/use-social-posts";

/** Superadmin: limite de espaço do Social Mídia de uma empresa */
export function OrgSocialStorage({ orgId }: { orgId: string | null }) {
  const { data, set } = useOrgStorage(orgId);
  const [gb, setGb] = useState("");
  useEffect(() => { if (data) setGb(String(Math.round((data.limit_mb / 1024) * 10) / 10)); }, [data]);
  if (!orgId) return null;
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <Label>Espaço do Social Mídia</Label>
      {data && (
        <p className="text-xs text-muted-foreground">
          Usando {formatBytes(data.used_bytes)} de {formatBytes(data.limit_bytes)} ({data.percent}%)
        </p>
      )}
      <div className="flex items-center gap-2">
        <Input type="number" min={0.1} step={0.5} value={gb} onChange={(e) => setGb(e.target.value)} className="w-28" aria-label="Limite em GB" />
        <span className="text-sm text-muted-foreground">GB</span>
        <Button type="button" size="sm" variant="outline" disabled={set.isPending || !Number(gb)}
          onClick={() => set.mutate(Math.round(Number(gb) * 1024), { onSuccess: () => toast.success("Limite de espaço salvo"), onError: (e) => toast.error(e instanceof Error ? e.message : "Erro") })}>
          Salvar limite
        </Button>
      </div>
    </div>
  );
}
