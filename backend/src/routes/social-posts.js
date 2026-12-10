import express from 'express';
import fs from 'fs';
import path from 'path';
import { query } from '../db.js';
import { authenticate } from '../middleware/auth.js';
import { logError } from '../logger.js';
import { getUserOrg, canManage } from './task-boards.js';
import { ensureSocialSchema, loadPosts, socialCounts, saveMedia, validateMedia } from '../lib/social-posts.js';
import { notifyBoardClient } from '../lib/task-client-events.js';

/** Social Mídia (lado da equipe): posts para o cliente aprovar no link do quadro */
const router = express.Router();
router.use(authenticate);

async function boardFor(req, res, boardId) {
  const org = await getUserOrg(req.userId);
  if (!org) { res.status(403).json({ error: 'Sem organização' }); return null; }
  await ensureSocialSchema();
  const r = await query(`SELECT * FROM task_boards WHERE id = $1 AND organization_id = $2`, [boardId, org.organization_id]);
  const board = r.rows[0];
  if (!board) { res.status(404).json({ error: 'Quadro não encontrado' }); return null; }
  if (!board.is_global && board.created_by !== req.userId && !canManage(org.role)) {
    res.status(403).json({ error: 'Sem acesso a este quadro' });
    return null;
  }
  return { org, board };
}

async function postFor(req, res) {
  await ensureSocialSchema();
  const r = await query(`SELECT * FROM social_posts WHERE id = $1 AND archived_at IS NULL`, [req.params.id]);
  const post = r.rows[0];
  if (!post) { res.status(404).json({ error: 'Post não encontrado' }); return null; }
  const ctx = await boardFor(req, res, post.board_id);
  return ctx ? { ...ctx, post } : null;
}

const cleanDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

router.get('/boards/:boardId/posts', async (req, res) => {
  try {
    const ctx = await boardFor(req, res, req.params.boardId);
    if (!ctx) return;
    const [posts, counts] = await Promise.all([
      loadPosts(ctx.board.id, { status: req.query.status, withHistory: true }),
      socialCounts(ctx.board.id),
    ]);
    res.json({ posts, counts });
  } catch (error) {
    logError('[social] list', error);
    res.status(500).json({ error: error.message });
  }
});

router.post('/boards/:boardId/posts', async (req, res) => {
  try {
    const ctx = await boardFor(req, res, req.params.boardId);
    if (!ctx) return;
    const b = req.body || {};
    const v = validateMedia(b.format, b.media);
    if (v.error) return res.status(400).json({ error: v.error });
    const ins = await query(
      `INSERT INTO social_posts (organization_id, board_id, created_by, format, caption, scheduled_for)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [ctx.board.organization_id, ctx.board.id, req.userId, b.format, String(b.caption || '').slice(0, 2200) || null, cleanDate(b.scheduled_for)]
    );
    await saveMedia(ins.rows[0].id, v.media);
    if (ctx.board.social_enabled) await notifyBoardClient(ctx.board.id, 'Tem post novo para você aprovar no Social Mídia.', { path: '?aba=social' });
    const [post] = await loadPosts(ctx.board.id, { ids: [ins.rows[0].id], withHistory: true });
    res.status(201).json(post);
  } catch (error) {
    logError('[social] create', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * Editar. Se o cliente já respondeu (ou se pedir new_version), a versão atual vai para o
 * histórico e o post volta para "aguardando aprovação".
 */
router.put('/posts/:id', async (req, res) => {
  try {
    const ctx = await postFor(req, res);
    if (!ctx) return;
    const { post, board } = ctx;
    const b = req.body || {};
    const format = b.format || post.format;
    const changesContent = b.media !== undefined || b.caption !== undefined || b.format !== undefined;
    let media = null;
    if (b.media !== undefined || b.format !== undefined) {
      const current = b.media !== undefined ? b.media
        : (await query(`SELECT url, mimetype FROM social_post_media WHERE post_id = $1 ORDER BY position`, [post.id])).rows;
      const v = validateMedia(format, current);
      if (v.error) return res.status(400).json({ error: v.error });
      media = v.media;
    }
    const newVersion = changesContent && (b.new_version === true || post.status !== 'pending');
    if (newVersion) {
      const old = await query(`SELECT url, mimetype FROM social_post_media WHERE post_id = $1 ORDER BY position`, [post.id]);
      await query(
        `INSERT INTO social_post_versions (post_id, version, format, caption, media, status, client_note, answered_by_name, answered_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [post.id, post.version, post.format, post.caption, JSON.stringify(old.rows), post.status, post.client_note, post.answered_by_name, post.answered_at]
      );
    }
    await query(
      `UPDATE social_posts SET
          format = $2,
          caption = CASE WHEN $3::boolean THEN $4 ELSE caption END,
          scheduled_for = CASE WHEN $5::boolean THEN $6::timestamptz ELSE scheduled_for END,
          version = version + CASE WHEN $7::boolean THEN 1 ELSE 0 END,
          status = CASE WHEN $7::boolean THEN 'pending' ELSE status END,
          client_note = CASE WHEN $7::boolean THEN NULL ELSE client_note END,
          answered_by_name = CASE WHEN $7::boolean THEN NULL ELSE answered_by_name END,
          answered_at = CASE WHEN $7::boolean THEN NULL ELSE answered_at END,
          updated_at = NOW()
        WHERE id = $1`,
      [post.id, format, b.caption !== undefined, String(b.caption || '').slice(0, 2200) || null,
       b.scheduled_for !== undefined, cleanDate(b.scheduled_for), newVersion]
    );
    if (media) await saveMedia(post.id, media);
    if (newVersion && board.social_enabled) await notifyBoardClient(board.id, 'Tem post novo para você aprovar no Social Mídia.', { path: '?aba=social' });
    const [out] = await loadPosts(board.id, { ids: [post.id], withHistory: true });
    res.json(out);
  } catch (error) {
    logError('[social] update', error);
    res.status(500).json({ error: error.message });
  }
});

