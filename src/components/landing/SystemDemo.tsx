import { useEffect, useRef, useState } from "react";
import { Bot, ClipboardList, MessageSquare, RotateCcw, Sparkles, Trophy, User, Zap } from "lucide-react";
import { cn } from "@/lib/utils";

/** Demonstração clicável: Kanban, conversa e IA juntos. Tudo local, com dados fictícios. */

type Msg = { from: "client" | "team" | "ai"; text: string };
type Help = "analisar" | "resposta" | "fechamento" | "qualificar";

const STAGES: [string, string][] = [["Proposta", "#f7a24b"], ["Negociando", "#7355d1"], ["Ganho", "#23794b"]];

const HELP: { id: Help; label: string; icon: typeof Bot }[] = [
  { id: "fechamento", label: "Ajuda fechamento", icon: Trophy },
  { id: "resposta", label: "Elaborar resposta", icon: MessageSquare },
  { id: "analisar", label: "Analisar", icon: Sparkles },
  { id: "qualificar", label: "Qualificar lead", icon: ClipboardList },
];

const DEALS: {
  id: string; name: string; what: string; value: string; owner: string; stage: number; chat: Msg[];
  help: Record<Help, string>; reply: string; answer: string; ai: string; aiAnswer: string;
}[] = [
  {
    id: "marina", name: "Marina Alves", what: "2 aparelhos", value: "R$ 3.200", owner: "Rafael", stage: 1,
    chat: [
      { from: "team", text: "Marina, viu a proposta dos dois aparelhos?" },
      { from: "client", text: "Vi sim, gostei. Só achei um pouco caro pra pagar de uma vez" },
    ],
    help: {
      fechamento: "Ela já gostou. O que trava é pagar de uma vez, não o preço. Mostre o parcelamento antes de falar em desconto e termine oferecendo uma data.",
      resposta: "A resposta precisa ser curta: confirme que entendeu, mostre o parcelamento e pergunte o dia.",
      analisar: "Quer instalar 2 aparelhos em Moema, na semana que vem. Aprovou a proposta e tem uma objeção: a forma de pagamento.",
      qualificar: "Interesse alto e urgência alta. Próximo passo: apresentar o parcelamento hoje e reservar a data.",
    },
    reply: "Entendo, Marina. Dá para fazer em 6 vezes de R$ 533,33 no cartão. Tenho quinta às 9h livre para instalar. Reservo para você?",
    answer: "Em 6 vezes fica ótimo! Pode reservar",
    ai: "Marina, sobre o pagamento: dá para parcelar em até 6 vezes no cartão. Quer que eu veja uma data para a instalação?",
    aiAnswer: "Quero! Quinta de manhã você consegue?",
  },
  {
    id: "aurora", name: "Condomínio Aurora", what: "Área comum", value: "R$ 8.900", owner: "Aline", stage: 0,
    chat: [
      { from: "client", text: "Boa tarde! Recebi a proposta. Preciso levar para a reunião do condomínio" },
      { from: "team", text: "Claro! Quando é a reunião?" },
      { from: "client", text: "Sexta à noite" },
    ],
    help: {
      fechamento: "Quem decide é a assembleia. Ajude o síndico a defender a proposta: mande um resumo de uma página e combine o retorno para sábado.",
      resposta: "Ofereça um material pronto para a reunião e já deixe o retorno combinado.",
      analisar: "O síndico recebeu a proposta da área comum. A decisão sai na reunião de sexta à noite.",
      qualificar: "Interesse médio, com decisão em grupo. Próximo passo: enviar o resumo até quinta e ligar no sábado.",
    },
    reply: "Vou preparar um resumo de uma página, com prazo, garantia e valores, para facilitar a reunião. Posso ligar no sábado às 10h para saber como foi?",
    answer: "Isso ajuda muito, obrigado! Pode ligar no sábado",
    ai: "Combinado! Quer que eu envie um resumo com prazo e garantia para mostrar aos moradores?",
    aiAnswer: "Quero sim, por favor",
  },
  {
    id: "clinica", name: "Clínica Bem Viver", what: "Manutenção", value: "R$ 640 por mês", owner: "Rafael", stage: 0,
    chat: [
      { from: "client", text: "Vocês emitem nota? E atendem fora do horário das consultas?" },
    ],
    help: {
      fechamento: "Duas dúvidas simples separam a clínica do sim. Responda as duas na mesma mensagem e ofereça a primeira visita.",
      resposta: "Responda as duas perguntas de forma direta e sugira um horário depois das consultas.",
      analisar: "Clínica interessada no plano mensal. Quer nota fiscal e visita fora do horário das consultas.",
      qualificar: "Interesse alto, com receita todo mês. Próximo passo: marcar a primeira visita.",
    },
    reply: "Emitimos nota, sim, e atendemos à noite ou no sábado para não atrapalhar as consultas. A primeira visita pode ser sábado às 8h?",
    answer: "Sábado às 8h está perfeito",
    ai: "Emitimos nota fiscal e temos horário aos sábados, das 8h às 13h. Quer que eu reserve uma visita?",
    aiAnswer: "Pode reservar para as 8h",
  },
];

