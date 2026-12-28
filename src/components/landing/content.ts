import { BarChart3, Briefcase, LucideIcon, Megaphone, MessageSquare, PenTool } from "lucide-react";

/** Textos da página pública: dores, módulos, planos e dúvidas */

export const PAINS: [string, string][] = [
  ["O cliente chamou à noite. De manhã, já tinha fechado com outro.", "A IA responde na hora, tira a dúvida, coleta os dados e deixa a visita marcada para a equipe."],
  ["O vendedor saiu e levou as conversas no celular dele.", "As conversas ficam na empresa. Você bloqueia o acesso e passa os clientes para outra pessoa, com o histórico."],
  ["O lead do anúncio ficou três dias numa planilha.", "Ele cai direto no funil, já com um responsável do rodízio e a origem registrada."],
  ["\"Fiquei de retornar e esqueci.\"", "Cada contato tem um próximo passo com data. O dia começa pela lista de quem respondeu, está atrasado ou é para hoje."],
  ["Dois atendentes responderam a mesma pessoa. Com preços diferentes.", "A conversa tem dono. Todos veem quem está atendendo e podem deixar anotações que o cliente não vê."],
  ["No fim do mês, ninguém sabe quem ligou para quem.", "O relatório junta ligações do chat, das negociações e da carteira, por vendedor e por dia."],
];

export const AI_SOLVES: [string, string][] = [
  ["Responde com o que é da sua empresa", "Você envia PDF, planilha, site ou texto. Ela consulta esse material antes de responder."],
  ["Entende áudio, foto e documento", "O cliente manda do jeito que está acostumado, sem precisar digitar tudo."],
  ["Não transfere sem os dados", "Você define os campos obrigatórios, como nome, CNPJ ou cidade. Ela pede e confere antes de passar adiante."],
  ["Coloca a venda para andar", "Pode agendar, criar tarefa e abrir a negociação no funil durante a conversa."],
  ["Chama uma pessoa na hora certa", "O cliente pediu um atendente? Ela transfere e avisa o responsável pelo WhatsApp."],
  ["Trabalha no horário que você escolher", "Só à noite e no fim de semana, por exemplo. Ou 24 horas, todos os dias."],
];

export const MODULES: { area: string; icon: LucideIcon; bg: string; fg: string; items: [string, string][] }[] = [
  { area: "Atendimento", icon: MessageSquare, bg: "#2b55d9", fg: "#fff", items: [
    ["Chat com vários atendentes", "Vários números e usuários na mesma tela, com transferência e filtro por colaborador."],
    ["Departamentos", "Vendas, suporte e financeiro, cada um com a sua fila."],
    ["Respostas rápidas e tags", "Mensagens prontas e etiquetas para achar e separar conversas."],
    ["Mensagens agendadas", "Escreva agora e envie no dia e na hora certos."],
    ["Secretária IA nos grupos", "Acompanha grupos de WhatsApp, percebe pedidos e avisa o responsável."],
  ] },
  { area: "Vendas e CRM", icon: Briefcase, bg: "#23794b", fg: "#fff", items: [
    ["Negociações", "Funis em quadro, com etapas, campos e motivos de perda do seu jeito."],
    ["Carteira de clientes (SDR)", "Lista de trabalho do dia, próximo passo e distribuição entre a equipe."],
    ["Empresas", "Cadastro com histórico de ligações, contatos e negociações."],
    ["Propostas e catálogo", "Monte a proposta no card e o cliente aprova pelo link."],
    ["Agenda, tarefas e projetos", "Conecta com o Google Agenda e tem link para o cliente abrir pedidos."],
  ] },
  { area: "Captação e disparos", icon: Megaphone, bg: "#f7a24b", fg: "#101b3b", items: [
    ["Formulários e webhooks", "Leads do seu site, Zapier ou Make entram direto no funil."],
    ["Leads do Facebook e Instagram", "Os formulários dos seus anúncios chegam sem planilha."],
    ["Campanhas", "Por lista ou tag, com horário, intervalo e pausas."],
    ["Sequências", "Mensagens em cadência por WhatsApp ou e-mail. Na carteira, param quando o contato responde."],
    ["Pesquisas e NPS", "Descubra a satisfação e peça indicações por um link."],
  ] },
  { area: "Gestão", icon: BarChart3, bg: "#7355d1", fg: "#fff", items: [
    ["Relatório operacional", "Conversas, vendas e ligações por pessoa, com gráfico por dia."],
    ["Produtividade por funil", "O que cada um fez em pós-venda, cadastro ou vendas."],
    ["Supervisor IA", "Analisa os atendimentos e mostra onde a equipe pode melhorar."],
    ["Permissões", "Defina as telas, os números e os funis de cada usuário."],
    ["Claude ligado ao CRM", "Consulte e organize negociações conversando com o Claude."],
  ] },
  { area: "Extras", icon: PenTool, bg: "#101b3b", fg: "#fff", items: [
    ["Assinatura digital", "O contrato vai pelo WhatsApp e volta assinado, com registro de cada ação."],
    ["Teleatendimento", "Grave a reunião com consentimento e receba transcrição, resumo e tarefas."],
    ["Social Mídia", "Criação, aprovação do cliente e publicação de posts. Contratado à parte."],
  ] },
];

