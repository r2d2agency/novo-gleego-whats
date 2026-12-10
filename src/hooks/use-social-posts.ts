import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, API_URL, getAuthToken } from "@/lib/api";
import type { SocialFormat, SocialMedia, SocialPost, SocialStatus } from "@/components/social/InstagramPreview";

export type SocialCounts = Record<SocialStatus, number> & { total: number; to_schedule: number };
export type SocialPostInput = { format: SocialFormat; caption: string; scheduled_for: string | null; media: SocialMedia[] };

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Baixa o arquivo original de um post (imagem ou vídeo) com o nome organizado */
export async function downloadSocialMedia(mediaId: string) {
  const res = await fetch(`${API_URL}/api/social-posts/media/${mediaId}/download`, {
    headers: { Authorization: `Bearer ${getAuthToken() || ""}` },
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error || "Não foi possível baixar o arquivo");
  }
  if ((res.headers.get("content-type") || "").includes("application/json")) {
    // Arquivo guardado fora deste servidor
    const { url, filename } = await res.json();
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error();
      saveBlob(await r.blob(), filename);
    } catch {
      window.open(url, "_blank", "noopener");
    }
    return;
  }
  const cd = res.headers.get("content-disposition") || "";
  const m = cd.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
  const name = m ? decodeURIComponent(m[1] || m[2]) : "arquivo";
  saveBlob(await res.blob(), name);
}

export function useSocialPosts(boardId: string | null) {
  return useQuery({
    queryKey: ["social-posts", boardId],
    queryFn: () => api<{ posts: SocialPost[]; counts: SocialCounts }>(`/api/social-posts/boards/${boardId}/posts`, { auth: true }),
    enabled: !!boardId,
    refetchInterval: 30000,
  });
}

export function useSocialPostMutations(boardId: string | null) {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ["social-posts", boardId] });
  return {
    create: useMutation({
      mutationFn: (body: SocialPostInput) => api<SocialPost>(`/api/social-posts/boards/${boardId}/posts`, { method: "POST", body, auth: true }),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: ({ id, ...body }: Partial<SocialPostInput> & { id: string; new_version?: boolean }) =>
        api<SocialPost>(`/api/social-posts/posts/${id}`, { method: "PUT", body, auth: true }),
      onSuccess: done,
    }),
    markScheduled: useMutation({
      mutationFn: ({ id, done }: { id: string; done: boolean }) =>
        api<SocialPost>(`/api/social-posts/posts/${id}/scheduled`, { method: "POST", body: { done }, auth: true }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/api/social-posts/posts/${id}`, { method: "DELETE", auth: true }),
      onSuccess: done,
    }),
  };
}
