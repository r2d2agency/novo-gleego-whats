import { ReactNode } from "react";
import { Bot, CalendarClock, Check, FileSignature, FileText, Phone, User } from "lucide-react";
import { cn } from "@/lib/utils";

/** Telas de exemplo da página pública. Reproduzem o sistema com dados fictícios. */

export function Screen({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("lp-screen", className)}>
      <div className="flex min-h-[46px] items-center justify-between gap-3 border-b border-[var(--lp-line)] px-4 py-2">
        <span className="font-semibold">{title}</span>
        {aside && <span className="text-right text-[13px] text-[var(--lp-text)]">{aside}</span>}
      </div>
      {children}
    </div>
  );
}

function Pill({ children, bg = "#e8edfb", color = "#24449f" }: { children: ReactNode; bg?: string; color?: string }) {
  return <span className="inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold" style={{ background: bg, color }}>{children}</span>;
}
const PURPLE = { bg: "#ece6fb", color: "#54379f" };
const ORANGE = { bg: "#fdecd6", color: "#87480a" };
const GREEN = { bg: "#dff3e5", color: "#1f6a42" };

function Bubble({ mine, who, time, delay, children }: { mine?: boolean; who?: string; time?: string; delay?: number; children: ReactNode }) {
  return (
    <div className={cn("lp-bubble w-fit", mine ? "lp-out" : "lp-in", delay !== undefined && "lp-arrive")} style={delay !== undefined ? { animationDelay: `${delay}s` } : undefined}>
      {who && <span className="block text-xs font-bold text-[#54379f]">{who}</span>}
      {children}
      {time && <span className="ml-2 text-xs text-[var(--lp-text)]">{time}</span>}
    </div>
  );
}

export function HeroScreen() {
  return (
    <div className="relative pb-16 sm:pb-12">
      <Screen title="Marina Alves" aside={<Pill {...PURPLE}>IA atendendo</Pill>}>
        <div className="space-y-2.5 p-4">
          <Bubble time="21:47" delay={0.3}>Oi! Vi no site. Vocês instalam ar-condicionado em apartamento?</Bubble>
          <Bubble mine who="Bia, assistente virtual" time="21:47" delay={1}>Oi, Marina! Instalamos sim. São quantos aparelhos e em qual bairro?</Bubble>
          <Bubble time="21:49" delay={1.7}>Dois, em Moema. Queria pra semana que vem</Bubble>
          <Bubble mine who="Bia, assistente virtual" time="21:49" delay={2.4}>Tenho visita na terça às 10h ou na quarta às 14h. Qual fica melhor?</Bubble>
          <Bubble time="21:50" delay={3.1}>Terça às 10h</Bubble>
        </div>
      </Screen>
      <div className="lp-arrive absolute -bottom-1 right-2 w-[270px] rounded-xl bg-white p-4 text-sm leading-snug text-[var(--lp-ink)] shadow-2xl sm:-right-5" style={{ animationDelay: "3.8s" }}>
        <div className="flex items-center justify-between"><b>Nova negociação</b><Pill {...GREEN}>Visita marcada</Pill></div>
        <p className="mt-1.5">Marina Alves, 2 aparelhos, Moema</p>
        <p className="mt-1 flex items-center gap-1.5 text-[13px] text-[var(--lp-text)]"><CalendarClock className="h-4 w-4" /> Terça, 10h, com Rafael</p>
      </div>
    </div>
  );
}

export function LeadScreen() {
  return (
    <Screen title="Leads do formulário do site" aside="Hoje">
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        <div className="rounded-lg bg-[var(--lp-paper)] p-4">
          <b>Peça seu orçamento</b>
          {[["Nome", "Marina Alves"], ["WhatsApp", "(11) 90000-0000"], ["O que você precisa?", "Instalar 2 aparelhos"]].map(([l, v]) => (
            <div key={l} className="mt-3"><span className="text-xs text-[var(--lp-text)]">{l}</span><div className="rounded-md border border-[var(--lp-line)] bg-white px-3 py-2">{v}</div></div>
          ))}
        </div>
        <div>
          <b>O que acontece depois do envio</b>
          <ul className="mt-3 space-y-3">
            {["Entra no funil Comercial, etapa Novo lead", "Vai para o próximo vendedor do rodízio: Rafael", "Fica com a origem registrada: site", "Pode sair em planilha, com filtro por dia"].map((t) => (
              <li key={t} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--lp-green)]" />{t}</li>
            ))}
          </ul>
        </div>
      </div>
    </Screen>
  );
}

export function AiChatScreen() {
  return (
    <Screen title="Marina Alves" aside={<Pill {...PURPLE}>IA: Pré-Atendimento</Pill>}>
      <div className="space-y-2.5 p-4">
        <Bubble time="21:52">Vocês atendem sábado?</Bubble>
        <Bubble mine who="Bia, assistente virtual" time="21:52">Atendemos sábado das 8h às 13h. Para reservar, me diz seu CPF, por favor?</Bubble>
        <Bubble time="21:53">Claro, 000.000.000-00</Bubble>
        <div className="rounded-lg border-l-4 border-[var(--lp-orange)] bg-[#fff6ea] px-3 py-2">
          <b>Anotação para a equipe</b><br />Nome, CPF e bairro coletados. Quer 2 aparelhos, visita na terça às 10h.
        </div>
        <p className="text-center text-[13px]">Conversa passou da IA para <b>Rafael</b>, com o histórico</p>
      </div>
    </Screen>
  );
}

