import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { CalendarDays, Check, CheckCheck, ChevronDown, ChevronUp, CircleDashed, Clapperboard, Copy, ImageIcon, Loader2, Pencil, Plus, ThumbsDown } from "lucide-react";
import { FORMAT_LABEL, InstagramPreview, PostThumb, SocialFormat, SocialPost, SocialProfile, SocialStage, SocialStatus, StatusPill, mediaUrl } from "./InstagramPreview";
import { ImageMark, ImageMarks, canMarkMedia, filledMarks } from "./ImageMarks";

type ClientRequest = { id: string; title: string | null; format: SocialFormat; scheduled_for: string | null; created_at: string; stage: SocialStage; status: SocialStatus | null; requested_by_client: string; is_calendar: boolean };
type SocialData = { profile: SocialProfile; posts: SocialPost[]; counts: Record<SocialStatus, number> & { total: number }; requests?: ClientRequest[] };
type Tab = "pending" | "all" | "requests";

/** Situação do pedido como o cliente entende */
const REQUEST_STATE: Record<SocialStage, { label: string; color: string }> = {
  requested: { label: "Recebido", color: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  creating: { label: "Em produção", color: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300" },
  internal_review: { label: "Em produção", color: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300" },
  ready_for_client: { label: "Em produção", color: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300" },
  client_review: { label: "Para você aprovar", color: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  adjust: { label: "Em ajuste", color: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300" },
  to_schedule: { label: "Aprovado", color: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  scheduled: { label: "Agendado", color: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" },
  published: { label: "Publicado", color: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300" },
};
const FORMAT_ICON: Record<SocialFormat, typeof ImageIcon> = { image: ImageIcon, carousel: Copy, reels: Clapperboard, story: CircleDashed };
const NAME_KEY = "portal-tarefas:nome";
const PAGE = 9;

/** Dados do aparelho para o registro da aprovação (o IP e o navegador o servidor já vê) */
const deviceInfo = () => ({
  screen: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  language: navigator.language,
  platform: (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform,
  touch: "ontouchstart" in window || navigator.maxTouchPoints > 0,
});

/** Social Mídia no link do cliente: grade estilo Instagram e aprovação de cada post */
export function SocialPortal({ token, onChanged }: { token: string; onChanged?: () => void }) {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["portal-social", token],
    queryFn: () => api<SocialData>(`/api/task-portal/${token}/social`, { auth: false }),
    refetchInterval: 30000,
  });
  const [tab, setTab] = useState<Tab>("pending");
  const [shown, setShown] = useState(PAGE);
  // Ordem dos posts na tela de rolagem: fica fixa enquanto ela está aberta, mesmo respondendo
  const [feed, setFeed] = useState<{ ids: string[]; start: string } | null>(null);
  const [approvingAll, setApprovingAll] = useState(false);
  const [asking, setAsking] = useState(false);

  // Começa em "Todos" quando não há nada para aprovar
  const pendingCount = data?.counts.pending ?? 0;
  useEffect(() => { if (data && pendingCount === 0) setTab((t) => (t === "pending" ? "all" : t)); }, [data, pendingCount]);
  useEffect(() => setShown(PAGE), [tab]);

  const list = useMemo(() => (data?.posts || []).filter((p) => tab === "all" || p.status === "pending"), [data, tab]);
  const requests = data?.requests || [];
  const openRequests = requests.filter((r) => !["published", "to_schedule", "scheduled"].includes(r.stage)).length;
  const pending = useMemo(() => (data?.posts || []).filter((p) => p.status === "pending"), [data]);
  const feedPosts = useMemo(() => {
    const byId = new Map((data?.posts || []).map((p) => [p.id, p]));
    return (feed?.ids || []).map((id) => byId.get(id)).filter((p): p is SocialPost => !!p);
  }, [data, feed]);
  /** Abre no post tocado, com os outros acima e abaixo. Em "Para aprovar", os já respondidos vêm depois. */
  const openFeed = (id: string) => {
    const all = (data?.posts || []).map((p) => p.id);
    const first = tab === "pending" ? list.map((p) => p.id) : all;
    setFeed({ ids: [...first, ...all.filter((x) => !first.includes(x))], start: id });
  };

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["portal-social", token] });
    onChanged?.();
  };

  if (isLoading) return <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /></div>;
  if (error || !data) return <p className="py-20 text-center text-sm text-muted-foreground">Social Mídia indisponível neste link.</p>;

  const { profile, counts } = data;
  return (
    <div className="mx-auto max-w-[935px] space-y-4">
      <div className="flex items-center gap-5 px-2 sm:gap-10 sm:px-8">
        <span className="inline-flex shrink-0 rounded-full bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600 p-[3px]">
          <span className="block h-20 w-20 rounded-full bg-background p-[3px] sm:h-28 sm:w-28">
            {profile.avatar_url
              ? <img src={mediaUrl(profile.avatar_url)} alt="" className="h-full w-full rounded-full bg-white object-contain" />
              : <span className="flex h-full w-full items-center justify-center rounded-full bg-muted text-2xl font-bold uppercase">{profile.name.slice(0, 2)}</span>}
          </span>
        </span>
        <div className="min-w-0 space-y-2">
          <p className="truncate text-xl">{profile.handle}</p>
          <div className="flex gap-5 text-sm">
            <span><b>{counts.total}</b> posts</span>
            <span><b className={cn(counts.pending && "text-amber-600")}>{counts.pending}</b> para aprovar</span>
            <span className="hidden sm:inline"><b>{counts.approved}</b> aprovados</span>
          </div>
          <p className="text-sm font-semibold">{profile.name}</p>
        </div>
      </div>

      <div className="flex justify-center px-2">
        <Button variant="outline" size="sm" onClick={() => setAsking(true)}><Plus className="mr-1.5 h-4 w-4" />Fazer um pedido</Button>
      </div>

      <div className="flex justify-center gap-10 border-t text-xs font-semibold uppercase tracking-wider">
        {([["pending", `Para aprovar${counts.pending ? ` (${counts.pending})` : ""}`], ["all", "Todos"], ["requests", `Meus pedidos${openRequests ? ` (${openRequests})` : ""}`]] as const).map(([v, label]) => (
          <button key={v} type="button" onClick={() => setTab(v)}
            className={cn("-mt-px border-t py-3", tab === v ? "border-foreground text-foreground" : "border-transparent text-muted-foreground")}>
            {label}
          </button>
        ))}
      </div>

      {tab === "requests" ? (
        requests.length === 0 ? (
          <div className="space-y-3 py-16 text-center text-sm text-muted-foreground">
            <p>Você ainda não fez nenhum pedido.</p>
            <Button variant="outline" size="sm" onClick={() => setAsking(true)}><Plus className="mr-1.5 h-4 w-4" />Fazer um pedido</Button>
          </div>
        ) : (
          <ul className="space-y-2 px-2">
            {requests.map((r) => {
              const st = REQUEST_STATE[r.stage] || REQUEST_STATE.requested;
              const Icon = r.is_calendar ? CalendarDays : FORMAT_ICON[r.format] || ImageIcon;
              const canOpen = data.posts.some((p) => p.id === r.id);
              return (
                <li key={r.id}>
                  <button type="button" disabled={!canOpen} onClick={() => canOpen && openFeed(r.id)}
                    className={cn("flex w-full items-center gap-3 rounded-lg border p-3 text-left", canOpen && "hover:bg-muted/50")}>
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted"><Icon className="h-5 w-5" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{r.title || "Pedido"}</span>
                      <span className="block text-xs text-muted-foreground">
                        {r.is_calendar ? "Calendário editorial" : FORMAT_LABEL[r.format]} · pedido por {r.requested_by_client} em {new Date(r.created_at).toLocaleDateString("pt-BR")}
                        {r.scheduled_for ? ` · para ${new Date(r.scheduled_for).toLocaleDateString("pt-BR")}` : ""}
                      </span>
                    </span>
                    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", st.color)}>{st.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )
      ) : list.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted-foreground">{tab === "pending" ? "Tudo em dia! Nenhum post esperando você." : "Nenhum post ainda."}</p>
      ) : (
        <>
          {pending.length > 1 && (
            <div className="flex flex-col items-center gap-2 px-2 sm:flex-row sm:justify-between">
              <p className="text-sm text-muted-foreground">Toque em um post e role para cima ou para baixo.</p>
              <Button onClick={() => setApprovingAll(true)} className="w-full bg-emerald-600 hover:bg-emerald-700 sm:w-auto">
                <CheckCheck className="mr-1.5 h-4 w-4" />Aprovar todos ({pending.length})
              </Button>
            </div>
          )}
          <div className="grid grid-cols-3 gap-0.5 sm:gap-1">
            {list.slice(0, shown).map((p) => (
              <button key={p.id} type="button" onClick={() => openFeed(p.id)} className="relative transition hover:opacity-90" aria-label="Abrir post">
                <PostThumb post={p} showStatus={tab === "all" || p.status !== "pending"} />
                {p.status === "pending" && tab === "all" && <span className="absolute inset-0 ring-2 ring-inset ring-amber-400" />}
              </button>
            ))}
          </div>
          {list.length > shown && (
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => setShown((s) => s + PAGE)}>Ver mais {Math.min(PAGE, list.length - shown)}</Button>
            </div>
          )}
        </>
      )}

      <RequestDialog token={token} open={asking} onOpenChange={setAsking} onSent={() => { refresh(); setTab("requests"); }} />
      <FeedDialog
        token={token} posts={feedPosts} startId={feed?.start} profile={profile} open={!!feed && feedPosts.length > 0} pendingCount={pending.length}
        onClose={() => setFeed(null)} onAnswered={refresh} onApproveAll={() => setApprovingAll(true)}
      />
      <ApproveAllDialog
        token={token} posts={pending} open={approvingAll} onOpenChange={setApprovingAll}
        onDone={async () => { setFeed(null); await refresh(); }}
      />
    </div>
  );
}

/** Todos os posts numa tela só, um embaixo do outro, como no Instagram */
function FeedDialog({ token, posts, startId, profile, open, pendingCount, onClose, onAnswered, onApproveAll }: {
  token: string; posts: SocialPost[]; startId?: string; profile: SocialProfile; open: boolean; pendingCount: number;
  onClose: () => void; onAnswered: () => Promise<void>; onApproveAll: () => void;
}) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const startAt = Math.max(0, posts.findIndex((p) => p.id === startId));
  // Post em que a tela deve ficar enquanto as artes em volta carregam; a pessoa rolou, solta
  const goal = useRef<{ id: string; smooth: boolean; until: number } | null>(null);

  const toGoal = useCallback(() => {
    if (goal.current && Date.now() > goal.current.until) goal.current = null;
    if (!goal.current || !root) return false;
    const el = root.querySelector<HTMLElement>(`[data-post="${goal.current.id}"]`);
    if (!el) return false;
    const top = root.scrollTop + el.getBoundingClientRect().top - root.getBoundingClientRect().top;
    root.scrollTo({ top, behavior: goal.current.smooth ? "smooth" : "auto" });
    return true;
  }, [root]);
  const goTo = useCallback((id: string, smooth = true) => {
    goal.current = { id, smooth, until: smooth ? Date.now() + 1500 : Infinity };
    toGoal();
  }, [toGoal]);

  useLayoutEffect(() => { if (root && startId) goTo(startId, false); }, [root, startId, goTo]);

  // Arte de um post acima que carrega muda a altura dele: compensa para a tela não pular
  const order = posts.map((p) => `${p.id}:${p.version}`).join();
  useEffect(() => {
    if (!root) return;
    const heights = new Map<Element, number>();
    const ro = new ResizeObserver(() => {
      const top = root.getBoundingClientRect().top;
      let above = 0;
      let grown = 0;
      root.querySelectorAll<HTMLElement>("[data-post]").forEach((el) => {
        const box = el.getBoundingClientRect();
        const diff = box.height - (heights.get(el) ?? box.height);
        heights.set(el, box.height);
        if (box.top - grown + box.height - diff <= top + 1) above += diff;
        grown += diff;
      });
      if (!toGoal() && above) root.scrollTop += above;
    });
    root.querySelectorAll("[data-post]").forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [root, order, toGoal]);

  const step = (dir: 1 | -1) => {
    if (!root) return;
    const top = root.getBoundingClientRect().top;
    const items = [...root.querySelectorAll<HTMLElement>("[data-post]")];
    const at = Math.max(0, items.findIndex((el) => el.getBoundingClientRect().bottom > top + 60));
    // No meio de um post, o botão de cima volta primeiro para o começo dele
    const inside = dir === -1 && items[at]?.getBoundingClientRect().top < top - 60;
    const target = items[inside ? at : at + dir];
    if (target?.dataset.post) goTo(target.dataset.post);
  };
  const release = () => { goal.current = null; };

  const answered = async (id: string, wasPending: boolean) => {
    // Segue para o próximo que ainda espera aprovação (primeiro para baixo, depois os que ficaram para trás)
    const at = posts.findIndex((p) => p.id === id);
    const next = [...posts.slice(at + 1), ...posts.slice(0, at)].find((p) => p.status === "pending");
    await onAnswered();
    if (!wasPending || !next) return;
    requestAnimationFrame(() => goTo(next.id));
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="flex h-[100dvh] max-w-[520px] flex-col gap-0 overflow-hidden p-0 sm:h-[94vh]"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-b px-4 pr-12">
          <DialogTitle className="text-base">Posts</DialogTitle>
          <DialogDescription className="text-xs">
            {pendingCount > 0 ? `${pendingCount} para aprovar` : "Nenhum esperando você"}
          </DialogDescription>
          {posts.length > 1 && (
            <div className="ml-auto flex gap-1">
              <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => step(-1)} aria-label="Post anterior"><ChevronUp className="h-5 w-5" /></Button>
              <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => step(1)} aria-label="Próximo post"><ChevronDown className="h-5 w-5" /></Button>
            </div>
          )}
        </div>
        <div
          ref={setRoot} onWheel={release} onTouchStart={release} onPointerDown={release} onKeyDown={release}
          className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]"
        >
          {root && posts.map((p, i) => (
            <FeedItem key={`${p.id}:${p.version}`} token={token} post={p} profile={profile} root={root} position={i} total={posts.length} preload={Math.abs(i - startAt) < 2} onAnswered={answered} />
          ))}
          <div className="space-y-3 px-4 py-8 text-center">
            <p className="text-sm text-muted-foreground">
              {pendingCount > 0 ? "Você chegou ao fim." : "Tudo respondido. Obrigado!"}
            </p>
            {pendingCount > 1 && (
              <Button onClick={onApproveAll} className="w-full bg-emerald-600 hover:bg-emerald-700">
                <CheckCheck className="mr-1.5 h-4 w-4" />Aprovar todos os que faltam ({pendingCount})
              </Button>
            )}
            <Button variant="outline" className="w-full" onClick={onClose}>Voltar para a lista</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FeedItem({ token, post, profile, root, position, total, preload, onAnswered }: {
  token: string; post: SocialPost; profile: SocialProfile; root: HTMLElement; position: number; total: number; preload: boolean;
  onAnswered: (id: string, wasPending: boolean) => void;
}) {
  const [mode, setMode] = useState<null | "changes" | "reject">(null);
  const [note, setNote] = useState("");
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) || "");
  const [sending, setSending] = useState(false);
  const [marks, setMarks] = useState<ImageMark[]>([]);
  const hasName = !!localStorage.getItem(NAME_KEY);
  // Dá para marcar na imagem quando o post tem alguma foto ou capa de vídeo
  const canMark = post.media.some(canMarkMedia);
  const filled = filledMarks(marks);
  const isPending = post.status === "pending";
  const canRevert = post.status === "approved" && (post.stage === "to_schedule" || post.stage === "scheduled") && post.publish_status !== "publishing";

  // Só carrega a arte perto da tela; ao sair, guarda a altura para a rolagem não pular
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(preload);
  const height = useRef<number | undefined>(undefined);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting && el.offsetHeight) height.current = el.offsetHeight;
      setNear(e.isIntersecting);
    }, { root, rootMargin: "120% 0px" });
    // Vídeo toca só quando está na tela (senão o som de um continua no próximo)
    const play = new IntersectionObserver(([e]) => {
      el.querySelectorAll("video").forEach((v) => {
        if (e.intersectionRatio < 0.4) v.pause();
        else if (v.autoplay) v.play().catch(() => undefined);
      });
    }, { root, threshold: [0, 0.4] });
    io.observe(el);
    play.observe(el);
    return () => { io.disconnect(); play.disconnect(); };
  }, [root]);
  const showMedia = near || mode !== null;

  const answer = async (decision: "approve" | "changes" | "reject") => {
    // O nome pode ter sido informado em outro post desta mesma tela
    const author = (localStorage.getItem(NAME_KEY) || name).trim();
    if (!author) return toast.error("Informe seu nome");
    setSending(true);
    try {
      await api(`/api/task-portal/${token}/social/${post.id}/answer`, {
        method: "POST", auth: false, body: {
          decision, note: decision === "approve" ? undefined : note, author_name: author, device: deviceInfo(),
          marks: decision === "approve" ? undefined : filled.map(({ id, media, x, y, text }) => ({ id, media, x, y, text })),
        },
      });
      localStorage.setItem(NAME_KEY, author);
      toast.success(decision === "approve" ? "Post aprovado!" : decision === "changes" ? "Ajuste enviado para a equipe" : "Post reprovado. A equipe foi avisada.");
      setMode(null); setNote(""); setMarks([]);
      onAnswered(post.id, isPending);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao enviar");
    } finally {
      setSending(false);
    }
  };

  const nameField = !hasName && <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Seu nome" aria-label="Seu nome" maxLength={120} />;

  return (
    <section data-post={post.id} aria-label={`Post ${position + 1} de ${total}`} className="space-y-4 border-b-8 border-muted px-4 py-4">
      <div className="flex items-center justify-between gap-2">
        <StatusPill status={post.status} />
        <span className="text-xs text-muted-foreground">
          {post.format === "carousel" ? `Carrossel · ${post.media.length} itens` : FORMAT_LABEL[post.format]}
          {post.version > 1 ? ` · versão ${post.version}` : ""} · {position + 1} de {total}
        </span>
      </div>

      <div ref={box} style={showMedia ? undefined : { height: height.current ?? 560 }}>
        {showMedia && (mode !== null && canMark ? (
          <ImageMarks
            media={post.media} marks={marks} onChange={setMarks} canAdd author={name}
            hint="Toque na imagem no ponto que quer mudar e escreva a nota."
          />
        ) : <InstagramPreview post={post} profile={profile} />)}
      </div>

      {post.scheduled_for && (
        <p className="text-center text-xs text-muted-foreground">
          Publicação prevista: {new Date(post.scheduled_for).toLocaleString("pt-BR", { day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" })}
        </p>
      )}

      {mode !== null && (isPending || canRevert) ? (
        <div className="space-y-2 rounded-lg border p-3">
          {nameField}
          <p className="text-sm font-medium">{mode === "changes" ? "O que precisa ajustar?" : "Por que reprovou?"}</p>
          {post.stage === "scheduled" && <p className="text-xs text-amber-700 dark:text-amber-400">Este post já estava agendado. A equipe será avisada para segurar a publicação.</p>}
          {canMark && <p className="text-xs text-muted-foreground">Escreva aqui ou marque os pontos direto na imagem acima.</p>}
          <Textarea
            autoFocus rows={4} value={note} onChange={(e) => setNote(e.target.value)} maxLength={5000}
            placeholder={mode === "changes" ? "Ex: trocar a foto 2 e corrigir o preço na legenda" : "Ex: não combina com a campanha deste mês"}
          />
          <div className="flex gap-2">
            <Button onClick={() => answer(mode)} disabled={sending || (!note.trim() && !filled.length)} className={mode === "reject" ? "bg-red-600 hover:bg-red-700" : undefined}>
              {sending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{mode === "changes" ? "Enviar ajuste" : "Reprovar post"}
            </Button>
            <Button variant="ghost" onClick={() => setMode(null)}>Voltar</Button>
          </div>
        </div>
      ) : isPending ? (
        <div className="space-y-3 rounded-lg border p-3">
          {nameField}
          <div className="grid grid-cols-3 gap-2">
            <Button onClick={() => answer("approve")} disabled={sending} className="bg-emerald-600 px-2 hover:bg-emerald-700">
              {sending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />}Aprovar
            </Button>
            <Button variant="outline" onClick={() => setMode("changes")} disabled={sending} className="px-2"><Pencil className="mr-1.5 h-4 w-4" />Ajustar</Button>
            <Button variant="outline" onClick={() => setMode("reject")} disabled={sending} className="px-2 text-red-600 hover:text-red-700"><ThumbsDown className="mr-1.5 h-4 w-4" />Reprovar</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2 rounded-lg border p-3 text-sm">
          {post.answered_by_name && (
            <p><b>{post.answered_by_name}</b> <span className="text-muted-foreground">respondeu em {post.answered_at ? new Date(post.answered_at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : ""}</span></p>
          )}
          {post.client_note && <p className="whitespace-pre-wrap break-words">"{post.client_note}"</p>}
          {!!post.marks?.length && near && (
            <div className="pt-1">
              <p className="mb-2 text-xs font-medium text-muted-foreground">Notas na imagem</p>
              <ImageMarks media={post.media} marks={post.marks} />
            </div>
          )}
          {post.status !== "approved" && <p className="text-xs text-muted-foreground">A equipe vai mandar uma nova versão aqui.</p>}
          {canRevert && (
            <div className="space-y-2 border-t pt-2">
              <p className="text-xs text-muted-foreground">Aprovou por engano ou quer mudar algo?</p>
              <div className="grid grid-cols-2 gap-2">
                <Button size="sm" variant="outline" onClick={() => setMode("changes")}><Pencil className="mr-1.5 h-4 w-4" />Pedir ajuste</Button>
                <Button size="sm" variant="outline" onClick={() => setMode("reject")} className="text-red-600 hover:text-red-700"><ThumbsDown className="mr-1.5 h-4 w-4" />Reprovar</Button>
              </div>
            </div>
          )}
        </div>
      )}

      {position < total - 1 && (
        <p className="flex items-center justify-center gap-1 text-xs text-muted-foreground"><ChevronDown className="h-3.5 w-3.5" />Role para ver o próximo</p>
      )}
    </section>
  );
}

function ApproveAllDialog({ token, posts, open, onOpenChange, onDone }: {
  token: string; posts: SocialPost[]; open: boolean; onOpenChange: (v: boolean) => void; onDone: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [sending, setSending] = useState(false);
  // A lista fica como estava ao abrir: post que chegar depois não é aprovado sem ser visto
  const [seen, setSeen] = useState<{ id: string; version: number }[]>([]);
  useEffect(() => {
    if (!open) return;
    setName(localStorage.getItem(NAME_KEY) || "");
    setSeen(posts.map(({ id, version }) => ({ id, version })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const send = async () => {
    setSending(true);
    try {
      const r = await api<{ approved: number; skipped: number }>(`/api/task-portal/${token}/social/approve-all`, {
        method: "POST", auth: false, body: { posts: seen, author_name: name, device: deviceInfo() },
      });
      localStorage.setItem(NAME_KEY, name.trim());
      toast.success(r.approved === 1 ? "1 post aprovado!" : `${r.approved} posts aprovados!`, {
        description: r.skipped ? `${r.skipped} mudaram enquanto você olhava e não foram aprovados.` : undefined,
      });
      onOpenChange(false);
      await onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao aprovar");
    } finally {
      setSending(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={(v) => !sending && onOpenChange(v)}>
      <AlertDialogContent className="max-w-[calc(100vw-2rem)] rounded-lg sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>Aprovar {seen.length} posts de uma vez?</AlertDialogTitle>
          <AlertDialogDescription>
            Vale só para os que estão esperando você. Os que você pediu para ajustar ou reprovou não mudam.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Seu nome" aria-label="Seu nome" maxLength={120} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={sending}>Voltar</AlertDialogCancel>
          <Button onClick={send} disabled={sending || !name.trim() || !seen.length} className="bg-emerald-600 hover:bg-emerald-700">
            {sending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CheckCheck className="mr-1.5 h-4 w-4" />}Aprovar {seen.length}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RequestDialog({ token, open, onOpenChange, onSent }: { token: string; open: boolean; onOpenChange: (v: boolean) => void; onSent?: () => void }) {
  const [kind, setKind] = useState<"post" | "calendar">("post");
  const [format, setFormat] = useState<SocialFormat>("image");
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [date, setDate] = useState("");
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) || "");
  const [sending, setSending] = useState(false);
  useEffect(() => { if (open) { setTitle(""); setBrief(""); setDate(""); setKind("post"); setFormat("image"); } }, [open]);
  const send = async () => {
    setSending(true);
    try {
      await api(`/api/task-portal/${token}/social/requests`, {
        method: "POST", auth: false,
        body: { kind, format: kind === "post" ? format : undefined, title, brief, desired_date: date || null, author_name: name, device: deviceInfo() },
      });
      localStorage.setItem(NAME_KEY, name.trim());
      toast.success("Pedido enviado! Acompanhe em Meus pedidos");
      onOpenChange(false);
      onSent?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao enviar");
    } finally {
      setSending(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogTitle>O que você precisa?</DialogTitle>
        <DialogDescription>A equipe recebe o pedido e você acompanha por aqui quando as artes chegarem para aprovar.</DialogDescription>
        <div className="min-w-0 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {([["post", "Um conteúdo"], ["calendar", "Calendário editorial"]] as const).map(([v, l]) => (
              <Button key={v} type="button" variant={kind === v ? "default" : "outline"} onClick={() => setKind(v)}>{l}</Button>
            ))}
          </div>
          {kind === "post" && (
            <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Tipo de conteúdo">
              {(["image", "carousel", "reels", "story"] as SocialFormat[]).map((f) => {
                const Icon = FORMAT_ICON[f];
                return (
                  <button key={f} type="button" role="radio" aria-checked={format === f} onClick={() => setFormat(f)}
                    className={cn("flex flex-col items-center gap-1 rounded-md border p-2 text-xs", format === f ? "border-primary bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted")}>
                    <Icon className="h-5 w-5" />{f === "image" ? "Post" : FORMAT_LABEL[f]}
                  </button>
                );
              })}
            </div>
          )}
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200}
            placeholder={kind === "calendar" ? "Ex: Calendário de janeiro" : "Ex: Post da promoção de sábado"} />
          <Textarea rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} maxLength={5000}
            placeholder={kind === "calendar" ? "Temas, datas importantes, quantos posts por semana..." : "Detalhes: texto, preço, foto que quer usar..."} />
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground" htmlFor="rq-date">{kind === "calendar" ? "A partir de quando" : "Para quando"} (opcional)</label>
            <Input id="rq-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Seu nome" />
          <Button className="w-full" onClick={send} disabled={sending || !title.trim() || !name.trim()}>
            {sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Enviar pedido
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
