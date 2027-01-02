import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronDown, Loader2, Menu, X } from "lucide-react";
import { useBranding } from "@/hooks/use-branding";
import { API_URL } from "@/lib/api";
import { cn } from "@/lib/utils";
import gleegoMark from "@/assets/gleego-mark.webp";
import { AI_SOLVES, FAQ, MODULES, PAINS, PLANS } from "@/components/landing/content";
import {
  AgentNetwork, AiChatScreen, CampaignScreen, ContractScreen, FlowScreen, HeroScreen, InboxScreen, KanbanScreen, LeadScreen, ReportScreen, WalletScreen,
} from "@/components/landing/screens";
import { SystemDemo } from "@/components/landing/SystemDemo";
import { SystemGallery } from "@/components/landing/SystemGallery";
import "@/components/landing/landing.css";

const FONT_URL = "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@700&display=swap";
const WRAP = "mx-auto w-full max-w-[1180px] px-5 sm:px-8";

const JOURNEY = [
  { when: "Segunda, 21h45", tab: "Chega pelo site", title: "O formulário vira negociação sozinho", text: "Marina preenche o formulário do site. O lead entra no funil certo, já com um vendedor do rodízio. Vale também para anúncios do Facebook e do Instagram.", Screen: LeadScreen },
  { when: "Segunda, 21h47", tab: "A IA atende", title: "A IA responde enquanto a loja está fechada", text: "Ela consulta o material da empresa, tira a dúvida e pede os dados obrigatórios. Depois passa a conversa para o Rafael, com tudo anotado.", Screen: AiChatScreen },
  { when: "Terça, 8h30", tab: "SDR trabalha a carteira", title: "O dia já começa em ordem", text: "Quem respondeu vem primeiro. Depois os atrasados e os de hoje. Cada ligação registrada pede um próximo passo, e o contato pronto vira negociação.", Screen: WalletScreen },
  { when: "Terça, 10h", tab: "Vira negociação", title: "O card mostra a história inteira", text: "Conversas, ligações, tarefas, arquivos e propostas ficam no mesmo card. O vendedor manda WhatsApp dali, até com template aprovado.", Screen: KanbanScreen },
  { when: "Quarta, 15h", tab: "Assina o contrato", title: "Da proposta à assinatura, pelo celular", text: "Marina aprova a proposta por um link e assina o contrato sem imprimir nada. O card vai para ganho.", Screen: ContractScreen },
  { when: "Seis meses depois", tab: "Compra de novo", title: "O cliente antigo volta para a conversa", text: "Uma campanha chama quem já comprou, pela API oficial da Meta. Quem responde cai no chat, com a equipe ou com a IA.", Screen: CampaignScreen },
];