export function WalletScreen() {
  const rows: [string, string, string, typeof GREEN][] = [
    ["Marina Alves", "Respondeu ontem à noite", "Respondeu", GREEN],
    ["Condomínio Aurora", "Ligar às 9h30", "Para hoje", { bg: "#e8edfb", color: "#24449f" }],
    ["Padaria Dona Lúcia", "Retorno era sexta", "Atrasado", ORANGE],
    ["Clínica Bem Viver", "Pediu contato por WhatsApp", "Para hoje", { bg: "#e8edfb", color: "#24449f" }],
  ];
  return (
    <Screen title="Carteira (SDR): Meu dia" aside="4 contatos para agir">
      <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-[var(--lp-line)] px-4 py-2.5 text-[13px]">
        <b>Responderam 1</b><span>Atrasados 1</span><span>Para hoje 2</span>
      </div>
      {rows.map(([n, d, s, c]) => (
        <div key={n} className="flex items-center gap-3 border-b border-[var(--lp-line)] px-4 py-3 last:border-0">
          <Phone className="h-4 w-4 shrink-0 text-[var(--lp-blue)]" />
          <div className="min-w-0 flex-1"><b className="block truncate">{n}</b><span className="text-[13px] text-[var(--lp-text)]">{d}</span></div>
          <Pill {...c}>{s}</Pill>
        </div>
      ))}
    </Screen>
  );
}

