import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { api, API_URL } from "@/lib/api";
import { toast } from "sonner";
import { CalendarDays, CheckCircle2, FileText, Loader2, MessageSquare, Paperclip, Plus, Send, X } from "lucide-react";

type Column = { id: string; name: string; color: string; position: number; is_done_column: boolean };
type PortalCard = {
  id: string; column_id: string; title: string; description: string | null; priority: string;
  due_date: string | null; status: string; completed_at: string | null; client_requested: boolean;
  requester_name: string | null; requester_department: string | null; created_at: string; updated_at: string;
  checklist_total: number; checklist_done: number; attachment_count: number; comment_count: number;
};
type PortalData = { board: { name: string; client_name: string | null }; columns: Column[]; cards: PortalCard[] };
type Attachment = { id: string; file_url: string; file_name: string | null; file_type: string | null; from_client: boolean; created_at: string };
type Comment = { id: string; content: string; created_at: string; from_client: boolean; author: string };
type CardDetail = PortalCard & { comments: Comment[]; attachments: Attachment[] };
type Uploaded = { url: string; filename: string; mimetype: string; size: number };

const NAME_KEY = "portal-tarefas:nome";
const ACCEPT = "image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip";
const fullUrl = (u: string) => (/^https?:\/\//.test(u) ? u : `${API_URL}${u}`);
const when = (d: string | null) => (d ? new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" }) : "");

async function uploadFiles(token: string, files: File[]): Promise<Uploaded[]> {
  if (!files.length) return [];
  const fd = new FormData();
  files.forEach((f) => fd.append("files", f));
  const res = await fetch(`${API_URL}/api/task-portal/${token}/upload`, { method: "POST", body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Erro ao enviar arquivos");
  return data.items;
}

function FilePicker({ files, setFiles }: { files: File[]; setFiles: (f: File[]) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-2">
      <input
        ref={ref} type="file" multiple accept={ACCEPT} className="hidden"
        onChange={(e) => { setFiles([...files, ...Array.from(e.target.files || [])].slice(0, 10)); e.target.value = ""; }}
      />
      <Button type="button" variant="outline" size="sm" onClick={() => ref.current?.click()} disabled={files.length >= 10}>
        <Paperclip className="h-4 w-4 mr-2" />Anexar fotos, vídeos ou arquivos
      </Button>
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {files.map((f, i) => (
            <span key={i} className="inline-flex items-center gap-1 rounded-md border bg-muted/50 px-2 py-1 text-xs max-w-full">
              <span className="truncate max-w-[180px]">{f.name}</span>
              <button type="button" aria-label={`Remover ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function AttachmentView({ a }: { a: Attachment }) {
  const url = fullUrl(a.file_url);
  const type = a.file_type || "";
  if (type.startsWith("image/")) {
    return <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={a.file_name || ""} className="h-28 w-28 rounded-md border object-cover" /></a>;
  }
  if (type.startsWith("video/")) {
    return <video src={url} controls className="h-28 max-w-[220px] rounded-md border bg-black" />;
  }
  return (
    <a href={url} target="_blank" rel="noreferrer" className="flex h-28 w-28 flex-col items-center justify-center gap-1 rounded-md border p-2 text-center text-xs hover:bg-muted">
      <FileText className="h-6 w-6 text-muted-foreground" />
      <span className="line-clamp-2 break-all">{a.file_name || "arquivo"}</span>
    </a>
  );
}

export default function PortalTarefas() {
  const { token = "" } = useParams();
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["portal-tarefas", token],
    queryFn: () => api<PortalData>(`/api/task-portal/${token}`, { auth: false }),
    refetchInterval: 30000,
    retry: false,
  });
  const [openCard, setOpenCard] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);

  const title = data?.board.client_name || data?.board.name || "Seus pedidos";
  useEffect(() => { document.title = `${title} · Pedidos`; }, [title]);

  const byColumn = useMemo(() => {
    const m: Record<string, PortalCard[]> = {};
    for (const c of data?.cards || []) (m[c.column_id] ||= []).push(c);
    return m;
  }, [data]);

  if (isLoading) {
    return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>;
  }
  if (error || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-center">
        <div>
          <p className="text-lg font-semibold">Link inválido ou desativado</p>
          <p className="text-sm text-muted-foreground">Peça um link novo para quem te atende.</p>
        </div>
      </div>
    );
  }

  const total = data.cards.length;
  const done = data.cards.filter((c) => data.columns.find((col) => col.id === c.column_id)?.is_done_column).length;

  return (
    <div className="min-h-screen bg-muted/30">
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold">{title}</h1>
            <p className="text-sm text-muted-foreground">
              {total} {total === 1 ? "pedido" : "pedidos"}{done ? ` · ${done} concluído${done === 1 ? "" : "s"}` : ""} · atualiza sozinho
            </p>
          </div>
          <Button onClick={() => setNewOpen(true)}><Plus className="h-4 w-4 mr-2" />Nova solicitação</Button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-4">
        {data.columns.length === 0 ? (
          <p className="py-16 text-center text-sm text-muted-foreground">Este quadro ainda não está pronto.</p>
        ) : (
          <div className="flex snap-x gap-3 overflow-x-auto pb-4">
            {data.columns.map((col) => {
              const list = byColumn[col.id] || [];
              return (
                <section key={col.id} className="flex w-[85vw] max-w-[300px] shrink-0 snap-start flex-col rounded-lg border bg-muted/50 sm:w-[280px]">
                  <div className="flex items-center gap-2 border-b p-3" style={{ borderTop: `4px solid ${col.color}`, borderRadius: "8px 8px 0 0" }}>
                    <h2 className="truncate text-sm font-semibold">{col.name}</h2>
                    <Badge variant="secondary" className="text-xs">{list.length}</Badge>
                    {col.is_done_column && <CheckCircle2 className="ml-auto h-4 w-4 text-emerald-600" />}
                  </div>
                  <div className="space-y-2 p-2">
                    {list.length === 0 && <p className="py-6 text-center text-xs text-muted-foreground">Nada aqui</p>}
                    {list.map((c) => (
                      <button
                        key={c.id} type="button" onClick={() => setOpenCard(c.id)}
                        className="w-full rounded-md border bg-background p-3 text-left shadow-sm transition hover:border-primary/50"
                      >
                        <p className={cn("text-sm font-medium", col.is_done_column && "text-muted-foreground")}>{c.title}</p>
                        {c.requester_name && (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            por {c.requester_name}{c.requester_department ? ` · ${c.requester_department}` : ""}
                          </p>
                        )}
                        {c.checklist_total > 0 && (
                          <div className="mt-2">
                            <div className="h-1.5 rounded-full bg-muted">
                              <div className="h-1.5 rounded-full bg-primary" style={{ width: `${Math.round((c.checklist_done / c.checklist_total) * 100)}%` }} />
                            </div>
                            <p className="mt-1 text-[11px] text-muted-foreground">{c.checklist_done} de {c.checklist_total} etapas feitas</p>
                          </div>
                        )}
                        <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                          {c.due_date && <span className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" />{day(c.due_date)}</span>}
                          {c.comment_count > 0 && <span className="inline-flex items-center gap-1"><MessageSquare className="h-3 w-3" />{c.comment_count}</span>}
                          {c.attachment_count > 0 && <span className="inline-flex items-center gap-1"><Paperclip className="h-3 w-3" />{c.attachment_count}</span>}
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </main>

      <NewRequestDialog token={token} open={newOpen} onOpenChange={setNewOpen} onDone={() => qc.invalidateQueries({ queryKey: ["portal-tarefas", token] })} />
      <CardDialog token={token} cardId={openCard} columns={data.columns} onClose={() => setOpenCard(null)}
        onChanged={() => qc.invalidateQueries({ queryKey: ["portal-tarefas", token] })} />
    </div>
  );
}

function NewRequestDialog({ token, open, onOpenChange, onDone }: { token: string; open: boolean; onOpenChange: (v: boolean) => void; onDone: () => void }) {
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) || "");
  const [department, setDepartment] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);

  const submit = async () => {
    setSending(true);
    try {
      const attachments = await uploadFiles(token, files);
      await api(`/api/task-portal/${token}/requests`, {
        method: "POST", auth: false,
        body: { requester_name: name, department, title, description, attachments },
      });
      localStorage.setItem(NAME_KEY, name.trim());
      toast.success("Pedido enviado! Você acompanha o andamento por aqui.");
      setTitle(""); setDescription(""); setFiles([]);
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao enviar");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Nova solicitação</DialogTitle>
          <DialogDescription>Conte o que precisa. Pode mandar prints, fotos, vídeos e arquivos.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 min-w-0">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="pt-name">Seu nome *</Label>
              <Input id="pt-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pt-dept">Setor</Label>
              <Input id="pt-dept" value={department} onChange={(e) => setDepartment(e.target.value)} maxLength={120} placeholder="Opcional" />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="pt-title">O que você precisa? *</Label>
            <Input id="pt-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={500} placeholder="Ex: Trocar o banner da página inicial" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pt-desc">Detalhes</Label>
            <Textarea id="pt-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={5} placeholder="Explique com suas palavras: onde, como e para quando." />
          </div>
          <FilePicker files={files} setFiles={setFiles} />
          <Button className="w-full" onClick={submit} disabled={sending || !name.trim() || !title.trim()}>
            {sending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
            {sending ? "Enviando..." : "Enviar pedido"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CardDialog({ token, cardId, columns, onClose, onChanged }: {
  token: string; cardId: string | null; columns: Column[]; onClose: () => void; onChanged: () => void;
}) {
  const { data: card, refetch, isLoading } = useQuery({
    queryKey: ["portal-tarefas-card", token, cardId],
    queryFn: () => api<CardDetail>(`/api/task-portal/${token}/cards/${cardId}`, { auth: false }),
    enabled: !!cardId,
    refetchInterval: cardId ? 30000 : false,
  });
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) || "");
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const column = columns.find((c) => c.id === card?.column_id);

  useEffect(() => { if (!cardId) { setMessage(""); setFiles([]); } }, [cardId]);

  const send = async () => {
    setSending(true);
    try {
      const attachments = await uploadFiles(token, files);
      await api(`/api/task-portal/${token}/cards/${cardId}/comments`, {
        method: "POST", auth: false, body: { content: message, author_name: name, attachments },
      });
      localStorage.setItem(NAME_KEY, name.trim());
      setMessage(""); setFiles([]);
      await refetch();
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao enviar");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={!!cardId} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        {isLoading || !card ? (
          <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="pr-6 break-words">{card.title}</DialogTitle>
              <DialogDescription asChild>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {column && (
                    <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium text-foreground">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: column.color }} />{column.name}
                    </span>
                  )}
                  {card.requester_name && <span>Pedido por {card.requester_name} em {day(card.created_at)}</span>}
                  {card.due_date && <span>· Previsão: {day(card.due_date)}</span>}
                </div>
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-5 min-w-0">
              {card.description && <p className="whitespace-pre-wrap break-words text-sm">{card.description}</p>}

              {card.checklist_total > 0 && (
                <div>
                  <div className="h-2 rounded-full bg-muted">
                    <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.round((card.checklist_done / card.checklist_total) * 100)}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{card.checklist_done} de {card.checklist_total} etapas feitas</p>
                </div>
              )}

              {card.attachments.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-medium">Arquivos</h3>
                  <div className="flex flex-wrap gap-2">{card.attachments.map((a) => <AttachmentView key={a.id} a={a} />)}</div>
                </div>
              )}

              <div className="space-y-3">
                <h3 className="text-sm font-medium">Conversa</h3>
                {card.comments.length === 0 && <p className="text-xs text-muted-foreground">Nenhuma mensagem ainda.</p>}
                {card.comments.map((c) => (
                  <div key={c.id} className={cn("max-w-[85%] rounded-lg px-3 py-2 text-sm", c.from_client ? "ml-auto bg-primary/10" : "bg-muted")}>
                    <p className="text-xs font-medium">{c.from_client ? c.author : `${c.author} · equipe`} <span className="font-normal text-muted-foreground">{when(c.created_at)}</span></p>
                    <p className="whitespace-pre-wrap break-words">{c.content}</p>
                  </div>
                ))}
              </div>

              <div className="space-y-2 rounded-lg border p-3">
                {!localStorage.getItem(NAME_KEY) && (
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Seu nome" maxLength={120} />
                )}
                <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} placeholder="Escreva uma mensagem para a equipe..." />
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <FilePicker files={files} setFiles={setFiles} />
                  <Button onClick={send} disabled={sending || !name.trim() || (!message.trim() && files.length === 0)}>
                    {sending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}Enviar
                  </Button>
                </div>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
