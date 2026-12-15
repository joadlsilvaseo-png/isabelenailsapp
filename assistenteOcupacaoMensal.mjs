/**
 * Percentual simples e auditável de ocupação para o Assistente Isabele.
 * Sem escrita de agenda; usa exclusivamente as janelas oficiais e bloqueios
 * retornados pela consulta agrupada existente da disponibilidade.
 */
import { obterJanelasAtendimento } from "./infra/backend/src/agendamentoRegras.mjs?v=2.5.0";

const STATUS_OCUPADOS = new Set(["agendado", "confirmado", "reagendado", "concluido", "realizado"]);
const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

function normalizarStatus(valor) {
  return String(valor ?? "").trim().toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "_");
}
function diaISO(data) { return data.toISOString().slice(0, 10); }
function dataValida(iso) {
  if (!DATA_ISO.test(iso)) return false;
  return diaISO(new Date(iso + "T12:00:00Z")) === iso;
}
function ultimoDiaMes(ano, mes) {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}
function obterMes(iso) {
  const [ano, mes] = iso.split("-").map(Number);
  return { ano, mes };
}
function periodoMes(ano, mes) {
  const prefixo = ano + "-" + String(mes).padStart(2, "0");
  return { inicio: prefixo + "-01", fim: prefixo + "-" + ultimoDiaMes(ano, mes) };
}
function nomeMes(iso) {
  const texto = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(iso + "T12:00:00Z"));
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/**
 * Depois do dia 25, prefere o mês seguinte apenas se estiver COMPLETO
 * dentro da janela de agendamento já publicada (ex.: dezembro/2026 em novembro).
 * No mês atual, exibe ocupação do período restante para não estimar bloqueios
 * de datas passadas, que a API de disponibilidade não permite consultar.
 */
export function prepararPeriodoOcupacaoMensal(hoje, fimJanela) {
  if (!dataValida(hoje) || !dataValida(fimJanela) || fimJanela < hoje) return null;
  let { ano, mes } = obterMes(hoje);
  const proximo = mes === 12 ? { ano: ano + 1, mes: 1 } : { ano, mes: mes + 1 };
  const periodoSeguinte = periodoMes(proximo.ano, proximo.mes);
  const mostrarSeguinte = Number(hoje.slice(8)) >= 25 && periodoSeguinte.fim <= fimJanela;
  if (mostrarSeguinte) ({ ano, mes } = proximo);
  const mesSelecionado = periodoMes(ano, mes);
  const inicio = mesSelecionado.inicio > hoje ? mesSelecionado.inicio : hoje;
  const fim = mesSelecionado.fim <= fimJanela ? mesSelecionado.fim : fimJanela;
  if (inicio > fim) return null;
  const dias = [];
  const ultimo = Number(fim.slice(8));
  for (let dia = Number(inicio.slice(8)); dia <= ultimo; dia++) {
    const data = ano + "-" + String(mes).padStart(2, "0") + "-" + String(dia).padStart(2, "0");
    const janelas = obterJanelasAtendimento(data);
    if (janelas.length) dias.push({ data, janelas });
  }
  const parcial = inicio !== mesSelecionado.inicio || fim !== mesSelecionado.fim;
  return { inicio, fim, dias, titulo: nomeMes(mesSelecionado.inicio),
    parcial, descricao: parcial ? "Restante do mês" : "Mês completo" };
}

/** Consulta em grupos de até 7 dias corridos, respeitando a rota existente. */
export function agruparDatasOcupacao(periodo) {
  const dias = periodo?.dias || [];
  const grupos = new Map();
  const inicio = Date.parse(periodo.inicio + "T12:00:00Z");
  for (const { data } of dias) {
    const indice = Math.floor((Date.parse(data + "T12:00:00Z") - inicio) / (7 * 86400000));
    const grupo = grupos.get(indice) || [];
    grupo.push(data);
    grupos.set(indice, grupo);
  }
  return [...grupos.values()];
}