export function KanbanScreen() {
  const cols: [string, string, [string, string, string][]][] = [
    ["Novo lead", "#2b55d9", [["Clínica Bem Viver", "Manutenção", "Aline"]]],
    ["Visita marcada", "#7355d1", [["Marina Alves", "2 aparelhos", "Rafael"], ["Condomínio Aurora", "Área comum", "Aline"]]],
    ["Proposta", "#f7a24b", [["Padaria Dona Lúcia", "Câmara fria", "Rafael"]]],
  ];
  return (
    <Screen title="Negociações: funil Comercial" aside="Todos os vendedores">
      <div className="overflow-x-auto" tabIndex={0} aria-label="Exemplo do quadro de negociações">
        <div className="grid min-w-[540px] grid-cols-3 gap-3 bg-[var(--lp-paper)] p-3">
          {cols.map(([t, c, cards]) => (
            <div key={t}>
              <div className="border-t-4 pb-2 pt-2 font-semibold" style={{ borderColor: c }}>{t} <span className="font-normal text-[var(--lp-text)]">{cards.length}</span></div>
              {cards.map(([n, d, v]) => (
                <div key={n} className={cn("mb-2 rounded-lg border bg-white p-3", n === "Marina Alves" ? "border-2 border-[var(--lp-purple)]" : "border-[var(--lp-line)]")}>
                  <b>{n}</b><p className="text-[13px] text-[var(--lp-text)]">{d}</p>
                  <p className="mt-2 flex items-center gap-1 text-[13px]"><User className="h-3.5 w-3.5" />{v}</p>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </Screen>
  );
}

export function ContractScreen() {
  return (
    <Screen title="Proposta e contrato: Marina Alves" aside={<Pill {...GREEN}>Assinado</Pill>}>
      <div className="p-4">
        {[[FileText, "Proposta enviada pelo card", "Instalação de 2 aparelhos"], [Check, "Cliente aprovou pelo link", "Sem precisar criar conta"], [FileSignature, "Contrato assinado no celular", "Com data, IP, localização e código por e-mail"]].map(([Icon, t, d]) => {
          const I = Icon as typeof Check;
          return (
            <div key={t as string} className="flex gap-3 border-b border-[var(--lp-line)] py-3 last:border-0">
              <I className="mt-0.5 h-5 w-5 shrink-0 text-[var(--lp-green)]" /><div><b>{t as string}</b><p className="text-[13px] text-[var(--lp-text)]">{d as string}</p></div>
            </div>
          );
        })}
        <div className="mt-2 rounded-lg bg-[#dff3e5] px-4 py-3 font-semibold text-[#1f6a42]">Negociação marcada como ganha</div>
      </div>
    </Screen>
  );
}

export function CampaignScreen() {
  return (
    <Screen title="Campanha: limpeza de 6 meses" aside="API oficial da Meta">
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        <div className="rounded-lg bg-[#e9f3e1] p-3">
          <div className="rounded-lg bg-white p-3 shadow-sm">
            Oi, <mark className="rounded bg-[#fdecd6] px-1">Marina</mark>! Seu ar-condicionado completou 6 meses. Quer agendar a limpeza?
            <div className="mt-3 border-t border-[var(--lp-line)] pt-2 text-center font-semibold text-[var(--lp-blue)]">Quero agendar</div>
          </div>
          <p className="mt-2 text-[13px]">Template aprovado pela Meta</p>
        </div>
        <dl className="space-y-2.5">
          {[["Quem recebe", "Clientes com a tag instalado"], ["Horário", "Segunda a sexta, 9h às 17h"], ["Se a pessoa responder", "A conversa abre no chat da equipe"], ["Resultado", "Enviadas, falhas e motivo de cada falha"]].map(([a, b]) => (
            <div key={a}><dt className="text-[13px] text-[var(--lp-text)]">{a}</dt><dd className="font-semibold">{b}</dd></div>
          ))}
        </dl>
      </div>
    </Screen>
  );
}

export function InboxScreen() {
  const rows: [string, string, string, typeof GREEN, string][] = [
    ["Marina Alves", "Terça às 10h", "Rafael", GREEN, "Vendas"],
    ["Seu Osvaldo", "Mandou um áudio", "IA", PURPLE, "Suporte"],
    ["Loja Trevo", "Segunda via do boleto", "Camila", GREEN, "Financeiro"],
    ["Número novo", "Bom dia, tudo bem?", "Na fila", ORANGE, "Vendas"],
  ];
  return (
    <Screen title="Conversas" aside="3 números, 1 tela">
      {rows.map(([n, m, q, c, s]) => (
        <div key={n} className="flex items-center gap-3 border-b border-[var(--lp-line)] px-4 py-3 last:border-0">
          <div className="min-w-0 flex-1"><b>{n}</b><p className="truncate text-[13px] text-[var(--lp-text)]">{m}</p></div>
          <div className="text-right"><Pill {...c}>{q}</Pill><p className="mt-1 text-xs text-[var(--lp-text)]">{s}</p></div>
        </div>
      ))}
    </Screen>
  );
}

export function FlowScreen() {
  const box = "rounded-lg border border-[var(--lp-line)] bg-white p-3";
  return (
    <Screen title="Fluxo: primeiro contato" aside="Ativo">
      <div className="bg-[var(--lp-paper)] p-4">
        <div className={cn(box, "mx-auto max-w-[280px] border-l-4 border-l-[var(--lp-blue)]")}><b>Mensagem</b><p>Oi! Sobre o que você quer falar?</p></div>
        <div className="mx-auto h-5 w-px bg-[#8b98bb]" />
        <div className="grid grid-cols-3 gap-2 border-t border-[#8b98bb] pt-3 text-[13px]">
          <div className={box}><b>1. Orçamento</b><p>IA qualifica e abre a negociação</p></div>
          <div className={box}><b>2. Suporte</b><p>Vai para a fila do suporte</p></div>
          <div className={box}><b>3. Boleto</b><p>Vai para o financeiro</p></div>
        </div>
      </div>
    </Screen>
  );
}

export function ReportScreen() {
  const people: [string, number, number, number][] = [["Aline", 12, 9, 6], ["Rafael", 8, 14, 3], ["Camila", 5, 4, 10]];
  const colors = ["#2b55d9", "#7355d1", "#f7a24b"];
  return (
    <Screen title="Ligações por vendedor e origem" aside="Esta semana">
      <div className="space-y-4 p-4">
        {people.map(([n, ...v]) => (
          <div key={n}>
            <div className="mb-1 flex justify-between"><b>{n}</b><span>{v.reduce((a, b) => a + b, 0)} ligações</span></div>
            <div className="flex h-6 gap-0.5">{v.map((x, i) => <span key={i} className="rounded-sm" style={{ width: `${(x / 27) * 100}%`, background: colors[i] }} />)}</div>
          </div>
        ))}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
          {["Chat", "Negociações", "Carteira"].map((l, i) => <span key={l} className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm" style={{ background: colors[i] }} />{l}</span>)}
        </div>
      </div>
    </Screen>
  );
}

/** Equipe de agentes: quem passa o cliente para quem */
export function AgentNetwork() {
  const agents: [string, string][] = [
    ["Pré-Atendimento", "Recebe, cumprimenta e entende o assunto"],
    ["Triagem", "Descobre a área certa e coleta os dados"],
    ["SDR", "Qualifica quem quer comprar e marca reunião"],
    ["Vendedor Master", "Tira dúvidas da oferta e cuida das objeções"],
    ["Follow-up", "Combina o retorno e cria a tarefa"],
    ["Pós-venda", "Acompanha quem já comprou"],
  ];
  return (
    <ol className="relative space-y-3 before:absolute before:bottom-8 before:left-[23px] before:top-8 before:w-0.5 before:bg-[#8f7be0]">
      {agents.map(([n, d]) => (
        <li key={n} className="relative flex items-center gap-4">
          <span className="z-10 grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[var(--lp-purple)] text-white"><Bot className="h-6 w-6" /></span>
          <span className="leading-snug"><b className="text-lg text-white">{n}</b><br /><span className="text-[#ccd5f0]">{d}</span></span>
        </li>
      ))}
    </ol>
  );
}
