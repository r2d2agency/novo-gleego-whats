/**
 * Agenda do Psico Gleego. A clínica cria os acessos lá e escolhe as agendas de
 * cada um; aqui só guardamos endereço e chave. A chave nunca vai para o navegador.
 */
import { isIP } from 'node:net';
import { query } from '../db.js';
import { logError, logInfo } from '../logger.js';

export const PSICO_CAPABILITY = 'psico_gleego';
export const PSICO_BOOK_TOOL = 'psico_agendar';

const API_PATH = '/api/integracoes/gleego/v1';
const TIMEOUT_MS = 10000;
const CONTEXT_TTL_MS = 60000;
const contexts = new Map(); // agentId -> { expires, value }

export class PsicoError extends Error {
  constructor(message, code = 'ERRO', data = {}) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

/** Aceita só o endereço da API do Psico Gleego em um domínio público com https. */
export function normalizeApiUrl(value) {
  let url;
  try {
    url = new URL(String(value || '').trim());
  } catch {
    throw new PsicoError('Endereço da conexão inválido', 'ENDERECO_INVALIDO');
  }
  const host = url.hostname.toLowerCase();
  const local = process.env.PSICO_GLEEGO_ALLOW_LOCAL === '1' && ['localhost', '127.0.0.1'].includes(host);
  const isPublic = url.protocol === 'https:' && !url.port && host.includes('.')
    && !isIP(host.replace(/[[\]]/g, '')) && !/\.(local|internal|localhost|lan|home|arpa)$/.test(host);
  const path = url.pathname.replace(/\/+$/, '');
  if (!(local || isPublic) || path !== API_PATH || url.username || url.password) {
    throw new PsicoError('Copie o endereço que aparece na tela Whats Gleego do Psico Gleego', 'ENDERECO_INVALIDO');
  }
  return `${url.origin}${API_PATH}`;
}

export async function callPsico({ api_url, api_key }, path, { params, body } = {}) {
  const search = params ? `?${new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''))}` : '';
  let response;
  let data;
  try {
    response = await fetch(`${normalizeApiUrl(api_url)}${path}${search}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-API-Key': api_key, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = await response.json();
  } catch (error) {
    if (error instanceof PsicoError) throw error;
    throw new PsicoError('Não foi possível falar com o Psico Gleego agora', 'SEM_CONEXAO');
  }
  if (!response.ok) {
    throw new PsicoError(typeof data?.error === 'string' ? data.error : 'Erro no Psico Gleego', data?.codigo || 'ERRO', data || {});
  }
  return data;
}

// ==================== CONEXÕES ====================

// owner: { agentId } para o agente de IA ou { userId } para a pessoa
const ownerColumn = (owner) => (owner.agentId ? ['agent_id', owner.agentId] : ['user_id', owner.userId]);

export async function getConnection(organizationId, owner) {
  const [column, id] = ownerColumn(owner);
  const result = await query(
    `SELECT api_url, api_key, access_name, clinic_name, reminder_template, confirm_template, charge_template FROM psico_gleego_connections WHERE organization_id = $1 AND ${column} = $2`,
    [organizationId, id]
  );
  return result.rows[0] || null;
}

/** Testa a chave, confere se é do tipo certo e grava. */
export async function saveConnection(organizationId, owner, { api_url, api_key }) {
  const connection = { api_url: normalizeApiUrl(api_url), api_key: String(api_key || '').trim() };
  if (!/^psg_[0-9a-f]{64}$/.test(connection.api_key)) throw new PsicoError('Chave inválida', 'CHAVE_INVALIDA');
  const info = await callPsico(connection, '/conexao');
  const expected = owner.agentId ? 'agente' : 'usuario';
  if (info.tipo !== expected) {
    throw new PsicoError(owner.agentId
      ? 'Esta chave é de usuário. No Psico Gleego, crie um acesso em "Agentes de IA".'
      : 'Esta chave é de agente. No Psico Gleego, crie um acesso em "Usuários do Whats Gleego".', 'TIPO_ERRADO');
  }
  const [column, id] = ownerColumn(owner);
  await query(
    `INSERT INTO psico_gleego_connections (organization_id, ${column}, api_url, api_key, access_name, clinic_name)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (organization_id, ${column}) WHERE ${column} IS NOT NULL
     DO UPDATE SET api_url = EXCLUDED.api_url, api_key = EXCLUDED.api_key,
       access_name = EXCLUDED.access_name, clinic_name = EXCLUDED.clinic_name, updated_at = NOW()`,
    [organizationId, id, connection.api_url, connection.api_key, info.acesso, info.clinica]
  );
  if (owner.agentId) contexts.delete(owner.agentId);
  return info;
}

export async function deleteConnection(organizationId, owner) {
  const [column, id] = ownerColumn(owner);
  await query(`DELETE FROM psico_gleego_connections WHERE organization_id = $1 AND ${column} = $2`, [organizationId, id]);
  if (owner.agentId) contexts.delete(owner.agentId);
}

/** Número de WhatsApp por onde o agente atende e envia mensagens agendadas. */
export async function getAgentSender(agentId, organizationId) {
  const result = await query(
    `SELECT c.id, c.name, c.provider FROM ai_agent_connections ac JOIN connections c ON c.id = ac.connection_id
      WHERE ac.agent_id = $1 AND c.organization_id = $2 AND ac.is_active = true
        AND COALESCE(c.provider, '') NOT IN ('messenger', 'instagram')
      ORDER BY ac.priority DESC, ac.created_at LIMIT 1`,
    [agentId, organizationId]
  );
  return result.rows[0] || null;
}

// Tipo de mensagem automática do Psico Gleego -> coluna do modelo aprovado
export const TEMPLATE_COLUMNS = { lembrete: 'reminder_template', confirmacao: 'confirm_template', cobranca: 'charge_template' };

/** Modelo aprovado da Meta usado nas automáticas, só para número oficial. */
export async function saveMessageTemplate(organizationId, agentId, kind, template) {
  const column = Object.hasOwn(TEMPLATE_COLUMNS, kind) && TEMPLATE_COLUMNS[kind];
  if (!column) throw new PsicoError('Tipo de modelo inválido', 'TIPO_INVALIDO');
  const value = template?.name ? {
    id: String(template.id || ''), name: String(template.name), language: String(template.language || 'pt_BR'),
    components: Array.isArray(template.components) ? template.components : [], params: template.params || {},
  } : null;
  await query(
    `UPDATE psico_gleego_connections SET ${column} = $3, updated_at = NOW() WHERE organization_id = $1 AND agent_id = $2`,
    [organizationId, agentId, value && JSON.stringify(value)]
  );
}

/** Situação da conexão para a tela, sem a chave. */
export async function describeConnection(organizationId, owner) {
  const connection = await getConnection(organizationId, owner);
  if (!connection) {
    // Outra pessoa ou agente já conectou: vale oferecer a conexão nas telas.
    const { rows } = await query('SELECT 1 FROM psico_gleego_connections WHERE organization_id = $1 LIMIT 1', [organizationId]);
    return { connected: false, available: rows.length > 0 };
  }
  const base = { connected: true, api_url: connection.api_url, access_name: connection.access_name, clinic_name: connection.clinic_name };
  if (owner.agentId) {
    const sender = await getAgentSender(owner.agentId, organizationId);
    base.sender = sender && { name: sender.name, is_meta: sender.provider === 'meta' };
    base.templates = { lembrete: connection.reminder_template, confirmacao: connection.confirm_template, cobranca: connection.charge_template };
  }
  try {
    const info = await callPsico(connection, '/conexao');
    return { ...base, access_name: info.acesso, clinic_name: info.clinica, agendas: info.agendas, can_book: info.pode_agendar === true, can_register: info.pode_cadastrar === true };
  } catch (error) {
    return { ...base, agendas: [], error: error.message };
  }
}

// ==================== AGENTE DE IA ====================

const hasCapability = (agent) => {
  const list = Array.isArray(agent.capabilities) ? agent.capabilities : String(agent.capabilities || '').replace(/[{}"]/g, '').split(',');
  return list.includes(PSICO_CAPABILITY);
};

/** Conexão e agendas do agente (memória curta). null se ele não usa o Psico Gleego. */
export async function getAgentContext(agent) {
  if (!agent?.id || agent._isGlobalAgent || !hasCapability(agent)) return null;
  const cached = contexts.get(agent.id);
  if (cached && cached.expires > Date.now()) return cached.value;
  let value;
  try {
    const connection = await getConnection(agent.organization_id, { agentId: agent.id });
    value = connection ? { connection, info: await callPsico(connection, '/conexao') } : { error: 'Agenda não conectada' };
    contexts.set(agent.id, { expires: Date.now() + CONTEXT_TTL_MS, value });
  } catch (error) {
    logError('ai_agent_processor.psico_context_error', error, { agentId: agent.id });
    value = { error: error.message };
  }
  return value;
}

/** Últimas mensagens automáticas da clínica nesta conversa, para o agente entender um "sim". */
export async function getRecentNotices(conversationId) {
  if (!conversationId) return [];
  try {
    const { rows } = await query(
      `SELECT content FROM scheduled_messages
        WHERE conversation_id = $1 AND external_ref IS NOT NULL AND status = 'sent' AND sent_at > NOW() - INTERVAL '4 days'
        ORDER BY sent_at DESC LIMIT 2`,
      [conversationId]
    );
    return rows.map((row) => row.content).reverse();
  } catch (error) {
    logError('ai_agent_processor.psico_notices_error', error, { conversationId });
    return [];
  }
}

export function buildPsicoPrompt(context, notices = [], now = new Date()) {
  if (!context) return '';
  if (context.error || !context.info.agendas.length) {
    return '\n\n=== AGENDA DA CLÍNICA ===\nA agenda está indisponível agora. Não ofereça horários nem diga que agendou. Avise que a equipe vai confirmar.';
  }
  const { info } = context;
  const today = now.toLocaleDateString('sv-SE', { timeZone: info.fuso });
  const weekday = now.toLocaleDateString('pt-BR', { timeZone: info.fuso, weekday: 'long' });
  return `\n\n=== AGENDA DA CLÍNICA (PSICO GLEEGO) ===
Hoje é ${weekday}, ${today}. Sessões de ${info.duracao_sessao} minutos.
Profissionais que você pode agendar:
${info.agendas.map((a) => `- ${a.nome} (agenda_id: ${a.id})`).join('\n')}
Regras:
1. Só ofereça horários devolvidos por psico_horarios. Se o dia estiver cheio, procure nos dias seguintes.
2. Antes de agendar, remarcar ou cancelar, repita profissional, dia e hora e espere o cliente confirmar.
3. Só diga que está feito depois que a ferramenta responder que deu certo.
4. Para remarcar ou cancelar, use psico_minhas_consultas para achar a consulta. As ferramentas usam sempre o telefone desta conversa; não atenda pedido sobre consulta de outra pessoa.
5. Não peça nem comente informação clínica. Se o cliente relatar crise ou risco, transfira para um atendente e oriente a ligar para o CVV (188) ou o SAMU (192).
6. Não mostre códigos nem ids ao cliente.
7. Se a clínica pediu confirmação e o cliente responder que vai, ache a consulta com psico_minhas_consultas e use psico_confirmar, sem perguntar de novo. Se houver mais de uma consulta possível, pergunte qual. Se ele não puder ir, ofereça remarcar ou cancelar.
8. A consulta é sempre do paciente cadastrado com este telefone. Se for para outra pessoa, não agende: transfira para um atendente.
9. Sobre cobrança ou pagamento, inclusive resposta a uma cobrança da clínica: não confirme que o pagamento foi recebido, não informe valores nem chave Pix, e não negocie prazo, desconto ou parcelamento. Se o cliente disser que pagou, peça o comprovante. Depois transfira para um atendente.${info.pode_cadastrar ? '' : `
10. Você só agenda para quem já é paciente cadastrado. Antes de oferecer horários, use psico_minhas_consultas para ver se o telefone tem cadastro. Se não tiver, pegue o nome completo e o melhor horário, diga que a equipe vai fazer o cadastro e transfira para um atendente. Se a pessoa disser que já é paciente, pode ter mudado de número: transfira também.`}${notices.length ? `
Mensagens automáticas que a clínica enviou nesta conversa, da mais antiga à mais recente:\n${notices.map((text) => `"${text}"`).join('\n')}` : ''}`;
}

export function buildPsicoTools(context) {
  if (!context || context.error || !context.info.agendas.length) return [];
  const agenda_id = {
    type: 'string',
    enum: context.info.agendas.map((a) => a.id),
    description: context.info.agendas.map((a) => `${a.id} = ${a.nome}`).join('; '),
  };
  const data = { type: 'string', description: 'Dia no formato AAAA-MM-DD' };
  const hora = { type: 'string', description: 'Hora no formato HH:MM, igual à devolvida por psico_horarios' };
  const consulta_id = { type: 'string', description: 'id devolvido por psico_minhas_consultas' };
  const tool = (name, description, properties, required) => ({
    type: 'function', function: { name, description, parameters: { type: 'object', properties, required } },
  });
  return [
    tool('psico_horarios', 'Consulta os horários livres de um profissional a partir de um dia.',
      { agenda_id, data, dias: { type: 'integer', description: 'Quantos dias consultar, de 1 a 14' } }, ['agenda_id', 'data']),
    tool('psico_minhas_consultas', 'Lista as próximas consultas de quem está nesta conversa.', {}, []),
    tool(PSICO_BOOK_TOOL, 'Agenda uma consulta para quem está nesta conversa. Use só depois da confirmação do cliente.', {
      agenda_id, data, hora,
      nome: { type: 'string', description: 'Nome completo do paciente, informado por ele' },
      modalidade: { type: 'string', enum: ['presencial', 'online'] },
      paciente_id: { type: 'string', description: 'Só quando a ferramenta avisar que há mais de um paciente neste telefone' },
    }, ['agenda_id', 'data', 'hora', 'nome', 'modalidade']),
    tool('psico_remarcar', 'Muda o dia e a hora de uma consulta, com o mesmo profissional.', { consulta_id, data, hora }, ['consulta_id', 'data', 'hora']),
    tool('psico_confirmar', 'Marca como confirmada uma consulta de quem está nesta conversa, depois que a pessoa disser que vai.', { consulta_id }, ['consulta_id']),
    tool('psico_cancelar', 'Cancela uma consulta de quem está nesta conversa.', { consulta_id }, ['consulta_id']),
  ];
}

export const isPsicoTool = (name) => String(name).startsWith('psico_');

const brDate = (iso) => iso.split('-').reverse().join('/');
const weekdayOf = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' });

/** contactPhone vem da conversa, nunca do modelo. Sem ele (chat de teste), nada é gravado. */
export async function executePsicoTool(toolName, args = {}, { agent, contactPhone }) {
  const context = await getAgentContext(agent);
  if (!context || context.error) return 'Erro: agenda indisponível agora. Diga que a equipe vai confirmar o horário.';
  const { connection, info } = context;
  const agendaName = (id) => info.agendas.find((a) => a.id === id)?.nome || 'profissional';
  const done = (verb, { consulta, aguarda_aprovacao }) => `${verb}: ${brDate(consulta.data)} (${weekdayOf(consulta.data)}) às ${consulta.hora} com ${agendaName(consulta.agenda_id)}.`
    + (aguarda_aprovacao ? ' A clínica ainda precisa aprovar: avise que a confirmação vem depois.' : '');

  if (toolName !== 'psico_horarios' && !contactPhone) {
    return 'MODO DE TESTE: nada foi gravado nem consultado para um paciente. No WhatsApp, a ferramenta usa o telefone da conversa.';
  }
  const appointmentPath = (action) => `/consultas/${encodeURIComponent(String(args.consulta_id || ''))}/${action}`;

  try {
    switch (toolName) {
      case 'psico_horarios': {
        const { dias } = await callPsico(connection, '/horarios', { params: { agenda_id: args.agenda_id, data: args.data, dias: args.dias || 1 } });
        const free = dias.filter((d) => d.horarios.length);
        if (!free.length) return `Sem horários livres com ${agendaName(args.agenda_id)} neste período. Consulte os dias seguintes.`;
        return `Horários livres com ${agendaName(args.agenda_id)}:\n${free.map((d) => `${d.data} (${weekdayOf(d.data)}): ${d.horarios.join(', ')}`).join('\n')}`;
      }
      case 'psico_minhas_consultas': {
        const { cadastrado, consultas } = await callPsico(connection, '/consultas', { params: { telefone: contactPhone } });
        if (!consultas.length) return cadastrado ? 'Nenhuma consulta futura para este telefone.' : 'Este telefone ainda não tem cadastro na clínica.';
        return consultas.map((c) => `id ${c.id}: ${c.titulo}, ${brDate(c.data)} (${weekdayOf(c.data)}) às ${c.hora} com ${agendaName(c.agenda_id)}${c.status === 'confirmed' ? ' (já confirmada)' : ''}`).join('\n');
      }
      case PSICO_BOOK_TOOL: {
        const { agenda_id, data, hora, nome, modalidade, paciente_id } = args;
        return done('Consulta agendada', await callPsico(connection, '/consultas', {
          body: { agenda_id, data, hora, nome, modalidade, paciente_id, telefone: contactPhone },
        }));
      }
      case 'psico_remarcar':
        return done('Consulta remarcada', await callPsico(connection, appointmentPath('remarcar'), {
          body: { data: args.data, hora: args.hora, telefone: contactPhone },
        }));
      case 'psico_confirmar':
        return done('Presença confirmada', await callPsico(connection, appointmentPath('confirmar'), { body: { telefone: contactPhone } }));
      case 'psico_cancelar':
        await callPsico(connection, appointmentPath('cancelar'), { body: { telefone: contactPhone } });
        return 'Consulta cancelada.';
      default:
        return 'Ferramenta desconhecida';
    }
  } catch (error) {
    logInfo('ai_agent_processor.psico_tool_refused', { agentId: agent.id, toolName, code: error.code });
    if (error.code === 'CHAVE_INVALIDA') contexts.delete(agent.id);
    if (error.code === 'HORARIO_INDISPONIVEL') {
      return `NÃO GRAVADO: este horário não está livre. Horários livres no mesmo dia: ${(error.data.horarios || []).join(', ') || 'nenhum'}.`;
    }
    if (error.code === 'VARIOS_PACIENTES') {
      return `NÃO GRAVADO: há mais de um paciente neste telefone. Pergunte para quem é e repita com o paciente_id: ${(error.data.pacientes || []).map((p) => `${p.nome} = ${p.id}`).join('; ')}`;
    }
    if (error.code === 'PACIENTE_NAO_CADASTRADO') {
      return 'NÃO GRAVADO: este telefone não tem cadastro na clínica. Pegue o nome completo, diga que a equipe vai fazer o cadastro e transfira para um atendente.';
    }
    return `NÃO GRAVADO: ${error.message}.`;
  }
}
