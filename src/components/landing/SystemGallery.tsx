import { KeyboardEvent, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import painel from "@/assets/landing/painel.webp";
import painelCel from "@/assets/landing/painel-cel.webp";
import chat from "@/assets/landing/chat.webp";
import chatCel from "@/assets/landing/chat-cel.webp";
import negociacoes from "@/assets/landing/negociacoes.webp";
import negociacoesCel from "@/assets/landing/negociacoes-cel.webp";
import carteira from "@/assets/landing/carteira.webp";
import carteiraCel from "@/assets/landing/carteira-cel.webp";
import fluxos from "@/assets/landing/fluxos.webp";
import fluxosCel from "@/assets/landing/fluxos-cel.webp";

/** Fotos do sistema real, feitas com clientes, telefones e números fictícios. */
const SHOTS = [
  { id: "painel", tab: "Painel", big: painel, small: painelCel, alt: "Painel com conversas aguardando, em atendimento e finalizadas", text: "Quem está esperando, quem está sendo atendido e quantas mensagens saíram hoje." },
  { id: "chat", tab: "Chat", big: chat, small: chatCel, alt: "Lista de conversas, conversa aberta com a cliente Marina e dados do CRM", text: "A conversa, a etapa da venda e as anotações da equipe na mesma tela." },
  { id: "negociacoes", tab: "Negociações", big: negociacoes, small: negociacoesCel, alt: "Quadro de negociações separado por etapas", text: "Cada venda em uma etapa, com valor, responsável e chance de fechar." },
  { id: "carteira", tab: "Carteira", big: carteira, small: carteiraCel, alt: "Carteira de contatos com situação, responsável e próximo passo", text: "Os contatos do SDR com situação, tentativas e o próximo passo marcado." },
  { id: "fluxos", tab: "Fluxos", big: fluxos, small: fluxosCel, alt: "Editor de fluxo com mensagem, espera, agente de IA e transferência", text: "Monte o atendimento arrastando blocos. Se o cliente não responde, o fluxo lembra." },
];

export function SystemGallery() {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const shot = SHOTS[active];
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (active + step + SHOTS.length) % SHOTS.length;
    setActive(next);
    tabs.current[next]?.focus();
  };

  return (
    <div>
      <div role="tablist" aria-label="Telas do sistema" className="flex flex-wrap gap-2" onKeyDown={onKey}>
        {SHOTS.map((s, i) => (
          <button key={s.id} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" id={`tela-${s.id}`} aria-selected={i === active} aria-controls="tela-foto" tabIndex={i === active ? 0 : -1} onClick={() => setActive(i)}
            className={cn("min-h-[44px] rounded-lg border px-4 font-semibold transition-colors", i === active ? "border-[var(--lp-blue)] bg-[var(--lp-blue)] text-white" : "border-[var(--lp-line)] bg-white text-[var(--lp-ink)] hover:border-[var(--lp-blue)]")}>
            {s.tab}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="tela-foto" aria-labelledby={`tela-${shot.id}`} className="mt-6">
        <p className="mb-5 max-w-[62ch]">{shot.text}</p>
        <picture key={shot.id}>
          <source media="(max-width: 767px)" srcSet={shot.small} />
          <img src={shot.big} alt={shot.alt} loading="lazy" className="lp-screen mx-auto block h-auto w-full max-w-[420px] md:max-w-none" />
        </picture>
      </div>
    </div>
  );
}
