/**
 * Dashboard | Planejamento da agenda (somente leitura).
 * A taxa só é calculada quando os bloqueios/PIX do dia foram confirmados
 * pela API existente. Nunca reconstitui bloqueios de datas passadas.
 */
import { obterJanelasAtendimento, obterJanelaAgendamento, obterHojeSaoPaulo } from "./infra/backend/src/agendamentoRegras.mjs";

const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;
const RE_MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const ATIVOS = new Set(["agendado", "confirmado", "reagendado", "concluido", "realizado"]);
const formatadorDia = new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" });

function status(valor) {
  return String(valor ?? "").trim().toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "_");
}
function dataValida(data) {
  if (!RE_DATA.test(String(data))) return false;
  const d = new Date(data + "T12:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === data;
}
function minutosHora(h) {
  if (!RE_HORA.test(String(h || ""))) return null;
  const [hora, minuto] = h.split(":").map(Number);
  return hora * 60 + minuto;
}
export function horaTexto(valor) {
  return String(Math.floor(valor / 60)).padStart(2, "0")
    + ":" + String(valor % 60).padStart(2, "0");
}
export function duracaoTexto(minutos) {
  if (!Number.isInteger(minutos) || minutos < 0) return "—";
  const horas = Math.floor(minutos / 60), resto = minutos % 60;
  return horas + "h" + (resto ? String(resto).padStart(2, "0") : "");
}
export function diaTexto(iso) {
  return iso.slice(8, 10) + "/" + iso.slice(5, 7);
}
export function tituloMes(mes) {
  if (!RE_MES.test(mes)) return "Mês inválido";
  const nome = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(mes + "-01T12:00:00Z"));
  return nome.charAt(0).toUpperCase() + nome.slice(1);
}
export function mesInicialDashboard(agora = new Date()) {
  const hoje = obterHojeSaoPaulo(agora);
  const janela = obterJanelaAgendamento(agora);
  const dia = Number(hoje.slice(-2));
  const [ano, mes] = hoje.slice(0, 7).split("-").map(Number);
  const seguinte = new Date(Date.UTC(ano, mes, 1)).toISOString().slice(0, 7);
  const fimSeguinte = seguinte + "-" + String(new Date(Date.UTC(
    Number(seguinte.slice(0, 4)), Number(seguinte.slice(5, 7)), 0,
  )).getUTCDate()).padStart(2, "0");
  return dia >= 25 && fimSeguinte <= janela.fim ? seguinte : hoje.slice(0, 7);
}

function intervalosValidos(lista, tipo = null) {
  if (!Array.isArray(lista)) return null;
  const result = [];
  for (const item of lista) {
    if (tipo !== null && item?.tipo !== tipo) continue;
    const inicio = Number(item?.inicioMinuto), fim = Number(item?.fimMinuto ?? item?.encerramentoMinuto);
    if (!Number.isInteger(inicio) || !Number.isInteger(fim)
      || inicio < 0 || fim > 1440 || fim <= inicio) return null;
    result.push({ inicio, fim });
  }
  return result;
}
function unir(lista) {
  const ordenados = [...lista].sort((a, b) => a.inicio - b.inicio || a.fim - b.fim);
  const resultado = [];
  for (const x of ordenados) {
    const ultimo = resultado.at(-1);
    if (ultimo && x.inicio <= ultimo.fim) ultimo.fim = Math.max(ultimo.fim, x.fim);
    else resultado.push({ ...x });
  }
  return resultado;
}
function total(lista) { return unir(lista).reduce((n, x) => n + x.fim - x.inicio, 0); }
function recortar(lista, limites) {
  return lista.flatMap(a => limites.map(b => ({
    inicio: Math.max(a.inicio, b.inicio), fim: Math.min(a.fim, b.fim),
  })).filter(x => x.fim > x.inicio));
}
function subtrair(lista, remocao) {
  let restante = unir(lista);
  for (const bloqueio of unir(remocao)) {
    restante = restante.flatMap(({ inicio, fim }) => {
      if (fim <= bloqueio.inicio || inicio >= bloqueio.fim) return [{ inicio, fim }];
      return [
        ...(inicio < bloqueio.inicio ? [{ inicio, fim: bloqueio.inicio }] : []),
        ...(fim > bloqueio.fim ? [{ inicio: bloqueio.fim, fim }] : []),
      ];
    });
  }
  return restante;
}
function dataAgendamento(a) { return String(a?.data ?? a?.dataAgendamento ?? a?.date ?? "").trim(); }
function horarioAgendamento(a) { return String(a?.horario ?? a?.hora ?? "").trim(); }
function duracaoAgendamento(a) {
  const n = Number(a?.duracaoSnapshot ?? a?.duracao ?? a?.duracaoMinutos);
  return Number.isInteger(n) && n > 0 && n <= 1440 ? n : null;
}
function compromisso(a) { return ATIVOS.has(status(a?.status)); }
function diaCalendario(iso) { return formatadorDia.format(new Date(iso + "T12:00:00Z")); }

