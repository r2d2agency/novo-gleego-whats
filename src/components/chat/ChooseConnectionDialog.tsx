import { useEffect, useState } from "react";
import { Loader2, MessageSquare, Star } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface PhoneConnection {
  id: string;
  name: string;
  provider: string | null;
  phone_number: string | null;
  active: boolean;
  is_default: boolean;
  conversation_id: string | null;
  assigned_name: string | null;
  last_message_at: string | null;
  has_messages: boolean;
}

interface Props {
  /** Telefone do contato; com valor, busca as conexões e pergunta qual usar */
  phone: string | null;
  onSelect: (conversationId: string) => void;
  onCancel: () => void;
}

/** Pergunta por qual conexão falar com o contato. Com uma só conexão, abre direto. */
export function ChooseConnectionDialog({ phone, onSelect, onCancel }: Props) {
  const [contactName, setContactName] = useState<string | null>(null);
  const [connections, setConnections] = useState<PhoneConnection[]>([]);
  const [opening, setOpening] = useState<string | null>(null);

  const choose = async (connection: PhoneConnection, name: string | null) => {
    if (connection.conversation_id) return onSelect(connection.conversation_id);
    setOpening(connection.id);
    try {
      const conversation = await api<{ id: string }>("/api/chat/conversations", {
        method: "POST",
        body: { connection_id: connection.id, contact_phone: phone, contact_name: name || undefined },
      });
      onSelect(conversation.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível abrir a conversa");
      setOpening(null);
      setConnections((current) => (current.length > 1 ? current : []));
    }
  };

  useEffect(() => {
    setConnections([]);
    setOpening(null);
    if (!phone) return;
    let cancelled = false;
    (async () => {
      try {
        const result = await api<{ contact_name: string | null; connections: PhoneConnection[] }>(
          `/api/chat/phone-connections/${encodeURIComponent(phone)}`
        );
        if (cancelled) return;
        if (result.connections.length === 0) {
          toast.error("Você não tem acesso a nenhuma conexão");
          onCancel();
          return;
        }
        setContactName(result.contact_name);
        if (result.connections.length === 1) await choose(result.connections[0], result.contact_name);
        else setConnections(result.connections);
      } catch (error) {
        if (cancelled) return;
        toast.error(error instanceof Error ? error.message : "Erro ao buscar as conexões");
        onCancel();
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone]);

  return (
    <Dialog open={!!phone && connections.length > 1} onOpenChange={(open) => { if (!open && !opening) onCancel(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Por qual conexão quer falar?</DialogTitle>
          <DialogDescription>{contactName ? `${contactName} · ${phone}` : phone}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 max-h-[60vh] overflow-y-auto">
          {connections.map((connection) => {
            const disabled = !!opening || (!connection.active && !connection.conversation_id);
            return (
              <button
                key={connection.id}
                type="button"
                disabled={disabled}
                onClick={() => choose(connection, contactName)}
                className="w-full rounded-lg border p-3 text-left transition-colors hover:bg-accent hover:text-accent-foreground disabled:opacity-50 disabled:pointer-events-none"
              >
                <div className="flex items-center gap-2">
                  {opening === connection.id
                    ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    : <MessageSquare className="h-4 w-4 shrink-0" />}
                  <span className="min-w-0 flex-1 truncate font-medium">{connection.name}</span>
                  {connection.is_default && <Star className="h-3.5 w-3.5 shrink-0" aria-label="Sua conexão padrão" />}
                  {!connection.active && <Badge variant="outline">Desconectada</Badge>}
                  {connection.has_messages && <Badge variant="secondary">Já tem conversa</Badge>}
                </div>
                <p className="mt-1 pl-6 text-xs opacity-70">
                  {[
                    connection.provider === "meta" ? "API oficial (Meta)" : null,
                    connection.phone_number,
                    connection.has_messages && connection.last_message_at
                      ? `última em ${new Date(connection.last_message_at).toLocaleDateString("pt-BR")}`
                      : null,
                    connection.conversation_id && connection.assigned_name ? `com ${connection.assigned_name}` : null,
                  ].filter(Boolean).join(" · ") || "Começar conversa nova"}
                </p>
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
