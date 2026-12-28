import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import {
  dataAvisoConclusao, mensagemPendenciasConclusao, pendenciasParaAviso,
} from "./pendenciasConclusao.mjs";

export const TIPO_PENDENCIAS_CONCLUSAO = "pendencias_conclusao";
const DESTINO = "./admin-assistente.html?revisaoConclusao=hoje#pendencias-conclusao";

function obterFirestore() {
  if (!getApps().length) {
    initializeApp({ credential: applicationDefault(), projectId: "isabele-nails-app" });
  }
  return getFirestore();
}

async function consultarPendenciasDia(db, data, agora) {
  const snap = await db.collection("agendamentos").where("data", "==", data).get();
  return pendenciasParaAviso(snap.docs.map((doc) => doc.data()), agora);
}

// A chave diária impede duplicação mesmo após reinício ou com duas instâncias.
export async function enfileirarAvisoConclusao({ pool, db, agora = new Date() }) {
  const data = dataAvisoConclusao(agora);
  if (!data) return { data: null, destinatarios: 0 };
  const pendencias = await consultarPendenciasDia(db, data, agora);
  if (!pendencias.length) return { data, destinatarios: 0 };
  const usuarios = await db.collection("usuarios").where("role", "==", "admin").get();
  const admins = usuarios.docs.filter((doc) => doc.data()?.ativo === true);
  const mensagem = mensagemPendenciasConclusao(pendencias.length);
  for (const admin of admins) {
    await pool.query(`
      INSERT INTO public.push_entregas (
        chave_evento, agendamento_id, destinatario_uid, tipo, titulo, mensagem, destino
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (chave_evento) DO NOTHING
    `, [
      `pendencias-conclusao:${data}:${admin.id}`, `assistente_conclusao_${data}`,
      admin.id, TIPO_PENDENCIAS_CONCLUSAO, mensagem.titulo, mensagem.mensagem, DESTINO,
    ]);
  }
  return { data, destinatarios: admins.length };
}

// Confere a agenda e o perfil imediatamente antes da entrega.
export async function validarAvisoConclusao(_pool, entrega, firestore, agora = new Date()) {
  const data = dataAvisoConclusao(agora);
  if (!data || entrega.destino !== DESTINO ||
      entrega.agendamento_id !== `assistente_conclusao_${data}` ||
      entrega.chave_evento !== `pendencias-conclusao:${data}:${entrega.destinatario_uid}`) return null;
  const db = firestore || obterFirestore();
  const usuario = await db.collection("usuarios").doc(entrega.destinatario_uid).get();
  if (!usuario.exists || usuario.data()?.role !== "admin" || usuario.data()?.ativo !== true) return null;
  const pendencias = await consultarPendenciasDia(db, data, agora);
  return pendencias.length ? mensagemPendenciasConclusao(pendencias.length) : null;
}

export function iniciarMonitorPendenciasConclusao(pool) {
  let executando = false;
  let ultimoDia = null;
  const executar = async () => {
    const agora = new Date();
    const data = dataAvisoConclusao(agora);
    if (!data || data === ultimoDia || executando) return;
    executando = true;
    try {
      await enfileirarAvisoConclusao({ pool, db: obterFirestore(), agora });
      ultimoDia = data;
    } catch (erro) {
      console.error("[Pendências de conclusão] Falha na verificação:", erro.message);
    } finally {
      executando = false;
    }
  };
  const timer = setInterval(executar, 60000);
  timer.unref?.();
  void executar();
  return () => clearInterval(timer);
}
