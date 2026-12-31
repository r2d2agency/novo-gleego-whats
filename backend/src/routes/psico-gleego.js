/** Conexão com a agenda do Psico Gleego: do agente de IA e da pessoa logada. */
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { query } from '../db.js';
import { logError } from '../logger.js';
import {
  PsicoError, callPsico, deleteConnection, describeConnection, getConnection, saveConnection, saveMessageTemplate,
} from '../lib/psico-gleego.js';

const router = Router();
router.use(authenticate);

const handle = (fn) => async (req, res) => {
  try {
    const member = await query('SELECT organization_id FROM organization_members WHERE user_id = $1 LIMIT 1', [req.userId]);
    const organizationId = member.rows[0]?.organization_id;
    if (!organizationId) return res.status(403).json({ error: 'Usuário não pertence a uma organização' });
    res.json(await fn(req, organizationId));
  } catch (error) {
    if (error instanceof PsicoError) return res.status(error.code === 'NAO_ENCONTRADO' ? 404 : 400).json({ error: error.message, codigo: error.code });
    logError('psico_gleego.route_error', error);
    res.status(500).json({ error: 'Erro na conexão com o Psico Gleego' });
  }
};

/** O agente precisa ser da organização de quem pede. */
async function agentOwner(req, organizationId) {
  const result = await query('SELECT id FROM ai_agents WHERE id::text = $1 AND organization_id = $2', [req.params.agentId, organizationId]);
  if (!result.rows[0]) throw new PsicoError('Agente não encontrado', 'NAO_ENCONTRADO');
  return { agentId: result.rows[0].id };
}
const userOwner = async (req) => ({ userId: req.userId });

for (const [path, ownerOf] of [['/agents/:agentId', agentOwner], ['/me', userOwner]]) {
  router.get(path, handle(async (req, org) => describeConnection(org, await ownerOf(req, org))));
  router.put(path, handle(async (req, org) => {
    const owner = await ownerOf(req, org);
    await saveConnection(org, owner, req.body || {});
    return describeConnection(org, owner);
  }));
  router.delete(path, handle(async (req, org) => {
    await deleteConnection(org, await ownerOf(req, org));
    return { connected: false };
  }));
}

router.put('/agents/:agentId/modelo', handle(async (req, org) => {
  const owner = await agentOwner(req, org);
  await saveMessageTemplate(org, owner.agentId, req.body?.tipo, req.body?.template);
  return describeConnection(org, owner);
}));

// Agenda da clínica no período, só das agendas liberadas para a pessoa
router.get('/me/agenda', handle(async (req, org) => {
  const connection = await getConnection(org, { userId: req.userId });
  if (!connection) throw new PsicoError('Agenda não conectada', 'NAO_CONECTADO');
  return callPsico(connection, '/agenda', { params: { inicio: String(req.query.inicio || ''), fim: String(req.query.fim || '') } });
}));

export default router;
