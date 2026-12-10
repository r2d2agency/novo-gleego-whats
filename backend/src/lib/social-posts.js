import { query } from '../db.js';
import { logError } from '../logger.js';

/**
 * Social Mídia: posts (foto, carrossel, Reels) que a equipe sobe para o cliente aprovar
 * no link do quadro. O cliente aprova, pede ajuste ou reprova (com motivo).
 * Ao mandar nova versão, a anterior vai para o histórico.
 */
export const SOCIAL_FORMATS = ['image', 'carousel', 'reels'];
export const SOCIAL_STATUSES = ['pending', 'approved', 'changes_requested', 'rejected'];

let ready = null;
export function ensureSocialSchema() {
  if (!ready) {
    ready = (async () => {
      for (const sql of [
        `ALTER TABLE task_boards ADD COLUMN IF NOT EXISTS social_enabled BOOLEAN DEFAULT false`,
        `ALTER TABLE task_boards ADD COLUMN IF NOT EXISTS social_handle VARCHAR(60)`,
        `ALTER TABLE task_boards ADD COLUMN IF NOT EXISTS social_notified_at TIMESTAMPTZ`,
        `CREATE TABLE IF NOT EXISTS social_posts (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id UUID NOT NULL,
          board_id UUID NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
          created_by UUID,
          format VARCHAR(20) NOT NULL DEFAULT 'image',
          caption TEXT,
          scheduled_for TIMESTAMPTZ,
          status VARCHAR(20) NOT NULL DEFAULT 'pending',
          client_note TEXT,
          answered_by_name VARCHAR(120),
          answered_at TIMESTAMPTZ,
          version INT NOT NULL DEFAULT 1,
          archived_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )`,
        `CREATE INDEX IF NOT EXISTS idx_social_posts_board ON social_posts(board_id, created_at DESC)`,
        `ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS scheduled_done_at TIMESTAMPTZ`,
        `ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS scheduled_done_by UUID`,
        `CREATE TABLE IF NOT EXISTS social_post_media (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          post_id UUID NOT NULL REFERENCES social_posts(id) ON DELETE CASCADE,
          url TEXT NOT NULL,
          mimetype VARCHAR(100),
          position INT NOT NULL DEFAULT 0
        )`,
        `CREATE INDEX IF NOT EXISTS idx_social_post_media_post ON social_post_media(post_id)`,
        `CREATE TABLE IF NOT EXISTS social_post_versions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          post_id UUID NOT NULL REFERENCES social_posts(id) ON DELETE CASCADE,
          version INT NOT NULL,
          format VARCHAR(20),
          caption TEXT,
          media JSONB,
          status VARCHAR(20),
          client_note TEXT,
          answered_by_name VARCHAR(120),
          answered_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )`,
        `CREATE INDEX IF NOT EXISTS idx_social_post_versions_post ON social_post_versions(post_id)`,
      ]) {
        await query(sql);
      }
    })().catch((e) => {
      ready = null;
      logError('[social] schema', e);
      throw e;
    });
  }
  return ready;
}

/** Posts do quadro com mídias (e histórico, se pedido) */
export async function loadPosts(boardId, { status, ids, withHistory = false, limit = 300 } = {}) {
  await ensureSocialSchema();
  const params = [boardId];
  let where = 'p.board_id = $1 AND p.archived_at IS NULL';
  if (status === 'to_schedule') {
    where += ` AND p.status = 'approved' AND p.scheduled_done_at IS NULL`;
  } else if (status && status !== 'all') {
    params.push(status);
    where += ` AND p.status = $${params.length}`;
  }
  if (ids) {
    params.push(ids);
    where += ` AND p.id = ANY($${params.length}::uuid[])`;
  }
  params.push(limit);
  const r = await query(
    `SELECT p.id, p.format, p.caption, p.scheduled_for, p.status, p.client_note, p.answered_by_name, p.answered_at,
            p.version, p.created_at, p.updated_at, p.scheduled_done_at,
            (SELECT u.name FROM users u WHERE u.id = p.scheduled_done_by) AS scheduled_done_by_name,
            COALESCE((SELECT json_agg(json_build_object('id', m.id, 'url', m.url, 'mimetype', m.mimetype) ORDER BY m.position)
                        FROM social_post_media m WHERE m.post_id = p.id), '[]') AS media
            ${withHistory ? `, COALESCE((SELECT json_agg(json_build_object('version', v.version, 'caption', v.caption, 'media', v.media,
                 'status', v.status, 'client_note', v.client_note, 'answered_by_name', v.answered_by_name, 'answered_at', v.answered_at)
                 ORDER BY v.version DESC) FROM social_post_versions v WHERE v.post_id = p.id), '[]') AS history` : ''}
       FROM social_posts p
      WHERE ${where}
      ORDER BY COALESCE(p.scheduled_for, p.created_at) DESC, p.created_at DESC
      LIMIT $${params.length}`,
    params
  );
  return r.rows;
}

export async function socialCounts(boardId) {
  await ensureSocialSchema();
  const r = await query(
    `SELECT status, COUNT(*)::int AS n FROM social_posts WHERE board_id = $1 AND archived_at IS NULL GROUP BY status`,
    [boardId]
  );
  const out = { pending: 0, approved: 0, changes_requested: 0, rejected: 0, total: 0, to_schedule: 0 };
  for (const row of r.rows) {
    out[row.status] = row.n;
    out.total += row.n;
  }
  const s = await query(
    `SELECT COUNT(*)::int AS n FROM social_posts WHERE board_id = $1 AND archived_at IS NULL AND status = 'approved' AND scheduled_done_at IS NULL`,
    [boardId]
  );
  out.to_schedule = s.rows[0].n;
  return out;
}

export async function saveMedia(postId, media) {
  await query(`DELETE FROM social_post_media WHERE post_id = $1`, [postId]);
  for (const [i, m] of media.entries()) {
    await query(
      `INSERT INTO social_post_media (post_id, url, mimetype, position) VALUES ($1, $2, $3, $4)`,
      [postId, m.url, m.mimetype || null, i]
    );
  }
}

/** Confere formato x mídias. Devolve { error } ou { media } já limpas */
export function validateMedia(format, list) {
  const media = (Array.isArray(list) ? list : [])
    .filter((m) => m && /^(https?:\/\/[^\s]+|\/uploads\/[^\s]+)$/.test(String(m.url || '')))
    .map((m) => ({ url: String(m.url).slice(0, 2000), mimetype: String(m.mimetype || '').slice(0, 100) }))
    .slice(0, 20);
  const isVideo = (m) => m.mimetype.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(m.url);
  if (!SOCIAL_FORMATS.includes(format)) return { error: 'Formato inválido' };
  if (!media.length) return { error: 'Envie a imagem ou o vídeo do post' };
  if (format === 'image' && media.length !== 1) return { error: 'Post de foto tem uma imagem só. Para várias, use carrossel.' };
  if (format === 'carousel' && media.length < 2) return { error: 'Carrossel precisa de pelo menos 2 itens' };
  if (format === 'carousel' && media.length > 20) return { error: 'Carrossel aceita até 20 itens' };
  if (format === 'reels' && (media.length !== 1 || !isVideo(media[0]))) return { error: 'Reels precisa de um vídeo' };
  return { media };
}
