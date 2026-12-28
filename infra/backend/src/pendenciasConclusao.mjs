import { instanteAgendamentoSaoPaulo } from "./agendaLembretes.js";
import { obterHojeSaoPaulo } from "./agendamentoRegras.mjs";

export const STATUS_PENDENTES_CONCLUSAO = ["agendado", "confirmado", "reagendado"];
const ativos = new Set(STATUS_PENDENTES_CONCLUSAO);

function ativo(registro) {
  return ativos.has(String(registro?.status || "").trim().toLowerCase());
}

// Datas anteriores são pendências de revisão, mesmo em registros legados sem duração.
export function listarPendenciasAnteriores(registros, agora = new Date()) {
  const hoje = obterHojeSaoPaulo(agora);
  return registros.filter((item) =>
    ativo(item) && typeof item.data === "string" && item.data < hoje &&
    Boolean(instanteAgendamentoSaoPaulo(item.data, "12:00"))
  ).sort((a, b) => String(a.data).localeCompare(String(b.data)) ||
    String(a.horario || "").localeCompare(String(b.horario || "")));
}

// O aviso das 19h considera atendimentos do dia com término previsto até as 19h.
export function pendenciasParaAviso(registros, agora = new Date()) {
  const hoje = dataAvisoConclusao(agora);
  if (!hoje) return [];
  const limite = instanteAgendamentoSaoPaulo(hoje, "19:00");
  return registros.filter((item) => {
    if (!ativo(item) || item.data !== hoje) return false;
    const inicio = instanteAgendamentoSaoPaulo(item.data, item.horario);
    const duracao = Number(item.duracaoSnapshot ?? item.duracao ?? item.duracaoMinutos);
    if (!inicio || !Number.isInteger(duracao) || duracao <= 0 || duracao > 1440) return false;
    return inicio.getTime() + duracao * 60000 <= limite.getTime();
  });
}

export function dataAvisoConclusao(agora = new Date()) {
  if (!Number.isFinite(new Date(agora).getTime())) return null;
  const hoje = obterHojeSaoPaulo(agora);
  const limite = instanteAgendamentoSaoPaulo(hoje, "19:00");
  return limite && new Date(agora) >= limite ? hoje : null;
}

export function mensagemPendenciasConclusao(total) {
  if (!Number.isInteger(total) || total < 1) throw new TypeError("Total inválido");
  return {
    titulo: "Atendimentos para revisar",
    mensagem: total === 1
      ? "Há 1 atendimento de hoje com horário previsto encerrado e ainda sem conclusão. Se foi realizado, registre a conclusão no Assistente."
      : `Há ${total} atendimentos de hoje com horário previsto encerrado e ainda sem conclusão. Se foram realizados, registre as conclusões no Assistente.`,
  };
}