type DealState = { stage: number; mode: "human" | "ai"; msgs: Msg[]; help: Help | null; sent: boolean; aiSpoke: boolean };
const start = (): Record<string, DealState> =>
  Object.fromEntries(DEALS.map((d) => [d.id, { stage: d.stage, mode: "human", msgs: d.chat, help: null, sent: false, aiSpoke: false }]));

export function SystemDemo() {
  const [state, setState] = useState(start);
  const [selected, setSelected] = useState(DEALS[0].id);
  const log = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const deal = DEALS.find((d) => d.id === selected)!;
  const s = state[selected];
  const patch = (p: Partial<DealState>) => setState((all) => ({ ...all, [selected]: { ...all[selected], ...p } }));

  // Mostra a última mensagem sem rolar a página
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [s.msgs, selected]);

  // No celular o quadro e a conversa ficam acima dos botões: leva a pessoa até o que mudou
  const reveal = (el: HTMLElement | null) => {
    if (window.innerWidth < 1024) el?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const sendReply = () => {
    reveal(log.current);
    patch({
      sent: true, help: null, mode: "human",
      msgs: [...s.msgs, { from: "team", text: deal.reply }, { from: "client", text: deal.answer }],
    });
  };
  const activateAi = () => {
    reveal(log.current);
    patch({
      mode: "ai", help: null, aiSpoke: true,
      msgs: s.aiSpoke || s.sent ? s.msgs : [...s.msgs, { from: "ai", text: deal.ai }, { from: "client", text: deal.aiAnswer }],
    });
  };
  const moveTo = (stage: number) => {
    reveal(board.current);
    patch({ stage });
  };

  const small = "flex min-h-[48px] items-center justify-center gap-2 rounded-lg border border-[#aebbdc] bg-white px-3 text-left font-semibold leading-tight hover:border-[var(--lp-blue)] hover:bg-[#f0f4ff]";

  return (
    <div className="lp-screen !text-[15px]">
      {/* Kanban */}
      <div className="flex min-h-[52px] items-center justify-between gap-3 border-b border-[var(--lp-line)] px-4">
        <b>Negociações: funil Comercial</b>
        <button type="button" onClick={() => { setState(start()); setSelected(DEALS[0].id); }} className="flex min-h-[48px] items-center gap-1.5 text-[var(--lp-text)] hover:text-[var(--lp-blue)]">
          <RotateCcw className="h-4 w-4" /> Recomeçar
        </button>
      </div>
      <div ref={board} className="grid grid-cols-3 gap-1.5 bg-[var(--lp-paper)] p-2 sm:gap-3 sm:p-4">
        {STAGES.map(([label, color], i) => {
          const cards = DEALS.filter((d) => state[d.id].stage === i);
          return (
            <div key={label} className="min-w-0 sm:min-h-[196px]">
              <p className="border-t-4 pb-2 pt-1.5 text-[13px] font-bold sm:text-[15px]" style={{ borderColor: color }}>{label} <span className="font-normal text-[var(--lp-text)]">{cards.length}</span></p>
              {cards.map((d) => (
                <button
                  key={d.id} type="button" aria-pressed={d.id === selected} onClick={() => setSelected(d.id)}
                  className={cn("lp-arrive mb-2 block w-full rounded-lg border-2 bg-white p-2 text-left leading-snug transition-colors sm:p-3",
                    d.id === selected ? "border-[var(--lp-blue)]" : "border-[var(--lp-line)] hover:border-[#8ea6ee]")}
                >
                  <b className="block text-[13px] sm:text-[15px]">{d.name}</b>
                  <span className="hidden text-sm text-[var(--lp-text)] sm:block">{d.what}</span>
                  <span className="block text-[13px] font-semibold text-[var(--lp-green)] sm:text-sm">{d.value}</span>
                  <span className="mt-1 flex items-center gap-1 text-[13px] text-[var(--lp-text)]">
                    {state[d.id].mode === "ai" ? <><Bot className="h-3.5 w-3.5 text-[var(--lp-purple)]" /> IA</> : <><User className="h-3.5 w-3.5" /> {d.owner}</>}
                  </span>
                </button>
              ))}
            </div>
          );
        })}
      </div>

      <div className="grid border-t border-[var(--lp-line)] lg:grid-cols-[1.25fr_1fr]">
        {/* Conversa */}
        <div className="flex min-w-0 flex-col">
          <div className="flex min-h-[60px] flex-wrap items-center justify-between gap-x-3 border-b border-[var(--lp-line)] px-4 py-1">
            <span><b>{deal.name}</b><span className="block text-[13px] text-[var(--lp-text)]">Conversa do WhatsApp</span></span>
            {s.mode === "ai" ? (
              <span className="flex items-center gap-3 text-[13px] font-semibold text-[#54379f]">
                <span className="flex items-center gap-1"><Bot className="h-4 w-4" /> Bia ativa</span>
                <button type="button" onClick={() => patch({ mode: "human" })} className="min-h-[48px] rounded-lg px-2 font-bold text-[#87480a] underline underline-offset-4">Assumir</button>
              </span>
            ) : (
              <span className="flex items-center gap-1 text-[13px] text-[var(--lp-text)]"><User className="h-4 w-4" /> {deal.owner} atendendo</span>
            )}
          </div>
          <div ref={log} role="log" aria-label={`Conversa com ${deal.name}`} tabIndex={0} className="h-[250px] space-y-2.5 overflow-y-auto p-4 lg:h-auto lg:min-h-[330px] lg:flex-1">
            {s.msgs.map((m, i) => (
              <div
                key={`${selected}-${i}`}
                className={cn("lp-bubble w-fit", m.from === "client" ? "lp-in" : "lp-out", i >= deal.chat.length && "lp-arrive")}
                style={i >= deal.chat.length && m.from === "client" && i === s.msgs.length - 1 ? { animationDelay: ".9s" } : undefined}
              >
                {m.from !== "client" && <span className="block text-xs font-bold" style={{ color: m.from === "ai" ? "#54379f" : "#1f6a42" }}>{m.from === "ai" ? "Bia, assistente virtual" : deal.owner}</span>}
                {m.text}
              </div>
            ))}
          </div>
        </div>

        {/* CRM e IA ao lado da conversa */}
        <div className="border-t border-[var(--lp-line)] bg-[var(--lp-paper)] p-4 lg:border-l lg:border-t-0">
          <p className="font-bold">Etapa da negociação</p>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {STAGES.map(([label], i) => (
              <button key={label} type="button" aria-pressed={s.stage === i} onClick={() => moveTo(i)}
                className={cn("min-h-[48px] rounded-lg border px-1 text-sm font-semibold", s.stage === i ? "border-[var(--lp-blue)] bg-[var(--lp-blue)] text-white" : "border-[#aebbdc] bg-white hover:border-[var(--lp-blue)]")}>
                {label}
              </button>
            ))}
          </div>

          <p className="mt-5 font-bold">Pedir ajuda para a IA</p>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {HELP.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" aria-pressed={s.help === id} onClick={() => patch({ help: id })} className={cn(small, "!justify-start text-sm", s.help === id && "border-[var(--lp-purple)] bg-[#f1ecfd]")}>
                <Icon className="h-4 w-4 shrink-0 text-[var(--lp-purple)]" />{label}
              </button>
            ))}
          </div>

          <div aria-live="polite">
            {s.help ? (
              <div key={`${selected}-${s.help}`} className="lp-arrive mt-3 rounded-lg border-l-4 border-[var(--lp-purple)] bg-white p-3">
                <span className="text-[13px] font-bold text-[#54379f]">Só a equipe vê</span>
                <p>{deal.help[s.help]}</p>
                {!s.sent && (s.help === "fechamento" || s.help === "resposta") && (
                  <>
                    <p className="mt-2 rounded-md bg-[#eef7e6] p-2.5">{deal.reply}</p>
                    <button type="button" onClick={sendReply} className="mt-2 min-h-[48px] w-full rounded-lg bg-[var(--lp-green)] px-3 font-bold text-white hover:bg-[#1b6440]">Usar esta resposta</button>
                  </>
                )}
              </div>
            ) : s.sent && s.stage !== 2 ? (
              <p className="lp-arrive mt-3 rounded-lg bg-[#dff3e5] p-3 font-semibold text-[#1f6a42]">O cliente respondeu. Agora mude a etapa e veja o card andar no quadro.</p>
            ) : s.stage === 2 ? (
              <p className="lp-arrive mt-3 rounded-lg bg-[#dff3e5] p-3 font-semibold text-[#1f6a42]">Negociação ganha. O quadro mudou sem sair da conversa.</p>
            ) : null}
          </div>

          <div className="mt-5 border-t border-[var(--lp-line)] pt-4">
            {s.mode === "ai" ? (
              <p>A Bia leu o histórico e está atendendo. Clique em <b>Assumir</b>, na conversa, para voltar a falar você.</p>
            ) : (
              <button type="button" onClick={activateAi} className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-lg bg-[var(--lp-purple)] px-3 font-bold text-white hover:bg-[#5f42bd]">
                <Zap className="h-4 w-4" /> Deixar a IA assumir
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
