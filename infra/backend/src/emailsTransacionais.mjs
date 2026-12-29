import { createHash } from "node:crypto";
import { agendamentoAtivo, extrairAgendamento, instanteAgendamentoSaoPaulo } from "./agendaLembretes.js";

export const MINUTO = 60_000;
export const HORA = 60 * MINUTO;
const hash = (valor) => createHash("sha256").update(valor).digest("hex");
const escapar = (valor) => String(valor ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function configuracaoEmails(env = process.env) {
  if (env.RESEND_EMAIL_ENABLED !== "true") return null;
  const apiKey = String(env.RESEND_API_KEY || "").trim();
  const from = String(env.RESEND_FROM || "").trim();
  let url;
  try { url = new URL(env.RESEND_APP_URL); } catch { return null; }
  if (!apiKey || !from || /[\r\n]/.test(from) || url.protocol !== "https:" ||
      url.username || url.password || url.search || url.hash) return null;
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  const limite = (valor, padrao, maximo) => {
    if (valor == null || valor === "") return padrao;
    const numero = Number(valor);
    return Number.isSafeInteger(numero) && numero > 0 && numero <= maximo ? numero : null;
  };
  const diario = limite(env.RESEND_LIMITE_DIARIO, 100, 100000);
  const mensal = limite(env.RESEND_LIMITE_MENSAL, 3000, 1000000);
  if (!diario || !mensal) return null;
  return { apiKey, from, appUrl: url.href, diario, mensal };
}

export function chaveIdempotencia(chave) {
  return "isabele-" + hash(chave);
}

export function planejarAgendamento(dados, id, agora = new Date(), ativadoEm = agora) {
  const agendamento = extrairAgendamento(dados, id);
  if (!agendamento.id || !agendamento.clienteId || !agendamento.servico ||
      !agendamentoAtivo(agendamento)) return [];
  const inicio = instanteAgendamentoSaoPaulo(agendamento.data, agendamento.horario);
  const atual = new Date(agora).getTime();
  const ativacao = new Date(ativadoEm).getTime();
  if (!inicio || inicio.getTime() <= atual || !Number.isFinite(ativacao)) return [];
  const criado = dados?.dataCriacao?.toDate?.() ||
    (dados?.dataCriacao instanceof Date ? dados.dataCriacao : null);
  const eventos = [];
  if (agendamento.status === "confirmado" && criado && criado.getTime() >= ativacao &&
      criado.getTime() <= atual) {
    eventos.push({
      chave: `confirmacao:${id}`, tipo: "confirmacao", referencia: id,
      uid: agendamento.clienteId, enviarApos: criado,
    });
  }
  const lembrete = inicio.getTime() - HORA;
  // Uma consulta periódica pode chegar alguns segundos depois do horário previsto.
  if (lembrete >= ativacao && lembrete >= atual - 2 * MINUTO) {
    eventos.push({
      chave: `lembrete_1h:${id}:${agendamento.data}:${agendamento.horario}`,
      tipo: "lembrete_1h", referencia: id, uid: agendamento.clienteId,
      data: agendamento.data, horario: agendamento.horario, enviarApos: new Date(lembrete),
    });
  }
  return eventos;
}

export function validarAgendamentoEmail(dados, evento, agora = new Date()) {
  if (!dados) return false;
  const agendamento = extrairAgendamento(dados, evento.referencia_id);
  const inicio = instanteAgendamentoSaoPaulo(agendamento.data, agendamento.horario);
  if (!agendamentoAtivo(agendamento) || agendamento.clienteId !== evento.cliente_uid ||
      !inicio || inicio.getTime() <= new Date(agora).getTime()) return false;
  if (evento.tipo === "confirmacao") return agendamento.status === "confirmado";
  return evento.tipo === "lembrete_1h" &&
    agendamento.data === evento.data_agendamento &&
    agendamento.horario === evento.horario &&
    inicio.getTime() - new Date(agora).getTime() <= HORA &&
    inicio.getTime() - new Date(agora).getTime() >= HORA - 10 * MINUTO;
}

export function montarMensagem(tipo, dados, email, config) {
  const data = /^\d{4}-\d{2}-\d{2}$/.test(dados.data || "")
    ? dados.data.split("-").reverse().join("/") : "";
  const servico = String(dados.servico || "Atendimento").slice(0, 120);
  const momento = [data, dados.horario ? `às ${dados.horario}` : ""].filter(Boolean).join(" ");
  const conteudo = {
    pix_pendente: ["Seu pagamento PIX está pendente", `A reserva de ${servico} para ${momento} ainda aguarda o pagamento do sinal. O prazo termina em ${dados.venceLocal || "breve"}. Se já pagou, aguarde a confirmação e evite pagar novamente.`],
    reserva_expirada: ["Sua reserva expirou", `A reserva de ${servico} para ${momento} expirou e o agendamento não foi confirmado. Consulte o aplicativo antes de fazer uma nova reserva.`],
    confirmacao: ["Agendamento confirmado", `Seu atendimento de ${servico} está confirmado para ${momento}.`],
    lembrete_1h: ["Seu atendimento é em 1 hora", `Seu atendimento de ${servico} está marcado para ${momento}. Esperamos você!`],
  }[tipo];
  if (!conteudo) throw new Error("TIPO_INVALIDO");
  const pagina = tipo === "pix_pendente" ? "principal.html" : "meus-agendamentos.html";
  const chamada = tipo === "pix_pendente" ? "Acessar pagamento pendente" : "Consultar meus agendamentos";
  const destino = new URL(pagina, config.appUrl).href;
  const [subject, mensagem] = conteudo;
  const text = `${mensagem}\n\n${chamada}: ${destino}\n\nIsabele Mariana Nails`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#4d2032"><h2>${escapar(subject)}</h2><p>${escapar(mensagem)}</p><p><a href="${escapar(destino)}" style="background:#591c31;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">${escapar(chamada)}</a></p><p>Isabele Mariana Nails</p></div>`;
  return { from: config.from, to: [email], subject, text, html };
}

export function hashMensagem(mensagem) {
  return hash(JSON.stringify(mensagem));
}

export function codigoSeguro(erro) {
  const codigo = String(erro?.code || erro?.name || "");
  return /^[A-Za-z0-9_]{1,60}$/.test(codigo) ? codigo : "ERRO_TECNICO";
}