export function construirDiasMes(mes, hoje, fimJanela, agendamentos) {
  if (!RE_MES.test(mes) || !dataValida(hoje) || !dataValida(fimJanela)) {
    throw new TypeError("Mês ou janela de consulta inválidos");
  }
  const [ano, numeroMes] = mes.split("-").map(Number);
  const ultimoDia = new Date(Date.UTC(ano, numeroMes, 0)).getUTCDate();
  const registros = new Map();
  for (const a of Array.isArray(agendamentos) ? agendamentos : []) {
    if (!compromisso(a)) continue;
    const data = dataAgendamento(a);
    if (!dataValida(data) || data.slice(0, 7) !== mes) continue;
    if (!registros.has(data)) registros.set(data, []);
    registros.get(data).push(a);
  }
  return Array.from({ length: ultimoDia }, (_, i) => {
    const data = mes + "-" + String(i + 1).padStart(2, "0");
    const janelas = obterJanelasAtendimento(data);
    return {
      data, dia: i + 1, semana: diaCalendario(data),
      janelas, agendamentos: (registros.get(data) || []).sort((a, b) =>
        horarioAgendamento(a).localeCompare(horarioAgendamento(b))),
      consultavel: janelas.length > 0 && data >= hoje && data <= fimJanela,
      fechadoCodigo: janelas.length === 0,
      passado: data < hoje,
    };
  });
}

/** API: limite de 7 dias e intervalo máximo de 6 dias corridos por chamada. */
export function lotesDeConsulta(dias) {
  const grupos = new Map();
  let indice = 0, inicio = null;
  for (const dia of dias) {
    if (!dia.consultavel) continue;
    const diaMs = Date.parse(dia.data + "T12:00:00Z");
    if (inicio === null || (diaMs - inicio) / 86400000 > 6) {
      indice++;
      inicio = diaMs;
    }
    const grupo = grupos.get(indice) || [];
    grupo.push(dia.data);
    grupos.set(indice, grupo);
  }
  return [...grupos.values()];
}

/** Intervalos de bloqueio e reserva não são intercambiáveis. */
export function analisarDiaAgenda(dia, intervalosRecebidos) {
  const base = {
    ...dia, quantidade: dia.agendamentos.length,
    capacidade: null, ocupado: null, bloqueado: null, reservaPix: null,
    livre: null, percentual: null, estado: "",
    slots: [], confiavel: false, horariosInvalidos: false,
  };
  if (dia.fechadoCodigo) {
    return { ...base, estado: "Fechado por regra", tipo: "fechado-codigo" };
  }
  if (!dia.consultavel) {
    const tipo = dia.passado ? "historico" : "fora-janela";
    return { ...base, estado: dia.passado ? "Histórico sem bloqueios" : "Fora da janela de reservas", tipo };
  }
  const janelas = intervalosValidos(dia.janelas);
  const bloqueios = intervalosValidos(intervalosRecebidos, "bloqueio");
  const reservas = intervalosValidos(intervalosRecebidos, "reserva");
  if (!janelas || !bloqueios || !reservas) {
    return { ...base, estado: "Consulta indisponível", tipo: "indisponivel" };
  }
  const janelasU = unir(janelas);
  const bloqueiosRecortados = recortar(bloqueios, janelasU);
  const livresEstruturais = subtrair(janelasU, bloqueiosRecortados);
  const ocupados = [];
  for (const agendamento of dia.agendamentos) {
    const inicio = minutosHora(horarioAgendamento(agendamento));
    const duracao = duracaoAgendamento(agendamento);
    if (inicio === null || duracao === null || inicio + duracao > 1440) {
      return { ...base, estado: "Duração/hora incompleta", tipo: "incompleto", horariosInvalidos: true };
    }
    ocupados.push({ inicio, fim: inicio + duracao });
  }
  const ocupadosNaAgenda = unir(recortar(ocupados, livresEstruturais));
  const pixNaAgenda = unir(recortar(reservas, livresEstruturais));
  const pixSemAgendamento = subtrair(pixNaAgenda, ocupadosNaAgenda);
  const capacidade = total(livresEstruturais);
  const ocupado = total(ocupadosNaAgenda);
  const reservaPix = total(pixSemAgendamento);
  const bloqueado = total(bloqueiosRecortados);
  const livre = Math.max(0, capacidade - ocupado - reservaPix);
  const percentual = capacidade > 0 ? Math.min(100, 100 * ocupado / capacidade) : null;
  const estado = capacidade === 0 ? "Fechado manualmente"
    : percentual >= 95 ? "Quase lotado"
    : percentual >= 75 ? "Alta ocupação"
    : percentual <= 35 ? "Baixa ocupação" : "Em preenchimento";
  return {
    ...base, capacidade, ocupado, reservaPix, bloqueado, livre, percentual,
    estado, tipo: capacidade === 0 ? "fechado-manual" : "consultado",
    confiavel: true,
    slots: criarSlotsDia(janelasU, bloqueiosRecortados, ocupadosNaAgenda, pixSemAgendamento),
  };
}
function sobrepoe(sl, lista) {
  return lista.some(x => sl.inicio < x.fim && sl.fim > x.inicio);
}
function criarSlotsDia(janelas, bloqueios, ocupados, pix) {
  if (!janelas.length) return [];
  const inicio = Math.floor(janelas[0].inicio / 15) * 15;
  const fim = Math.ceil(janelas.at(-1).fim / 15) * 15;
  const slots = [];
  for (let m = inicio; m < fim; m += 15) {
    const intervalo = { inicio: m, fim: m + 15 };
    const tipo = !sobrepoe(intervalo, janelas) ? "fora"
      : sobrepoe(intervalo, bloqueios) ? "bloqueado"
        : sobrepoe(intervalo, ocupados) ? "ocupado"
          : sobrepoe(intervalo, pix) ? "pix" : "livre";
    slots.push({ inicio: m, fim: m + 15, tipo });
  }
  return slots;
}