function intervalosValidos(registros) {
  if (!Array.isArray(registros)) return null;
  const resultado = [];
  for (const registro of registros) {
    const inicio = Number(registro?.inicioMinuto);
    const fim = Number(registro?.fimMinuto ?? registro?.encerramentoMinuto);
    if (!Number.isInteger(inicio) || !Number.isInteger(fim) || inicio < 0
      || fim > 1440 || fim <= inicio) return null;
    resultado.push({ inicio, fim });
  }
  return resultado;
}
function uniaoMinutos(intervalos) {
  if (!intervalos.length) return 0;
  const ordenados = [...intervalos].sort((a, b) => a.inicio - b.inicio || a.fim - b.fim);
  let soma = 0, inicio = ordenados[0].inicio, fim = ordenados[0].fim;
  for (const intervalo of ordenados.slice(1)) {
    if (intervalo.inicio > fim) {
      soma += fim - inicio;
      inicio = intervalo.inicio;
      fim = intervalo.fim;
    } else fim = Math.max(fim, intervalo.fim);
  }
  return soma + fim - inicio;
}
function recortar(intervalos, janelas) {
  return intervalos.flatMap(({ inicio, fim }) => janelas.map((janela) => ({
    inicio: Math.max(inicio, janela.inicio), fim: Math.min(fim, janela.fim),
  })).filter((x) => x.fim > x.inicio));
}
function retirarBloqueios(janelas, bloqueios) {
  let livres = [...janelas];
  for (const bloqueio of bloqueios) {
    livres = livres.flatMap(({ inicio, fim }) => {
      if (bloqueio.fim <= inicio || bloqueio.inicio >= fim) return [{ inicio, fim }];
      return [
        ...(bloqueio.inicio > inicio ? [{ inicio, fim: bloqueio.inicio }] : []),
        ...(bloqueio.fim < fim ? [{ inicio: bloqueio.fim, fim }] : []),
      ];
    });
  }
  return livres;
}
function horarioEmMinutos(horario) {
  if (!HORA.test(String(horario || ""))) return null;
  const [horas, minutos] = horario.split(":").map(Number);
  return horas * 60 + minutos;
}

/**
 * Numerador: somente agendamentos ativos ou concluídos que efetivamente
 * ocupam tempo. Nunca soma reservas PIX ainda pendentes nem cancelamentos.
 * Denominador: expediente programado no período - fechamentos manuais,
 * descontando sobreposições. União evita dupla contagem de agendamentos.
 * Falha fechada se houver serviço elegível sem duração ou horário confiável.
 */
export function calcularOcupacaoMensal({ periodo, agendamentos, bloqueiosPorData }) {
  if (!periodo || !Array.isArray(agendamentos) || !bloqueiosPorData
    || typeof bloqueiosPorData !== "object") {
    return { disponivel: false, motivo: "Dados da agenda incompletos." };
  }
  let capacidadeMinutos = 0, reservadosMinutos = 0;
  const registrosPorDia = new Map();
  for (const agendamento of agendamentos) {
    if (!STATUS_OCUPADOS.has(normalizarStatus(agendamento?.status))) continue;
    const dia = String(agendamento?.data || agendamento?.dataAgendamento || "").trim();
    if (dia < periodo.inicio || dia > periodo.fim) continue;
    const lista = registrosPorDia.get(dia) || [];
    lista.push(agendamento);
    registrosPorDia.set(dia, lista);
  }
  for (const { data, janelas } of periodo.dias) {
    const expediente = intervalosValidos(janelas);
    const bloqueados = intervalosValidos(bloqueiosPorData[data]);
    if (!expediente || !bloqueados) {
      return { disponivel: false, motivo: "Não foi possível confirmar os bloqueios da agenda." };
    }
    const abertos = retirarBloqueios(expediente, bloqueados);
    capacidadeMinutos += uniaoMinutos(abertos);
    const ocupacoes = [];
    for (const item of registrosPorDia.get(data) || []) {
      const inicio = horarioEmMinutos(item.horario || item.hora);
      const duracao = Number(item.duracaoSnapshot ?? item.duracao ?? item.duracaoMinutos);
      if (inicio === null || !Number.isInteger(duracao) || duracao < 1 || duracao > 1440
        || inicio + duracao > 1440) {
        return { disponivel: false, motivo: "Há agendamentos sem horário ou duração confiável." };
      }
      ocupacoes.push({ inicio, fim: inicio + duracao });
    }
    reservadosMinutos += uniaoMinutos(recortar(ocupacoes, abertos));
  }
  if (capacidadeMinutos <= 0) {
    return { disponivel: false, motivo: "Sem expediente disponível no período selecionado." };
  }
  const percentual = Math.min(100, Math.max(0, 100 * reservadosMinutos / capacidadeMinutos));
  return { disponivel: true, percentual, capacidadeMinutos, reservadosMinutos,
    livresMinutos: Math.max(0, capacidadeMinutos - reservadosMinutos) };
}