function Journey() {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const go = (i: number) => {
    setActive(i);
    const el = tabs.current[i];
    // Rola só a faixa de etapas (no celular), sem mexer na página
    el?.parentElement?.scrollTo({ left: el.offsetLeft - 20, behavior: "smooth" });
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = ["ArrowRight", "ArrowDown"].includes(e.key) ? 1 : ["ArrowLeft", "ArrowUp"].includes(e.key) ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (active + step + JOURNEY.length) % JOURNEY.length;
    go(next);
    tabs.current[next]?.focus({ preventScroll: true });
  };
  const { Screen, title, text } = JOURNEY[active];
  return (
    <div className="mt-10 grid gap-8 lg:grid-cols-[300px_1fr] lg:gap-14">
      <div role="tablist" aria-label="Etapas da Marina" onKeyDown={onKey} className="relative -mx-5 flex overflow-x-auto px-5 pb-2 sm:-mx-8 sm:px-8 lg:mx-0 lg:flex-col lg:overflow-visible lg:p-0">
        {JOURNEY.map((s, i) => (
          <button
            key={s.tab} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" id={`etapa-${i}`} aria-controls="etapa-tela"
            aria-selected={i === active} tabIndex={i === active ? 0 : -1} onClick={() => go(i)}
            className={cn("min-h-[68px] shrink-0 border-b-4 px-4 py-2.5 text-left leading-tight transition-colors lg:border-b-0 lg:border-l-4 lg:px-5",
              i === active ? "border-[var(--lp-blue)] bg-white" : i < active ? "border-[#8ea6ee] hover:bg-white/70" : "border-[var(--lp-line)] hover:bg-white/70")}
          >
            <span className="text-sm">{s.when}</span><br />
            <span className="font-bold text-[var(--lp-ink)]">{s.tab}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id="etapa-tela" aria-labelledby={`etapa-${active}`} className="min-w-0 lg:min-h-[500px]">
        <div key={active} className="lp-arrive">
          <h3 className="!text-2xl">{title}</h3>
          <p className="mb-6 mt-2 max-w-[62ch]">{text}</p>
          <Screen />
        </div>
        {active < JOURNEY.length - 1 && (
          <button type="button" onClick={() => go(active + 1)} className="mt-6 min-h-[48px] font-bold text-[var(--lp-blue)] underline underline-offset-4">
            Depois: {JOURNEY[active + 1].tab.toLowerCase()}
          </button>
        )}
      </div>
    </div>
  );
}

function TrialForm() {
  const [data, setData] = useState({ name: "", email: "", whatsapp: "" });
  const [status, setStatus] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState("");
  const set = (k: keyof typeof data) => (e: React.ChangeEvent<HTMLInputElement>) => setData((p) => ({ ...p, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const phone = data.whatsapp.replace(/\D/g, "");
    if (!data.name.trim()) return setError("Escreva seu nome.");
    if (phone.length < 10) return setError("Confira o WhatsApp. Ele precisa ter o DDD.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim())) return setError("Confira o e-mail.");
    setError("");
    setStatus("sending");
    try {
      const res = await fetch(`${API_URL}/api/public/pre-register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: data.name.trim(), email: data.email.trim(), whatsapp: phone }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "Não foi possível enviar. Tente de novo.");
      setStatus("done");
    } catch (err) {
      setError(err instanceof TypeError ? "Sem conexão. Confira a internet e tente de novo." : (err as Error).message);
      setStatus("idle");
    }
  };

  if (status === "done") {
    return (
      <div role="status" className="rounded-2xl bg-white p-8">
        <Check className="h-10 w-10 text-[var(--lp-green)]" />
        <h3 className="mt-3 !text-2xl !text-[var(--lp-ink)]">Recebemos seu pedido</h3>
        <p className="mt-2 text-[var(--lp-text)]">A nossa equipe vai chamar você no WhatsApp para liberar o acesso.</p>
      </div>
    );
  }
  const field = "mt-1 h-[52px] w-full rounded-lg border border-[#93a0c2] bg-white px-4 text-[17px] font-normal text-[var(--lp-ink)] placeholder:text-[#6b7694]";
  return (
    <form onSubmit={submit} noValidate className="rounded-2xl bg-white p-6 text-[var(--lp-ink)] sm:p-8">
      <label className="block font-semibold">Nome<input className={field} name="name" autoComplete="name" value={data.name} onChange={set("name")} /></label>
      <label className="mt-4 block font-semibold">WhatsApp com DDD<input className={field} name="tel" type="tel" autoComplete="tel" inputMode="tel" placeholder="(11) 99999-9999" value={data.whatsapp} onChange={set("whatsapp")} /></label>
      <label className="mt-4 block font-semibold">E-mail<input className={field} name="email" type="email" autoComplete="email" value={data.email} onChange={set("email")} /></label>
      {error && <p role="alert" className="mt-3 font-semibold text-[#b3261e]">{error}</p>}
      <button type="submit" disabled={status === "sending"} className="lp-btn mt-6 w-full">
        {status === "sending" ? <><Loader2 className="h-5 w-5 animate-spin" /> Enviando</> : "Pedir meu teste grátis"}
      </button>
      <p className="mt-4 text-sm text-[var(--lp-text)]">Usamos seus dados só para falar sobre o teste. Veja a <Link to="/politica-privacidade" className="underline">política de privacidade</Link>.</p>
    </form>
  );
}

export default function LandingPage() {
  const { branding } = useBranding();
  const name = branding.company_name || "Glee-go Whats";
  const logo = branding.logo_topbar || gleegoMark;
  const [menu, setMenu] = useState(false);
  const [sticky, setSticky] = useState(false);
  const heroCta = useRef<HTMLDivElement>(null);
  const trial = useRef<HTMLElement>(null);

  useEffect(() => {
    if (document.querySelector(`link[href="${FONT_URL}"]`)) return;
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = FONT_URL;
    document.head.appendChild(l);
  }, []);

  // Celular: botão fixo aparece quando o da primeira tela sai e some no formulário
  useEffect(() => {
    const update = () => {
      const passed = (heroCta.current?.getBoundingClientRect().bottom ?? 1) < 0;
      const atForm = (trial.current?.getBoundingClientRect().top ?? Infinity) < window.innerHeight;
      setSticky(passed && !atForm);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  const nav = [["#jornada", "Como funciona"], ["#ia", "IA no atendimento"], ["#whatsapp", "API oficial"], ["#modulos", "Funções"], ["#planos", "Planos"]];

  return (
    <div className="lp min-h-screen">
      <header className="fixed inset-x-0 top-0 z-40 border-b border-[var(--lp-line)] bg-white">
        <div className={cn(WRAP, "flex h-[68px] items-center justify-between gap-4")}>
          <a href="#inicio" className="flex items-center gap-2.5 text-lg font-bold text-[var(--lp-ink)]">
            <img src={logo} alt="" width={36} height={42} className="h-[42px] w-auto object-contain" />{name}
          </a>
          <nav aria-label="Principal" className="hidden gap-6 text-[15px] font-medium lg:flex">
            {nav.map(([h, l]) => <a key={h} href={h} className="hover:text-[var(--lp-blue)]">{l}</a>)}
          </nav>
          <div className="flex items-center gap-1">
            <Link to="/login" className="flex min-h-[48px] items-center px-3 font-semibold text-[var(--lp-blue)]">Entrar</Link>
            <button type="button" className="grid h-12 w-12 place-items-center lg:hidden" aria-expanded={menu} aria-label={menu ? "Fechar menu" : "Abrir menu"} onClick={() => setMenu(!menu)}>{menu ? <X /> : <Menu />}</button>
          </div>
        </div>
        {menu && (
          <nav aria-label="Menu" className="border-t border-[var(--lp-line)] px-5 py-2 lg:hidden">
            {nav.map(([h, l]) => <a key={h} href={h} onClick={() => setMenu(false)} className="flex min-h-[48px] items-center font-medium">{l}</a>)}
          </nav>
        )}
      </header>

      <main className="pt-[69px]">
        <section id="inicio" className="on-dark bg-[var(--lp-blue)]">
          <div className={cn(WRAP, "grid items-center gap-12 py-12 sm:py-20 lg:grid-cols-[1.1fr_1fr]")}>
            <div>
              <h1>O cliente chamou às 21h47. Quem respondeu?</h1>
              <p className="mt-5 max-w-[48ch] text-lg sm:text-xl">
                O {name} junta o WhatsApp da equipe, a IA que atende e o CRM que acompanha a venda. Do primeiro oi até o contrato assinado.
              </p>
              <div ref={heroCta} className="mt-8 flex flex-col gap-4 sm:flex-row">
                <a href="#teste" className="lp-btn">Testar grátis por 7 dias</a>
                <a href="#jornada" className="lp-btn-line">Ver o sistema por dentro</a>
              </div>
              <p className="mt-5">Sem cartão de crédito. A nossa equipe ajuda a configurar.</p>
            </div>
            <HeroScreen />
          </div>
        </section>

        <section className={cn(WRAP, "py-16 sm:py-24")}>
          <h2 className="max-w-[18ch]">Alguma destas já aconteceu aí?</h2>
          <div className="mt-10 border-t-2 border-[var(--lp-ink)]">
            {PAINS.map(([pain, fix]) => (
              <div key={pain} className="grid gap-2 border-b border-[var(--lp-line)] py-6 md:grid-cols-2 md:gap-12">
                <h3>{pain}</h3>
                <p className="flex gap-3"><Check className="mt-1 h-5 w-5 shrink-0 text-[var(--lp-green)]" aria-hidden /><span>{fix}</span></p>
              </div>
            ))}
          </div>
        </section>

        <section id="jornada" className="bg-[var(--lp-paper)] py-16 sm:py-24">
          <div className={WRAP}>
            <h2 className="max-w-[20ch]">Siga a Marina, do site até a segunda compra</h2>
            <p className="mt-4 max-w-[62ch]">Ela quer instalar dois aparelhos de ar-condicionado. Toque nas etapas e veja o que a equipe enxerga em cada uma.</p>
            <Journey />
            <p className="mt-6 text-sm">Telas ilustrativas, com pessoas e empresas fictícias.</p>
          </div>
        </section>

        <section id="telas" className={cn(WRAP, "py-16 sm:py-24")}>
          <h2 className="max-w-[20ch]">Veja o sistema por dentro</h2>
          <p className="mb-8 mt-4 max-w-[62ch]">Estas são as telas que a sua equipe vai usar todo dia, no computador e no celular.</p>
          <SystemGallery />
          <p className="mt-5 text-sm">Telas do sistema com clientes, telefones e números fictícios.</p>
        </section>

        <section id="ia" className="on-dark bg-[var(--lp-ink)] py-16 sm:py-24">
          <div className={WRAP}>
            <div className="grid gap-12 lg:grid-cols-2 lg:gap-20">
              <div>
                <h2>Uma equipe de IA, cada uma na sua função</h2>
                <p className="mt-5 max-w-[56ch] text-[#ccd5f0]">Um robô só para tudo costuma se perder. Aqui, cada agente cuida de um assunto e passa o cliente para o próximo, com o histórico e os dados já coletados.</p>
                <p className="mt-4 max-w-[56ch] text-[#ccd5f0]">Os seis modelos já nascem ligados entre si. Você revisa os textos, testa a conversa e só então ativa.</p>
              </div>
              <AgentNetwork />
            </div>
            <div className="mt-16 grid gap-x-12 gap-y-8 border-t border-white/25 pt-12 md:grid-cols-2 lg:grid-cols-3">
              {AI_SOLVES.map(([t, d]) => <div key={t}><h3>{t}</h3><p className="mt-2 text-[#ccd5f0]">{d}</p></div>)}
            </div>
            <p className="mt-12 max-w-[70ch] border-l-4 border-[var(--lp-orange)] pl-5">Você continua no comando. A equipe vê quando é a IA que está falando e assume a conversa com um clique.</p>
          </div>
        </section>

        <section id="whatsapp" className={cn(WRAP, "py-16 sm:py-24")}>
          <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
            <div>
              <h2>Integrado à API oficial da Meta</h2>
              <p className="mt-5">A mesma conexão serve para atender e para disparar. O vendedor usa o template no chat, no card da negociação ou agendado, e a equipe sabe quem enviou.</p>
              <p className="mt-4">Conecte vários números e coloque a equipe inteira para atender, cada um com o seu acesso.</p>
            </div>
            <InboxScreen />
          </div>
          <div className="mt-14 overflow-x-auto" tabIndex={0} aria-label="Comparação das conexões">
            <table className="w-full min-w-[600px] border-collapse text-left">
              <thead><tr className="border-b-2 border-[var(--lp-ink)] text-[var(--lp-ink)]"><th className="w-1/4 py-3 pr-4"><span className="sr-only">Critério</span></th><th className="py-3 pr-4">API oficial da Meta</th><th className="py-3">Conexão por QR Code</th></tr></thead>
              <tbody>
                {[["Melhor para", "Disparos e volume maior", "Começar rápido com o número atual"], ["Primeira mensagem", "Template aprovado pela Meta", "Texto livre"], ["Regra das 24 horas", "Texto livre só depois que o cliente escreve", "Não se aplica"], ["Cuidado", "Precisa de cadastro na Meta, que cobra pelos templates", "Não é oficial: disparo exagerado pode bloquear o número"]].map(([a, b, c]) => (
                  <tr key={a} className="border-b border-[var(--lp-line)] align-top"><th className="py-4 pr-4 font-semibold text-[var(--lp-ink)]">{a}</th><td className="py-4 pr-4">{b}</td><td className="py-4">{c}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-[#fff3e2] py-16 sm:py-24">
          <div className={cn(WRAP, "grid gap-16 lg:grid-cols-2 lg:gap-14")}>
            <div>
              <h2 className="!text-[clamp(1.8rem,3.4vw,2.5rem)]">Fluxos para o que se repete</h2>
              <p className="mb-7 mt-4">Desenhe o caminho de cada resposta: menu, pergunta, fila certa ou IA. Boleto vai para o financeiro, orçamento vai para vendas.</p>
              <FlowScreen />
            </div>
            <div>
              <h2 className="!text-[clamp(1.8rem,3.4vw,2.5rem)]">Números para o gestor cobrar com justiça</h2>
              <p className="mb-7 mt-4">Veja quem ligou, quem atendeu e o que andou em cada funil. O relatório da IA mostra quantos atendimentos ela resolveu sozinha.</p>
              <ReportScreen />
            </div>
          </div>
        </section>

        <section id="modulos" className={cn(WRAP, "py-16 sm:py-24")}>
          <h2 className="max-w-[22ch]">O quadro de vendas e o WhatsApp na mesma tela</h2>
          <p className="mb-10 mt-4 max-w-[66ch]">Experimente. Escolha um card, peça ajuda da IA para fechar ou deixe que ela assuma a conversa. Depois mude a etapa e veja o quadro acompanhar.</p>
          <SystemDemo />
          <p className="mt-5 text-sm">Demonstração com clientes fictícios e respostas prontas. No sistema, a IA lê a conversa de verdade.</p>

          <h2 className="mt-20 !text-[clamp(1.8rem,3.4vw,2.5rem)]">E isto também vem no sistema</h2>
          <p className="mt-4 max-w-[62ch]">Comece pelo que dói mais e ligue o resto quando precisar. O que está liberado depende do plano.</p>
          <div className="mt-10 space-y-4">
            {MODULES.map(({ area, icon: Icon, bg, fg, items }) => (
              <div key={area} className="grid overflow-hidden rounded-xl border border-[var(--lp-line)] lg:grid-cols-[230px_1fr]">
                <div className="flex items-center gap-3 p-5 lg:flex-col lg:items-start lg:justify-between lg:p-6" style={{ background: bg, color: fg }}>
                  <Icon className="h-7 w-7 lg:h-9 lg:w-9" aria-hidden />
                  <h3 className="!text-2xl" style={{ color: fg }}>{area}</h3>
                </div>
                <dl className="grid gap-x-10 gap-y-5 p-5 sm:grid-cols-2 lg:p-7">
                  {items.map(([t, d]) => <div key={t}><dt className="font-bold text-[var(--lp-ink)]">{t}</dt><dd className="text-base">{d}</dd></div>)}
                </dl>
              </div>
            ))}
          </div>
        </section>

        <section id="planos" className="bg-[var(--lp-paper)] py-16 sm:py-24">
          <div className={WRAP}>
            <h2>Planos</h2>
            <p className="mt-4 max-w-[62ch]">O teste de 7 dias vale para qualquer um deles. Não sabe qual escolher? Conte quantas pessoas atendem e a gente indica.</p>
            <div className="mt-10 grid border border-[var(--lp-line)] bg-white md:grid-cols-2 lg:grid-cols-4">
              {PLANS.map((p) => (
                <div key={p.name} className="flex flex-col border-b border-[var(--lp-line)] p-6 md:border-r">
                  <h3 className="!text-2xl">{p.name}</h3>
                  <p className="mt-1 text-base lg:min-h-[52px]">{p.desc}</p>
                  <p className="mb-5 mt-4 text-[var(--lp-ink)]"><b className="text-2xl">{p.price}</b>{p.period && <span className="ml-1.5">{p.period}</span>}</p>
                  <ul className="mb-7 space-y-2 text-base">
                    {p.items.map((i) => <li key={i} className="flex gap-2"><Check className="mt-1 h-4 w-4 shrink-0 text-[var(--lp-green)]" aria-hidden />{i}</li>)}
                  </ul>
                  <a href="#teste" className="lp-btn-line mt-auto text-[var(--lp-blue)]">{p.period ? "Testar o Starter" : "Pedir proposta"}</a>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className={cn(WRAP, "grid gap-8 py-16 sm:py-24 lg:grid-cols-[320px_1fr] lg:gap-16")}>
          <h2>Antes de testar, o que costumam perguntar</h2>
          <div className="border-t-2 border-[var(--lp-ink)]">
            {FAQ.map(([q, a]) => (
              <details key={q} className="group border-b border-[var(--lp-line)]">
                <summary className="flex min-h-[64px] cursor-pointer list-none items-center justify-between gap-4 py-4 font-bold text-[var(--lp-ink)] [&::-webkit-details-marker]:hidden">{q}<ChevronDown className="h-5 w-5 shrink-0 transition-transform group-open:rotate-180" aria-hidden /></summary>
                <p className="max-w-[68ch] pb-6">{a}</p>
              </details>
            ))}
          </div>
        </section>

        <section id="teste" ref={trial} className="on-dark bg-[var(--lp-blue)] py-16 sm:py-24">
          <div className={cn(WRAP, "grid items-center gap-12 lg:grid-cols-2 lg:gap-20")}>
            <div>
              <h2>Hoje à noite alguém vai chamar a sua empresa</h2>
              <p className="mt-5 max-w-[50ch] text-lg">Peça o teste. A nossa equipe entra em contato, entende como você atende hoje e ajuda a deixar o WhatsApp, o funil e a IA prontos.</p>
              <p className="mt-4 text-lg">São 7 dias, sem cartão de crédito.</p>
            </div>
            <TrialForm />
          </div>
        </section>
      </main>

      <footer className={cn(WRAP, "flex flex-col gap-4 py-10 pb-28 text-base sm:flex-row sm:items-center sm:justify-between lg:pb-10")}>
        <div className="flex items-center gap-3"><img src={logo} alt="" width={30} height={35} className="h-9 w-auto object-contain" /><span>© {new Date().getFullYear()} {name}<br />CNPJ 04.609.030/0001-29</span></div>
        <div className="flex gap-6"><Link to="/politica-privacidade" className="underline underline-offset-4">Política de privacidade</Link><Link to="/login" className="underline underline-offset-4">Entrar</Link></div>
      </footer>

      {sticky && (
        <div className="lp-arrive fixed inset-x-0 bottom-0 z-40 border-t border-[var(--lp-line)] bg-white p-3 pb-[max(14px,env(safe-area-inset-bottom))] lg:hidden">
          <a href="#teste" className="lp-btn w-full">Testar grátis por 7 dias</a>
        </div>
      )}
    </div>
  );
}
