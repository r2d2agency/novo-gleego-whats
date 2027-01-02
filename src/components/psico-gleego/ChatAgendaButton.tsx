import { useState } from "react";
import { CalendarPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePsicoConnection } from "@/hooks/use-psico-gleego";
import { ChatAgendaDialog } from "./ChatAgendaDialog";

interface Props {
  conversationId: string;
  contactName?: string | null;
  readOnly?: boolean;
  className?: string;
}

/** Aparece no chat quando a organização usa a agenda do Psico Gleego. */
export function ChatAgendaButton({ className, ...dialog }: Props) {
  const { status } = usePsicoConnection();
  const [open, setOpen] = useState(false);
  if (!status.data?.connected && !status.data?.available) return null;
  return (
    <>
      <Button variant="ghost" size="icon" className={className} title="Agenda da clínica" aria-label="Agenda da clínica" onClick={() => setOpen(true)}>
        <CalendarPlus className="h-4 w-4" />
      </Button>
      {open && <ChatAgendaDialog {...dialog} onClose={() => setOpen(false)} />}
    </>
  );
}
