import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { WelcomeMetaTemplate } from "@/hooks/use-crm-automation";

export type PsicoTemplateKind = "lembrete" | "confirmacao";

export interface PsicoStatus {
  connected: boolean;
  api_url?: string;
  access_name?: string;
  clinic_name?: string;
  agendas?: { id: string; nome: string }[];
  error?: string;
  sender?: { name: string; is_meta: boolean } | null;
  templates?: Record<PsicoTemplateKind, WelcomeMetaTemplate | null>;
}

export interface PsicoAppointment {
  id: string;
  agenda_id: string;
  data: string;
  hora: string;
  duracao: number;
  status: string;
  modalidade: string;
  titulo: string;
}

/** Conexão com o Psico Gleego: de um agente de IA ou, sem agentId, da pessoa logada. */
export function usePsicoConnection(agentId?: string) {
  const queryClient = useQueryClient();
  const path = agentId ? `/api/psico-gleego/agents/${agentId}` : "/api/psico-gleego/me";
  const queryKey = ["psico-gleego", agentId || "me"];

  const status = useQuery({ queryKey, queryFn: () => api<PsicoStatus>(path) });
  const onSuccess = (data: PsicoStatus) => {
    queryClient.setQueryData(queryKey, data);
    queryClient.removeQueries({ queryKey: ["psico-gleego-agenda"] });
  };
  const connect = useMutation({
    mutationFn: (body: { api_url: string; api_key: string }) => api<PsicoStatus>(path, { method: "PUT", body }),
    onSuccess,
  });
  const disconnect = useMutation({
    mutationFn: () => api<PsicoStatus>(path, { method: "DELETE" }),
    onSuccess,
  });
  const saveTemplate = useMutation({
    mutationFn: (body: { tipo: PsicoTemplateKind; template: WelcomeMetaTemplate | null }) => api<PsicoStatus>(`${path}/modelo`, { method: "PUT", body }),
    onSuccess,
  });
  return { status, connect, disconnect, saveTemplate };
}

export function usePsicoAgenda(day: string, enabled: boolean) {
  return useQuery({
    queryKey: ["psico-gleego-agenda", day],
    queryFn: () => api<{ consultas: PsicoAppointment[] }>(`/api/psico-gleego/me/agenda?inicio=${day}&fim=${day}`),
    enabled,
    refetchInterval: 60000,
  });
}
