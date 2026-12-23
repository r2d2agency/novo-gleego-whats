/**
 * Agentes especialistas: um agente consulta outros antes de responder ao cliente.
 * Usado no WhatsApp e no chat de teste, para os dois se comportarem igual.
 */
import { query } from '../db.js';
import { resetAttempts } from './agent-required-fields.js';
import { logInfo, logError } from '../logger.js';
import { callAI } from './ai-caller.js';
import { getAgentAIConfig } from './ai-config.js';
import { buildKnowledgePrompt } from './knowledge-processor.js';

const TOOL_NAME = 'consult_specialist_agent';
export const PASS_TOOL = 'transfer_to_agent';

function parseConfig(value) {
  if (typeof value !== 'string') return value || {};
  try { return JSON.parse(value) || {}; } catch { return {}; }
}

function hasCapability(agent) {
  const caps = agent.capabilities;
  const list = Array.isArray(caps) ? caps : String(caps || '').replace(/[{}"]/g, '').split(',');
  return list.map((c) => c.trim()).includes('call_agent');
}

const normalize = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/**
 * Agentes ligados a este: todos os ativos, ou só os escolhidos na configuração.
 * mode: 'consult' (pergunta e responde ele mesmo), 'transfer' (passa o cliente) ou 'both'.
 */
export async function getSpecialists(agent, organizationId) {
  if (!hasCapability(agent)) return [];
  const config = parseConfig(agent.call_agent_config);
  const params = [organizationId, agent.id];
  let filter = '';
  if (config.allow_all === false) {
    const ids = Array.isArray(config.allowed_agent_ids) ? config.allowed_agent_ids : [];
    if (ids.length === 0) return [];
    params.push(ids);
    filter = ' AND id = ANY($3::uuid[])';
  }
  const { rows } = await query(
    `SELECT * FROM ai_agents WHERE organization_id = $1 AND id <> $2 AND is_active = true${filter} ORDER BY name, id`,
    params
  );

  const rules = Array.isArray(config.rules) ? config.rules : [];
  const used = new Set();
  return rows.map((row) => {
    // Nome único, para a IA nunca chamar o agente errado
    let label = row.name.trim();
    for (let n = 2; used.has(normalize(label)); n++) label = `${row.name.trim()} (${n})`;
    used.add(normalize(label));
    const rule = config.allow_all === false ? rules.find((r) => r.agent_id === row.id) : null;
    const mode = ['transfer', 'both'].includes(rule?.mode) ? rule.mode : 'consult';
    return { agent: row, label, when: rule?.topic_description?.trim() || '', mode };
  });
}

const canConsult = (s) => s.mode !== 'transfer';
const canPass = (s) => s.mode !== 'consult';

const describe = (verb) => ({ agent, label, when }) => {
  const about = agent.description?.trim() || agent.system_prompt?.trim().slice(0, 150) || 'Agente especialista';
  return `- ${label}: ${about}${when ? ` | ${verb} quando: ${when}` : ''}`;
};

/** Trecho das instruções que diz ao agente quem são os colegas e quando chamar. */
export function buildSpecialistsPrompt(specialists) {
  const consult = specialists.filter(canConsult);
  const pass = specialists.filter(canPass);
  let prompt = '';
  if (consult.length > 0) {
    prompt += `\n\n[AGENTES ESPECIALISTAS]\nVocê pode consultar estes colegas com a ferramenta ${TOOL_NAME}:\n${consult.map(describe('Consulte')).join('\n')}\n`
      + '- Quando o assunto for de um deles, consulte ANTES de responder. Faça isso também antes de dizer que não sabe ou que vai verificar.\n'
      + '- Se a pergunta envolver mais de um assunto, consulte cada especialista.\n'
      + '- Na pergunta, inclua o contexto necessário: o especialista não vê a conversa.\n'
      + '- Responda você mesmo ao cliente, com as suas palavras. Não diga que consultou outro agente.\n[FIM DOS ESPECIALISTAS]';
  }
  if (pass.length > 0) {
    prompt += `\n\n[PRÓXIMOS AGENTES]\nVocê pode passar o cliente para estes colegas com a ferramenta ${PASS_TOOL}:\n${pass.map(describe('Passe')).join('\n')}\n`
      + '- Termine a sua parte e, quando for a hora do próximo, passe. O colega assume a conversa na mesma hora e recebe todo o histórico.\n'
      + '- Não anuncie a passagem nem peça para o cliente aguardar.\n'
      + '- Para falar com uma pessoa, use transfer_to_human, não esta ferramenta.\n[FIM DOS PRÓXIMOS AGENTES]';
  }
  return prompt;
}

/** Ferramentas de consultar e de passar, conforme o que foi liberado. */
export function buildSpecialistTools(specialists) {
  const tools = [];
  const consult = specialists.filter(canConsult);
  const pass = specialists.filter(canPass);
  if (consult.length > 0) {
    tools.push({
      type: 'function',
      function: {
        name: TOOL_NAME,
        description: 'Consulta um agente especialista da equipe e devolve a informação dele. Veja a lista e quando usar em [AGENTES ESPECIALISTAS].',
        parameters: {
          type: 'object',
          properties: {
            agent_name: { type: 'string', enum: consult.map((s) => s.label), description: 'Nome do especialista' },
            question: { type: 'string', description: 'Pergunta completa, com o contexto da conversa necessário para responder' },
          },
          required: ['agent_name', 'question'],
        },
      },
    });
  }
  if (pass.length > 0) {
    tools.push({
      type: 'function',
      function: {
        name: PASS_TOOL,
        description: 'Passa o cliente para outro agente de IA, que assume a conversa. Veja a lista e quando usar em [PRÓXIMOS AGENTES].',
        parameters: {
          type: 'object',
          properties: {
            agent_name: { type: 'string', enum: pass.map((s) => s.label), description: 'Nome do próximo agente' },
            summary: { type: 'string', description: 'Resumo para o colega: o que o cliente quer e o que já foi combinado' },
          },
          required: ['agent_name', 'summary'],
        },
      },
    });
  }
  return tools;
}

/**
 * Passa a conversa para outro agente liberado. Fica na mesma sessão, para manter o
 * histórico e os dados já coletados. Quem chama continua com session._passedTo.
 */
export async function passToAgent(agent, organizationId, session, args = {}) {
  if (!session) return 'Sem conversa ativa.';
  const options = (await getSpecialists(agent, organizationId)).filter(canPass);
  const found = options.find((s) => normalize(s.label) === normalize(args.agent_name));
  if (!found) return `Agente "${args.agent_name}" não disponível. Opções: ${options.map((s) => s.label).join(', ') || 'nenhuma'}.`;
  if (session.id) {
    await query(
      `UPDATE ai_agent_sessions
          SET agent_id = $2, origin_agent_id = COALESCE(origin_agent_id, $3), failure_count = 0
        WHERE id = $1`,
      [session.id, found.agent.id, agent.id]
    );
    session.origin_agent_id = session.origin_agent_id || agent.id;
    session.agent_id = found.agent.id;
  }
  await resetAttempts(session);
  session._passedTo = { agent: found.agent, from: agent.name, summary: String(args.summary || '').trim() };
  logInfo('ai_agent_processor.passed_to_agent', { sessionId: session.id, agentId: agent.id, nextAgentId: found.agent.id });
  return `Cliente passado para ${found.label}. Não escreva mais nada.`;
}

/** Instrução para o agente que acabou de receber a conversa. */
export function buildReceivedPrompt({ from, summary }) {
  return `\n\n[CONVERSA RECEBIDA]\nO agente "${from}" acabou de passar este cliente para você.${summary ? ` Resumo: ${summary}` : ''}\n`
    + 'Continue de onde parou: não cumprimente de novo, não peça o que já foi informado e responda à última mensagem do cliente.';
}

/** Executa a consulta. Só alcança os agentes liberados para este agente. */
export async function consultSpecialist(agent, organizationId, args = {}) {
  const question = String(args.question || '').trim();
  if (!question) return 'Informe a pergunta para o especialista.';
  try {
    const specialists = (await getSpecialists(agent, organizationId)).filter(canConsult);
    const found = specialists.find((s) => normalize(s.label) === normalize(args.agent_name));
    if (!found) {
      return `Especialista "${args.agent_name}" não disponível. Opções: ${specialists.map((s) => s.label).join(', ') || 'nenhuma'}.`;
    }

    const specialist = found.agent;
    const aiConfig = await getAgentAIConfig(specialist, organizationId);
    const systemPrompt = (specialist.system_prompt || 'Você é um assistente especialista.')
      + await buildKnowledgePrompt(specialist.id, question)
      + '\n\n[CONSULTA INTERNA]\nQuem pergunta é outro agente da equipe, não o cliente. Responda direto, só com a informação pedida, '
      + 'sem saudação e sem se apresentar. Se não tiver a informação, diga claramente que não tem; não invente.';

    // Sem ferramentas: um especialista não chama outro, para não entrar em círculo
    const result = await callAI(aiConfig, [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: question },
    ], {
      temperature: parseFloat(specialist.temperature) || 0.7,
      maxTokens: parseInt(specialist.max_tokens, 10) || 1000,
    });
    logInfo('ai_agents.specialist_consulted', { agentId: agent.id, specialistId: specialist.id, tokensUsed: result.tokensUsed });
    return result.content || 'O especialista não retornou resposta.';
  } catch (error) {
    logError('ai_agents.specialist_error', error, { agentId: agent.id, specialist: args.agent_name });
    return 'Não foi possível consultar o especialista agora. Não invente a informação.';
  }
}
