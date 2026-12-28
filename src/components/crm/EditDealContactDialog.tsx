import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface EditableDealContact {
  /** Id do contato (não o do vínculo com a negociação) */
  id: string;
  name: string;
  phone: string;
  /** Número novo digitado em "Criar novo" para alguém com o mesmo nome */
  newPhone?: string;
}

interface Props {
  dealId: string;
  contact: EditableDealContact | null;
  onClose: () => void;
  onSaved?: () => void;
  /** Mesmo nome, mas é outra pessoa: segue criando o contato */
  onCreateAnother?: () => void;
}

export function EditDealContactDialog({ dealId, contact, onClose, onSaved, onCreateAnother }: Props) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [moveConversations, setMoveConversations] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!contact) return;
    setName(contact.name || "");
    setPhone(contact.newPhone || contact.phone || "");
    setMoveConversations(true);
  }, [contact]);

  const phoneChanged = phone.replace(/\D/g, "") !== (contact?.phone || "").replace(/\D/g, "");

  const save = async () => {
    if (!contact) return;
    setSaving(true);
    try {
      await api(`/api/crm/deals/${dealId}/contacts/${contact.id}`, {
        method: "PATCH",
        body: { name: name.trim(), ...(phoneChanged ? { phone, move_conversations: moveConversations } : {}) },
      });
      queryClient.invalidateQueries({ queryKey: ["crm-deal"] });
      queryClient.invalidateQueries({ queryKey: ["crm-deals"] });
      toast.success(phoneChanged ? "Número atualizado no mesmo contato" : "Contato atualizado");
      onSaved?.();
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao atualizar o contato");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!contact} onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{contact?.newPhone ? `${contact.name} trocou de número?` : "Editar contato"}</DialogTitle>
          <DialogDescription>
            {contact?.newPhone
              ? `Já existe ${contact.name} neste card, com o número ${contact.phone}. Atualize o número para não duplicar o contato.`
              : "Ao trocar o número, o contato continua o mesmo, sem duplicar."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="deal-contact-name">Nome</Label>
            <Input id="deal-contact-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="deal-contact-phone">Telefone</Label>
            <Input id="deal-contact-phone" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          {phoneChanged && (
            <label className="flex items-start gap-2 text-sm cursor-pointer">
              <Checkbox className="mt-0.5" checked={moveConversations} onCheckedChange={(v) => setMoveConversations(v === true)} />
              <span>
                O cliente trocou de número: levar as conversas para o novo
                <span className="block text-xs text-muted-foreground">
                  Desmarque se o número antigo estava errado ou é de outra pessoa.
                </span>
              </span>
            </label>
          )}
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          {contact?.newPhone && onCreateAnother
            ? <Button variant="outline" disabled={saving} onClick={() => { onClose(); onCreateAnother(); }}>É outra pessoa</Button>
            : <Button variant="outline" disabled={saving} onClick={onClose}>Cancelar</Button>}
          <Button onClick={save} disabled={saving || !name.trim() || !phone.trim()}>
            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {contact?.newPhone ? "Atualizar número" : "Salvar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