export const PLANS = [
  { name: "Starter", desc: "Para pequenas empresas e empreendedores", price: "R$ 480", period: "por mês", items: ["1 conexão de WhatsApp", "4 usuários", "Chat centralizado", "CRM com Kanban", "Lembretes e agendamentos", "Chatbot de triagem", "30 assinaturas de documentos por mês", "IA cobrada à parte (OpenAI ou Gemini)"] },
  { name: "Business", desc: "Para empresas com equipe comercial", price: "Sob consulta", items: ["3 conexões de WhatsApp", "8 usuários", "Tudo do Starter", "Departamentos e setores", "Distribuição de leads", "Secretária IA nos grupos", "Disparos em massa", "Consulta à IA no chat"] },
  { name: "Premium", desc: "Para quem quer a IA atendendo", price: "Sob consulta", items: ["6 conexões de WhatsApp", "20 usuários", "Tudo do Business", "Agentes de IA especializados", "Transferência entre IA e equipe", "Base de conhecimento da IA", "Resumos e análise das conversas", "Relatórios gerenciais", "Assinaturas ilimitadas", "Suporte prioritário"] },
  { name: "Enterprise", desc: "Para operações grandes ou com filiais", price: "Sob consulta", items: ["Conexões ilimitadas", "Usuários ilimitados", "Tudo do Premium", "Implantação dedicada", "Multi-filiais", "SLA e suporte 24/7"] },
];

export const FAQ: [string, string][] = [
  ["Preciso trocar o número do meu WhatsApp?", "Na conexão por QR Code, não: você usa o número que já tem e o aplicativo continua no celular. Na API oficial, o número passa pelo cadastro da Meta. A nossa equipe avalia com você o melhor caminho antes de mudar qualquer coisa."],
  ["Qual a diferença entre a API oficial e o QR Code?", "A API oficial é da própria Meta, usa templates aprovados e é a mais indicada para disparos. O QR Code conecta mais rápido e permite texto livre, mas não é uma conexão oficial, e disparos exagerados podem bloquear o número. Você pode usar as duas, em números diferentes."],
  ["A IA vai falar qualquer coisa para o meu cliente?", "Ela segue as instruções e os documentos que você coloca, e você testa antes de ligar. Como toda IA, pode errar. Por isso qualquer atendente assume a conversa com um clique, e você escolhe quando ela deve chamar uma pessoa."],
  ["O que é cobrado além do plano?", "O consumo da IA é cobrado pela OpenAI ou pelo Google, na sua chave. Na API oficial, a Meta cobra pelos templates enviados, conforme a tabela dela. O Social Mídia é um módulo à parte."],
  ["Como os leads do meu site entram no sistema?", "Você pode usar o formulário do próprio sistema, com um link, ou ligar o formulário que já existe no site por webhook. Escolhe o funil, a etapa e quem recebe, e o lead aparece como negociação."],
  ["Já tenho uma planilha de clientes. Dá para trazer?", "Sim. Empresas e contatos da carteira entram por planilha do Excel, e o gestor distribui entre os vendedores."],
  ["Funciona no celular?", "Sim. Funciona no navegador do computador, do celular e do tablet, e dá para instalar na tela inicial."],
  ["Como funciona o teste?", "São 7 dias, sem cartão de crédito. Você deixa seus dados e a nossa equipe entra em contato para liberar o acesso e ajudar na configuração."],
];
