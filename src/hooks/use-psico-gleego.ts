import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { WelcomeMetaTemplate } from "@/hooks/use-crm-automation";

export type PsicoTemplateKind = "lembrete" | "confirmacao" | "cobranca";

export interface PsicoStatus {
  connected: boolean;
  /** A organização usa o Psico Gleego, mas esta pessoa ainda não conectou. */
  available?: boolean;
  api_url?: string;
  access_name?: string;
  clinic_name?: string;
  agendas?: { id: string; nome: string }[];
  error?: string;
  can_book?: boolean;
  /** Pode cadastrar paciente novo pelo WhatsApp. */
  can_register?: boolean;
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

  const status = useQuery({ queryKey, queryFn: () => api<PsicoStatus>(path), staleTime: 60000 });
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

/** Agenda de um dia ou, com lastDay, de um período. */
export function usePsicoAgenda(day: string, enabled: boolean, lastDay = day) {
  return useQuery({
    queryKey: ["psico-gleego-agenda", day, lastDay],
    queryFn: () => api<{ consultas: PsicoAppointment[] }>(`/api/psico-gleego/me/agenda?inicio=${day}&fim=${lastDay}`),
    enabled,
    refetchInterval: 60000,
  });
}

export interface PsicoContact {
  cadastrado: boolean;
  pacientes?: { id: string; nome: string }[];
  consultas: PsicoAppointment[];
}

export interface PsicoBooking {
  agenda_id: string;
  data: string;
  hora: string;
  nome?: string;
  modalidade: "presencial" | "online";
  paciente_id?: string;
  novo_paciente?: boolean;
}

export function usePsicoSlots(agendaId: string, day: string, enabled: boolean) {
  return useQuery({
    queryKey: ["psico-gleego-agenda", "horarios", agendaId, day],
    queryFn: () => api<{ dias: { horarios: string[] }[] }>(`/api/psico-gleego/me/horarios?agenda_id=${agendaId}&data=${day}`),
    enabled: enabled && !!agendaId && !!day,
  });
}

export interface PsicoPatient {
  id: string;
  nome: string;
  final_telefone?: string | null;
}

export function usePsicoPatients(search: string, enabled: boolean) {
  const term = search.trim();
  return useQuery({
    queryKey: ["psico-gleego-pacientes", term],
    queryFn: () => api<{ pacientes: PsicoPatient[] }>(`/api/psico-gleego/me/pacientes?busca=${encodeURIComponent(term)}`),
    enabled: enabled && term.length >= 3,
  });
}

/** Consultas do contato da conversa no Psico Gleego e o que dá para fazer com elas. */
export function usePsicoContact(conversationId: string, enabled: boolean) {
  const queryClient = useQueryClient();
  const path = `/api/psico-gleego/me/conversas/${conversationId}`;
  const queryKey = ["psico-gleego-contact", conversationId];
  const contact = useQuery({ queryKey, queryFn: () => api<PsicoContact>(path), enabled });
  // Também quando falha: o horário pode ter sido ocupado por outra pessoa.
  const onSettled = () => {
    queryClient.invalidateQueries({ queryKey });
    queryClient.invalidateQueries({ queryKey: ["psico-gleego-agenda"] });
  };
  const book = useMutation({
    mutationFn: (body: PsicoBooking) => api(`${path}/consultas`, { method: "POST", body }),
    onSettled,
  });
  const change = useMutation({
    mutationFn: ({ id, action, ...body }: { id: string; action: "remarcar" | "cancelar" | "confirmar"; data?: string; hora?: string }) =>
      api(`${path}/consultas/${id}/${action}`, { method: "POST", body }),
    onSettled,
  });
  return { contact, book, change };
}
