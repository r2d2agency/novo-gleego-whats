/** Conexão com a agenda do Psico Gleego: do agente de IA e da pessoa logada. */
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { query } from '../db.js';
import { logError } from '../logger.js';
import { conversationNumber } from '../lib/chat-template.js';
import { getUserConnections, getUserOrganization } from '../lib/user-connections.js';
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

// Horários livres de uma agenda liberada para a pessoa
router.get('/me/horarios', handle(async (req, org) => callPsico(await myConnection(req, org), '/horarios', {
  params: { agenda_id: String(req.query.agenda_id || ''), data: String(req.query.data || '') },
})));

// ==================== AGENDA DENTRO DO CHAT ====================

async function myConnection(req, org) {
  const connection = await getConnection(org, { userId: req.userId });
  if (!connection) throw new PsicoError('Agenda não conectada', 'NAO_CONECTADO');
  return connection;
}

/** O telefone sai da conversa, e só de conversa que a pessoa acessa. */
async function conversationPhone(req) {
  const connectionIds = await getUserConnections(req.userId);
  const { rows } = await query(
    'SELECT contact_phone, remote_jid, is_group FROM conversations WHERE id::text = $1 AND connection_id = ANY($2)',
    [req.params.conversationId, connectionIds]
  );
  if (!rows[0]) throw new PsicoError('Conversa não encontrada', 'NAO_ENCONTRADO');
  const phone = !rows[0].is_group && conversationNumber(rows[0]);
  if (!phone) throw new PsicoError('Esta conversa não tem um telefone para agendar', 'SEM_TELEFONE');
  return phone;
}

/** Supervisor só acompanha: não altera a agenda. */
async function requireEditor(req) {
  if ((await getUserOrganization(req.userId))?.role === 'manager') {
    throw new PsicoError('Seu perfil só permite ver', 'SEM_PERMISSAO');
  }
}

router.get('/me/conversas/:conversationId', handle(async (req, org) => {
  const connection = await myConnection(req, org);
  return callPsico(connection, '/consultas', { params: { telefone: await conversationPhone(req) } });
}));

// Paciente cadastrado, pelo nome, nas agendas liberadas para a pessoa
router.get('/me/pacientes', handle(async (req, org) => callPsico(await myConnection(req, org), '/pacientes', {
  params: { busca: String(req.query.busca || '') },
})));

router.post('/me/conversas/:conversationId/consultas', handle(async (req, org) => {
  await requireEditor(req);
  const { agenda_id, data, hora, nome, modalidade, paciente_id, novo_paciente } = req.body || {};
  return callPsico(await myConnection(req, org), '/consultas', {
    body: { agenda_id, data, hora, nome, modalidade, paciente_id, novo_paciente, telefone: await conversationPhone(req) },
  });
}));

router.post('/me/conversas/:conversationId/consultas/:id/:acao', handle(async (req, org) => {
  const { id, acao } = req.params;
  if (!['remarcar', 'cancelar', 'confirmar'].includes(acao)) throw new PsicoError('Ação inválida', 'NAO_ENCONTRADO');
  await requireEditor(req);
  const { data, hora } = req.body || {};
  return callPsico(await myConnection(req, org), `/consultas/${encodeURIComponent(id)}/${acao}`, {
    body: { data, hora, telefone: await conversationPhone(req) },
  });
}));

export default router;
