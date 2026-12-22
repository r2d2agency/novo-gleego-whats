/**
 * Agentes especialistas: um agente consulta outros antes de responder ao cliente.
 * Usado no WhatsApp e no chat de teste, para os dois se comportarem igual.
 */
import { query } from '../db.js';
import { logInfo, logError } from '../logger.js';
import { callAI } from './ai-caller.js';
import { getAgentAIConfig } from './ai-config.js';
import { buildKnowledgePrompt } from './knowledge-processor.js';

const TOOL_NAME = 'consult_specialist_agent';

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

/** Agentes que este pode consultar: todos os ativos, ou só os escolhidos na configuração. */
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
    const when = config.allow_all === false
      ? rules.find((r) => r.agent_id === row.id)?.topic_description?.trim()
      : '';
    return { agent: row, label, when: when || '' };
  });
}

/** Trecho das instruções que diz ao agente quem são os especialistas e quando chamar. */
export function buildSpecialistsPrompt(specialists) {
  if (specialists.length === 0) return '';
  const list = specialists.map(({ agent, label, when }) => {
    const about = agent.description?.trim() || agent.system_prompt?.trim().slice(0, 150) || 'Agente especialista';
    return `- ${label}: ${about}${when ? ` | Consulte quando: ${when}` : ''}`;
  }).join('\n');
  return `\n\n[AGENTES ESPECIALISTAS]\nVocê pode consultar estes colegas com a ferramenta ${TOOL_NAME}:\n${list}\n`
    + `- Quando o assunto for de um deles, consulte ANTES de responder. Faça isso também antes de dizer que não sabe ou que vai verificar.\n`
    + `- Se a pergunta envolver mais de um assunto, consulte cada especialista.\n`
    + `- Na pergunta, inclua o contexto necessário: o especialista não vê a conversa.\n`
    + `- Responda você mesmo ao cliente, com as suas palavras. Não diga que consultou outro agente.\n[FIM DOS ESPECIALISTAS]`;
}

export function buildSpecialistTool(specialists) {
  return {
    type: 'function',
    function: {
      name: TOOL_NAME,
      description: 'Consulta um agente especialista da equipe e devolve a informação dele. Veja a lista e quando usar em [AGENTES ESPECIALISTAS].',
      parameters: {
        type: 'object',
        properties: {
          agent_name: { type: 'string', enum: specialists.map((s) => s.label), description: 'Nome do especialista' },
          question: { type: 'string', description: 'Pergunta completa, com o contexto da conversa necessário para responder' },
        },
        required: ['agent_name', 'question'],
      },
    },
  };
}

/** Executa a consulta. Só alcança os agentes liberados para este agente. */
export async function consultSpecialist(agent, organizationId, args = {}) {
  const question = String(args.question || '').trim();
  if (!question) return 'Informe a pergunta para o especialista.';
  try {
    const specialists = await getSpecialists(agent, organizationId);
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
