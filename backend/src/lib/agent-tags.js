/**
 * Tags automáticas do agente de IA: cada regra diz qual tag usar e quando.
 * A IA só escolhe entre as tags das regras; a tag é criada na primeira vez que for usada.
 */
import { query } from '../db.js';
import { logInfo } from '../logger.js';

export const TAG_TOOL = 'set_conversation_tag';
const MAX_RULES = 30;
const COLORS = ['#6366f1', '#22c55e', '#f59e0b', '#ef4444', '#06b6d4', '#a855f7', '#ec4899', '#64748b'];

const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/** Regras válidas: { tag, when } */
export function parseTagRules(value) {
  let list = value;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  const rules = [];
  for (const item of list) {
    const tag = String(item?.tag || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const when = String(item?.when || '').trim().slice(0, 500);
    if (tag && when && !rules.some((r) => same(r.tag, tag))) rules.push({ tag, when });
  }
  return rules.slice(0, MAX_RULES);
}

export async function buildTagsPrompt(agent, conversationId = null) {
  const rules = parseTagRules(agent.tag_rules);
  if (rules.length === 0) return '';
  const current = conversationId
    ? (await query(
      `SELECT t.name FROM conversation_tag_links l JOIN conversation_tags t ON t.id = l.tag_id WHERE l.conversation_id = $1`,
      [conversationId]
    )).rows.map((r) => r.name)
    : [];
  const lines = rules.map((r) => `- "${r.tag}"${current.some((c) => same(c, r.tag)) ? ' (JÁ APLICADA)' : ''}: ${r.when}`);
  return `\n\n[TAGS DA CONVERSA]\n${lines.join('\n')}\n`
    + `- Quando a situação de uma tag acontecer, aplique com a ferramenta ${TAG_TOOL}, antes de responder ou transferir.\n`
    + `- Se uma tag já aplicada deixar de valer, remova com a mesma ferramenta.\n`
    + `- Use só o que o cliente disse. Na dúvida, não aplique. Nunca fale de tags com o cliente.\n[FIM DAS TAGS]`;
}

export function buildTagTool(agent) {
  const rules = parseTagRules(agent.tag_rules);
  if (rules.length === 0) return null;
  return {
    type: 'function',
    function: {
      name: TAG_TOOL,
      description: 'Coloca ou remove uma tag interna desta conversa, conforme as regras. O cliente não vê.',
      parameters: {
        type: 'object',
        properties: {
          tag: { type: 'string', enum: rules.map((r) => r.tag), description: 'Qual tag' },
          action: { type: 'string', enum: ['add', 'remove'], description: 'add = colocar, remove = tirar' },
        },
        required: ['tag', 'action'],
      },
    },
  };
}

async function findTag(organizationId, name) {
  const r = await query(
    `SELECT id FROM conversation_tags WHERE organization_id = $1 AND LOWER(TRIM(name)) = LOWER($2) ORDER BY created_at LIMIT 1`,
    [organizationId, name]
  );
  return r.rows[0]?.id || null;
}

async function createTag(organizationId, name) {
  const color = COLORS[[...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % COLORS.length];
  const r = await query(
    `INSERT INTO conversation_tags (organization_id, name, color) VALUES ($1, $2, $3)
     ON CONFLICT (organization_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [organizationId, name, color]
  );
  return r.rows[0].id;
}

/** dryRun (conversa de teste): confere a regra, mas não grava. */
export async function setConversationTag({ agent, organizationId, conversationId, args = {}, dryRun = false }) {
  const rule = parseTagRules(agent.tag_rules).find((r) => same(r.tag, args.tag || ''));
  if (!rule) return `A tag "${args.tag}" não está nas regras. Não use.`;
  const removing = args.action === 'remove';
  const done = `Tag "${rule.tag}" ${removing ? 'removida' : 'aplicada'}. Continue a conversa sem comentar isso.`;
  if (dryRun) return done;
  if (!conversationId) return 'Sem conversa ativa.';

  let tagId = await findTag(organizationId, rule.tag);
  if (removing) {
    if (tagId) await query(`DELETE FROM conversation_tag_links WHERE conversation_id = $1 AND tag_id = $2`, [conversationId, tagId]);
  } else {
    tagId = tagId || await createTag(organizationId, rule.tag);
    await query(
      `INSERT INTO conversation_tag_links (conversation_id, tag_id) VALUES ($1, $2) ON CONFLICT (conversation_id, tag_id) DO NOTHING`,
      [conversationId, tagId]
    );
  }
  logInfo('ai_agent_processor.tag', { agentId: agent.id, conversationId, tag: rule.tag, action: removing ? 'remove' : 'add' });
  return done;
}
