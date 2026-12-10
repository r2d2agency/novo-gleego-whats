import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { SocialFormat, SocialMedia, SocialPost, SocialStatus } from "@/components/social/InstagramPreview";

export type SocialCounts = Record<SocialStatus, number> & { total: number };
export type SocialPostInput = { format: SocialFormat; caption: string; scheduled_for: string | null; media: SocialMedia[] };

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
    remove: useMutation({
      mutationFn: (id: string) => api(`/api/social-posts/posts/${id}`, { method: "DELETE", auth: true }),
      onSuccess: done,
    }),
  };
}
