import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useUpload } from "@/hooks/use-upload";
import { downloadSocialMedia, useSocialPostMutations, useSocialPosts } from "@/hooks/use-social-posts";
import type { TaskBoard } from "@/hooks/use-task-boards";
import {
  InstagramPreview, PostThumb, SocialFormat, SocialMedia, SocialPost, SocialProfile, SocialStatus, StatusPill, isVideo, mediaUrl,
} from "./InstagramPreview";
import { ArrowLeft, ArrowRight, CalendarCheck, Check, Clapperboard, ClipboardCopy, Copy, Download, History, ImageIcon, Loader2, Plus, Trash2, Upload, X } from "lucide-react";

type Filter = "all" | SocialStatus | "to_schedule";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "pending", label: "Aguardando" },
  { value: "changes_requested", label: "Ajuste" },
  { value: "rejected", label: "Reprovados" },
  { value: "to_schedule", label: "Para agendar" },
  { value: "approved", label: "Aprovados" },
];
const matches = (p: SocialPost, f: Filter) =>
  f === "all" || (f === "to_schedule" ? p.status === "approved" && !p.scheduled_done_at : p.status === f);

/** Depois de aprovado: baixar arquivos, copiar legenda e marcar como agendado */
function ReadyPanel({ board, post }: { board: TaskBoard; post: SocialPost }) {
  const { markScheduled } = useSocialPostMutations(board.id);
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const dl = async (ids: string[]) => {
    setBusy(ids.length > 1 ? "all" : ids[0]);
    try {
      for (const id of ids) await downloadSocialMedia(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao baixar");
    } finally {
      setBusy(null);
    }
  };
  const copy = async () => {
    await navigator.clipboard.writeText(post.caption || "");
    setCopied(true);
    toast.success("Legenda copiada");
    setTimeout(() => setCopied(false), 2000);
  };
  const ids = post.media.map((m) => m.id).filter(Boolean) as string[];
  return (
    <div className="space-y-3 rounded-lg border border-emerald-300 bg-emerald-50 p-3 dark:border-emerald-800 dark:bg-emerald-950/30">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">Aprovado: pronto para agendar</p>
        <span className="text-xs text-muted-foreground">{post.answered_by_name} · {when(post.answered_at)}</span>
      </div>
      {post.client_note && <p className="text-sm">"{post.client_note}"</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="bg-background" onClick={copy} disabled={!post.caption}>
          {copied ? <Check className="mr-2 h-4 w-4" /> : <ClipboardCopy className="mr-2 h-4 w-4" />}Copiar legenda
        </Button>
        <Button size="sm" variant="outline" className="bg-background" onClick={() => dl(ids)} disabled={!!busy || !ids.length}>
          {busy === "all" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
          {ids.length > 1 ? `Baixar os ${ids.length} arquivos` : post.format === "reels" ? "Baixar vídeo" : "Baixar imagem"}
        </Button>
        {post.scheduled_done_at ? (
          <Button size="sm" variant="ghost" onClick={() => markScheduled.mutate({ id: post.id, done: false })} disabled={markScheduled.isPending}>
            Desmarcar agendado
          </Button>
        ) : (
          <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => markScheduled.mutate({ id: post.id, done: true }, { onSuccess: () => toast.success("Marcado como agendado") })} disabled={markScheduled.isPending}>
            <CalendarCheck className="mr-2 h-4 w-4" />Marcar como agendado
          </Button>
        )}
      </div>
      {post.scheduled_done_at && (
        <p className="flex items-center gap-1 text-xs text-emerald-800 dark:text-emerald-300">
          <CalendarCheck className="h-3.5 w-3.5" />Agendado por {post.scheduled_done_by_name || "alguém da equipe"} em {when(post.scheduled_done_at)}
        </p>
      )}
      {ids.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {post.media.map((m, i) => m.id && (
            <button key={m.id} type="button" onClick={() => dl([m.id!])} disabled={!!busy} title={`Baixar item ${i + 1}`}
              className="group relative h-16 w-14 overflow-hidden rounded border bg-muted">
              {isVideo(m) ? <video src={`${mediaUrl(m.url)}#t=0.1`} muted preload="metadata" className="h-full w-full object-cover" /> : <img src={mediaUrl(m.url)} alt="" className="h-full w-full object-cover" />}
              <span className="absolute inset-0 flex items-center justify-center bg-black/40 text-white opacity-0 transition group-hover:opacity-100">
                {busy === m.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              </span>
              <span className="absolute left-0.5 top-0.5 rounded bg-black/70 px-1 text-[9px] text-white">{i + 1}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
const FORMATS: { value: SocialFormat; label: string; icon: typeof ImageIcon; hint: string }[] = [
  { value: "image", label: "Foto", icon: ImageIcon, hint: "1 imagem" },
  { value: "carousel", label: "Carrossel", icon: Copy, hint: "2 a 20 itens" },
  { value: "reels", label: "Reels", icon: Clapperboard, hint: "1 vídeo vertical" },
];

const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const when = (d: string | null) => (d ? new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");

export function profileFromBoard(board: TaskBoard): SocialProfile {
  const name = board.client_name || board.name;
  const handle = board.social_handle || name.toLowerCase().normalize("NFD").replace(/[^a-z0-9._]/g, "").slice(0, 30) || "cliente";
  return { name, handle, avatar_url: board.client_logo_url };
}

function Editor({ board, post, onClose }: { board: TaskBoard; post: SocialPost | null; onClose: () => void }) {
  const { create, update, remove } = useSocialPostMutations(board.id);
  const { uploadFileMeta, isUploading } = useUpload();
  const fileRef = useRef<HTMLInputElement>(null);
  const [format, setFormat] = useState<SocialFormat>(post?.format || "image");
  const [media, setMedia] = useState<SocialMedia[]>(post?.media || []);
  const [caption, setCaption] = useState(post?.caption || "");
  const [date, setDate] = useState(toLocalInput(post?.scheduled_for || null));
  const answered = !!post && post.status !== "pending";
  const saving = create.isPending || update.isPending;

  const upload = async (files: FileList | null) => {
    const list = Array.from(files || []);
    if (!list.length) return;
    const out: SocialMedia[] = [];
    for (const f of list) {
      if (!/^(image|video)\//.test(f.type)) { toast.error(`${f.name}: envie imagem ou vídeo`); continue; }
      const r = await uploadFileMeta(f);
      if (r) out.push({ url: r.url, mimetype: r.mimetype || f.type });
    }
    if (!out.length) return;
    if (format === "carousel") setMedia((m) => [...m, ...out].slice(0, 20));
    else {
      setMedia([out[0]]);
      if (out.length > 1 && format === "image") { setFormat("carousel"); setMedia(out.slice(0, 20)); toast.info("Várias imagens: virou carrossel"); }
    }
  };

  const move = (i: number, d: number) => setMedia((m) => {
    const n = [...m];
    [n[i], n[i + d]] = [n[i + d], n[i]];
    return n;
  });

  const save = () => {
    const body = { format, media, caption, scheduled_for: date ? new Date(date).toISOString() : null };
    const err = (e: unknown) => toast.error(e instanceof Error ? e.message : "Erro ao salvar");
    if (post) {
      update.mutate({ id: post.id, ...body }, {
        onSuccess: () => { toast.success(answered ? "Nova versão enviada para o cliente" : "Post salvo"); onClose(); },
        onError: err,
      });
    } else {
      create.mutate(body, { onSuccess: () => { toast.success("Post enviado para aprovação"); onClose(); }, onError: err });
    }
  };

  const profile = profileFromBoard(board);
  const accept = format === "reels" ? "video/*" : format === "image" ? "image/*" : "image/*,video/*";

  return (
    <div className="grid min-w-0 gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
      <div className="min-w-0 space-y-4">
        <Button variant="ghost" size="sm" onClick={onClose} className="-ml-2"><ArrowLeft className="mr-2 h-4 w-4" />Voltar para a grade</Button>

        {post && post.status === "approved" && <ReadyPanel board={board} post={post} />}

        {post && post.status !== "pending" && post.status !== "approved" && (
          <div className="space-y-1 rounded-lg border border-orange-300 bg-orange-50 p-3 text-sm dark:border-orange-800 dark:bg-orange-950/30">
            <div className="flex flex-wrap items-center gap-2"><StatusPill status={post.status} /><span className="text-xs text-muted-foreground">{post.answered_by_name} · {when(post.answered_at)}</span></div>
            {post.client_note && <p className="whitespace-pre-wrap">"{post.client_note}"</p>}
            <p className="text-xs text-muted-foreground">Ao salvar, vai como versão {post.version + 1} para o cliente aprovar de novo.</p>
          </div>
        )}

        <div className="space-y-2">
          <Label>Formato</Label>
          <div className="grid grid-cols-3 gap-2">
            {FORMATS.map((f) => (
              <button key={f.value} type="button" onClick={() => { setFormat(f.value); if (f.value !== "carousel") setMedia((m) => m.slice(0, 1)); }}
                className={cn("flex flex-col items-center gap-1 rounded-lg border p-3 text-sm transition", format === f.value ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted")}>
                <f.icon className="h-5 w-5" /><span className="font-medium">{f.label}</span><span className="text-[10px] text-muted-foreground">{f.hint}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <Label>{format === "reels" ? "Vídeo" : format === "carousel" ? "Imagens e vídeos (na ordem)" : "Imagem"}</Label>
          <input ref={fileRef} type="file" multiple={format !== "reels"} accept={accept} className="hidden" onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
          <div className="flex flex-wrap gap-2">
            {media.map((m, i) => (
              <div key={`${m.url}-${i}`} className="group relative h-24 w-20 overflow-hidden rounded-md border bg-muted">
                {isVideo(m) ? <video src={`${mediaUrl(m.url)}#t=0.1`} muted preload="metadata" className="h-full w-full object-cover" /> : <img src={mediaUrl(m.url)} alt="" className="h-full w-full object-cover" />}
                {format === "carousel" && <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] text-white">{i + 1}</span>}
                <button type="button" aria-label="Remover" onClick={() => setMedia((x) => x.filter((_, j) => j !== i))} className="absolute right-1 top-1 rounded-full bg-black/70 p-0.5 text-white"><X className="h-3 w-3" /></button>
                {format === "carousel" && media.length > 1 && (
                  <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/50 p-0.5">
                    <button type="button" aria-label="Mover para a esquerda" disabled={i === 0} onClick={() => move(i, -1)} className="text-white disabled:opacity-30"><ArrowLeft className="h-3.5 w-3.5" /></button>
                    <button type="button" aria-label="Mover para a direita" disabled={i === media.length - 1} onClick={() => move(i, 1)} className="text-white disabled:opacity-30"><ArrowRight className="h-3.5 w-3.5" /></button>
                  </div>
                )}
              </div>
            ))}
            {(format === "carousel" ? media.length < 20 : media.length === 0) && (
              <button type="button" onClick={() => fileRef.current?.click()} disabled={isUploading}
                className="flex h-24 w-20 flex-col items-center justify-center gap-1 rounded-md border border-dashed text-xs text-muted-foreground hover:bg-muted">
                {isUploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}{isUploading ? "Enviando" : "Enviar"}
              </button>
            )}
            {format !== "carousel" && media.length === 1 && (
              <Button variant="outline" size="sm" className="self-end" onClick={() => fileRef.current?.click()} disabled={isUploading}>Trocar</Button>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="sp-caption">Legenda</Label>
            <span className={cn("text-xs", caption.length > 2200 ? "text-destructive" : "text-muted-foreground")}>{caption.length}/2200</span>
          </div>
          <Textarea id="sp-caption" rows={7} value={caption} maxLength={2200} onChange={(e) => setCaption(e.target.value)} placeholder="Escreva a legenda com emojis e #hashtags" />
        </div>

        <div className="space-y-2">
          <Label htmlFor="sp-date">Data prevista para publicar</Label>
          <Input id="sp-date" type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} className="w-auto" />
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button onClick={save} disabled={saving || isUploading || media.length === 0}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {!post ? "Enviar para aprovação" : answered && post.status !== "approved" ? "Enviar nova versão" : "Salvar"}
          </Button>
          {post && (
            <Button variant="ghost" className="text-destructive" onClick={() => { if (confirm("Excluir este post? O cliente deixa de ver.")) remove.mutate(post.id, { onSuccess: onClose }); }}>
              <Trash2 className="mr-2 h-4 w-4" />Excluir
            </Button>
          )}
        </div>

        {post?.history && post.history.length > 0 && (
          <div className="space-y-2 border-t pt-4">
            <p className="flex items-center gap-2 text-sm font-medium"><History className="h-4 w-4" />Versões anteriores</p>
            {post.history.map((h) => (
              <div key={h.version} className="flex gap-3 rounded-md border p-2 text-xs">
                {h.media[0] && (isVideo(h.media[0])
                  ? <video src={`${mediaUrl(h.media[0].url)}#t=0.1`} muted preload="metadata" className="h-16 w-14 shrink-0 rounded object-cover" />
                  : <img src={mediaUrl(h.media[0].url)} alt="" className="h-16 w-14 shrink-0 rounded object-cover" />)}
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-medium">Versão {h.version}</span><StatusPill status={h.status} /></div>
                  {h.client_note && <p className="break-words">"{h.client_note}" <span className="text-muted-foreground">({h.answered_by_name})</span></p>}
                  {h.caption && <p className="line-clamp-2 break-words text-muted-foreground">{h.caption}</p>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="min-w-0 md:sticky md:top-0 md:self-start">
        <p className="mb-2 text-xs font-medium text-muted-foreground">Como o cliente vai ver</p>
        <InstagramPreview post={{ format, media, caption, scheduled_for: date ? new Date(date).toISOString() : null }} profile={profile} />
      </div>
    </div>
  );
}

export function SocialMediaManager({ board, open, onOpenChange }: { board: TaskBoard; open: boolean; onOpenChange: (v: boolean) => void }) {
  const { data, isLoading } = useSocialPosts(open ? board.id : null);
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<string | "new" | null>(null);
  useEffect(() => { if (!open) setEditing(null); }, [open]);
  const posts = useMemo(() => (data?.posts || []).filter((p) => matches(p, filter)), [data, filter]);
  const current = editing && editing !== "new" ? data?.posts.find((p) => p.id === editing) || null : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Social Mídia · {board.client_name || board.name}</DialogTitle>
          <DialogDescription>Suba as artes e legendas. O cliente vê como no Instagram e aprova, pede ajuste ou reprova pelo link dele.</DialogDescription>
        </DialogHeader>

        {editing ? (
          <Editor key={editing} board={board} post={current} onClose={() => setEditing(null)} />
        ) : (
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1">
                {FILTERS.map((f) => {
                  const n = f.value === "all" ? data?.counts.total : data?.counts[f.value];
                  return (
                    <Button key={f.value} size="sm" variant={filter === f.value ? "default" : "outline"} onClick={() => setFilter(f.value)} className="h-8">
                      {f.label}{n ? <span className="ml-1.5 opacity-70">{n}</span> : null}
                    </Button>
                  );
                })}
              </div>
              <Button size="sm" onClick={() => setEditing("new")}><Plus className="mr-2 h-4 w-4" />Novo post</Button>
            </div>
            {isLoading ? (
              <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin" /></div>
            ) : posts.length === 0 ? (
              <div className="py-16 text-center text-sm text-muted-foreground">
                {filter === "all" ? "Nenhum post ainda. Clique em \"Novo post\" para subir a primeira arte." : "Nada aqui."}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-4">
                {posts.map((p) => (
                  <button key={p.id} type="button" onClick={() => setEditing(p.id)} className="text-left transition hover:opacity-90">
                    <div className="relative">
                      <PostThumb post={p} />
                      {p.status === "approved" && (
                        <span className={cn("absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold shadow",
                          p.scheduled_done_at ? "bg-blue-600 text-white" : "bg-white text-emerald-700")}>
                          <CalendarCheck className="h-3 w-3" />{p.scheduled_done_at ? "Agendado" : "Para agendar"}
                        </span>
                      )}
                    </div>
                    <p className="truncate px-1 py-1 text-[11px] text-muted-foreground">
                      {p.scheduled_for ? `Publicar ${new Date(p.scheduled_for).toLocaleDateString("pt-BR")}` : `Criado ${new Date(p.created_at).toLocaleDateString("pt-BR")}`}
                      {p.version > 1 ? ` · v${p.version}` : ""}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