// Marcar (ou desmarcar) como já agendado na rede social
router.post('/posts/:id/scheduled', async (req, res) => {
  try {
    const ctx = await postFor(req, res);
    if (!ctx) return;
    if (ctx.post.status !== 'approved') return res.status(400).json({ error: 'Só posts aprovados podem ser marcados como agendados' });
    const done = req.body?.done !== false;
    await query(
      `UPDATE social_posts SET scheduled_done_at = CASE WHEN $2 THEN NOW() ELSE NULL END,
              scheduled_done_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END WHERE id = $1`,
      [ctx.post.id, done, req.userId]
    );
    const [out] = await loadPosts(ctx.board.id, { ids: [ctx.post.id], withHistory: true });
    res.json(out);
  } catch (error) {
    logError('[social] scheduled', error);
    res.status(500).json({ error: error.message });
  }
});

// Baixar o arquivo original de um post (imagem ou vídeo), com nome organizado
const uploadsDir = path.join(process.cwd(), 'uploads');
router.get('/media/:mediaId/download', async (req, res) => {
  try {
    await ensureSocialSchema();
    if (!/^[0-9a-f-]{36}$/i.test(req.params.mediaId)) return res.status(404).json({ error: 'Arquivo não encontrado' });
    const m = await query(
      `SELECT m.url, m.position, p.id AS post_id, p.board_id, p.scheduled_for, p.created_at,
              (SELECT COUNT(*) FROM social_post_media x WHERE x.post_id = p.id)::int AS total
         FROM social_post_media m JOIN social_posts p ON p.id = m.post_id WHERE m.id = $1`,
      [req.params.mediaId]
    );
    const row = m.rows[0];
    if (!row) return res.status(404).json({ error: 'Arquivo não encontrado' });
    const ctx = await boardFor(req, res, row.board_id);
    if (!ctx) return;
    const name = path.basename(String(row.url).split(/[?#]/)[0]);
    const local = path.join(uploadsDir, name);
    const ext = path.extname(name) || '';
    const slug = String(ctx.board.social_handle || ctx.board.client_name || ctx.board.name || 'post')
      .toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'post';
    const day = new Date(row.scheduled_for || row.created_at).toISOString().slice(0, 10);
    const nice = `${slug}-${day}${row.total > 1 ? `-${row.position + 1}` : ''}${ext}`;
    if (/\/uploads\//.test(row.url) && name && fs.existsSync(local)) return res.download(local, nice);
    // Arquivo fora deste servidor: manda o endereço para baixar direto
    res.json({ url: row.url, filename: nice });
  } catch (error) {
    logError('[social] download', error);
    res.status(500).json({ error: error.message });
  }
});

router.delete('/posts/:id', async (req, res) => {
  try {
    const ctx = await postFor(req, res);
    if (!ctx) return;
    await query(`UPDATE social_posts SET archived_at = NOW() WHERE id = $1`, [ctx.post.id]);
    res.json({ ok: true });
  } catch (error) {
    logError('[social] delete', error);
    res.status(500).json({ error: error.message });
  }
});

export default router;
