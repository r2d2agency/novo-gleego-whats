import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { ChatMessage } from "@/hooks/use-chat";

const MEDIA_LABEL: Record<string, string> = {
  image: "📷 Imagem",
  video: "🎥 Vídeo",
  audio: "🎤 Áudio",
  ptt: "🎤 Áudio",
  document: "📄 Documento",
  sticker: "Figurinha",
  contact: "👤 Contato",
  call_log: "📞 Ligação",
};

/** Últimas mensagens de uma conversa, só para leitura, dentro do card da negociação. */
export function ConversationRecentMessages({ conversationId }: { conversationId: string }) {
  const { data: messages = [], isLoading, error } = useQuery({
    queryKey: ["deal-conversation-messages", conversationId],
    queryFn: () => api<ChatMessage[]>(`/api/chat/conversations/${conversationId}/messages?limit=20`),
    refetchInterval: 15000,
  });

  if (isLoading) return <div className="flex justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-primary" /></div>;
  if (error) return <p className="p-3 text-xs text-destructive">Não foi possível carregar as mensagens.</p>;

  const visible = messages.filter((m) => m.message_type !== "protocol");
  if (visible.length === 0) return <p className="p-3 text-xs text-muted-foreground">Nenhuma mensagem ainda.</p>;

  return (
    // column-reverse: abre já na mensagem mais recente
    <div className="flex max-h-72 flex-col-reverse gap-2 overflow-y-auto border-t p-3">
      {[...visible].reverse().map((m) => (
        <div key={m.id} className={cn("max-w-[85%] rounded-lg p-2 text-sm", m.from_me ? "self-end bg-primary/10" : "self-start bg-muted")}>
          {m.from_me && (m.ai_agent_name || m.sender_name) && (
            <p className="text-[11px] font-semibold text-primary">{m.ai_agent_name || m.sender_name}</p>
          )}
          <p className="whitespace-pre-wrap break-words">
            {m.is_deleted ? "🚫 Mensagem apagada" : m.message_type === "call_log" || !m.content ? MEDIA_LABEL[m.message_type] || "Mensagem" : m.content}
          </p>
          <p className="text-right text-[10px] text-muted-foreground">
            {format(new Date(m.timestamp), "dd/MM HH:mm")}{m.status === "failed" ? " · não enviada" : ""}
          </p>
        </div>
      ))}
    </div>
  );
}