export function resumirAgendaMensal(dias, hoje) {
  const confirmados = dias.filter(x => x.confiavel);
  const diasExpediente = dias.filter(x => !x.fechadoCodigo);
  const totalReservas = dias.reduce((n, d) => n + d.quantidade, 0);
  const somar = chave => confirmados.reduce((n, d) => n + (d[chave] ?? 0), 0);
  const capacidade = somar("capacidade"), ocupado = somar("ocupado");
  const mensalCompleto = confirmados.length === diasExpediente.length && diasExpediente.length > 0;
  const percentual = capacidade > 0 ? 100 * ocupado / capacidade : null;
  const oportunidades = [];
  for (const d of dias) {
    if (d.data < hoje) continue;
    if (d.fechadoCodigo) {
      if (d.quantidade) oportunidades.push({
        data: d.data, tipo: "atencao", titulo: "Atendimento em dia fechado",
        descricao: "Há atendimentos registrados em data fechada por regra. Confira a programação antes de divulgar horários.",
      });
      continue;
    }
    if (!d.confiavel || d.capacidade === 0) continue;
    if (d.percentual >= 75 && d.bloqueado >= 15) oportunidades.push({
      data: d.data, tipo: "rever-bloqueio", titulo: "Revisar horários fechados",
      descricao: "Dia com alta ocupação e bloqueios manuais. Avalie se algum intervalo pode ser reaberto.",
    });
    else if (d.percentual >= 90) oportunidades.push({
      data: d.data, tipo: "avaliar-expediente", titulo: "Avaliar ampliação de expediente",
      descricao: "Dia quase lotado. Novos horários fora do expediente exigem revisão das regras de agendamento.",
    });
    else if (d.percentual <= 35 && d.capacidade >= 180 && d.livre >= 120) oportunidades.push({
      data: d.data, tipo: "divulgar", titulo: "Divulgar horários disponíveis",
      descricao: "Há capacidade disponível. Considere divulgar os horários existentes antes de abrir novos.",
    });
  }
  const prioridade = { atencao: 0, "rever-bloqueio": 1, "avaliar-expediente": 2, divulgar: 3 };
  oportunidades.sort((a, b) => prioridade[a.tipo] - prioridade[b.tipo] || a.data.localeCompare(b.data));
  return {
    totalReservas, totalDias: dias.length, diasComAtendimento: dias.filter(d => d.quantidade > 0).length,
    diasConsultados: confirmados.length, diasExpediente: diasExpediente.length,
    capacidade, ocupado, bloqueado: somar("bloqueado"),
    livre: somar("livre"), reservaPix: somar("reservaPix"),
    percentual, cobertura: mensalCompleto ? "completo"
      : confirmados.length ? "parcial" : "indisponivel",
    oportunidades,
  };
}

export function construirAnaliseMensal({ mes, hoje, fimJanela, agendamentos, intervalosPorData = {} }) {
  const dias = construirDiasMes(mes, hoje, fimJanela, agendamentos)
    .map(d => analisarDiaAgenda(d, intervalosPorData[d.data]));
  return { mes, titulo: tituloMes(mes), dias, resumo: resumirAgendaMensal(dias, hoje) };
}
