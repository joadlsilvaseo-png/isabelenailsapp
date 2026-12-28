import test from "node:test";
import assert from "node:assert/strict";
import {
  dataAvisoConclusao, listarPendenciasAnteriores, mensagemPendenciasConclusao, pendenciasParaAviso,
} from "../src/pendenciasConclusao.mjs";
import { enfileirarAvisoConclusao, validarAvisoConclusao } from "../src/pendenciasConclusaoMonitor.js";
import { processarEntrega } from "../src/pushWorker.js";

const antes = new Date("2026-12-28T21:59:59Z");
const depois = new Date("2026-12-28T22:00:00Z");
const itens = [
  { id: "a", data: "2026-12-27", horario: "16:00", status: "confirmado", duracao: 90 },
  { id: "b", data: "2026-12-28", horario: "16:00", status: "agendado", duracaoSnapshot: 90 },
  { id: "c", data: "2026-12-28", horario: "18:00", status: "reagendado", duracao: 60 },
  { id: "d", data: "2026-12-28", horario: "18:30", status: "confirmado", duracao: 60 },
  { id: "e", data: "2026-12-28", horario: "16:00", status: "concluido", duracao: 90 },
  { id: "f", data: "2026-12-27", horario: "16:00", status: "cancelado_cliente", duracao: 90 },
  { id: "g", data: "2026-12-28", horario: "16:00", status: "confirmado" },
  { id: "h", data: "2026-02-30", horario: "16:00", status: "confirmado", duracao: 90 },
];

test("revisão considera dias anteriores ativos e o horário civil de São Paulo", () => {
  assert.deepEqual(listarPendenciasAnteriores(itens, depois).map(x => x.id), ["a"]);
  assert.equal(dataAvisoConclusao(antes), null);
  assert.equal(dataAvisoConclusao(depois), "2026-12-28");
  assert.deepEqual(pendenciasParaAviso(itens, antes), []);
  assert.deepEqual(pendenciasParaAviso(itens, depois).map(x => x.id), ["b", "c"]);
  assert.deepEqual(pendenciasParaAviso(itens, new Date("2026-12-29T03:00:00Z")), []);
  assert.match(mensagemPendenciasConclusao(2).mensagem, /2 atendimentos/);
});

test("aviso diário é consolidado, deduplicável e revalidado antes do push", async () => {
  const registros = itens.map(x => ({ ...x }));
  const usuarios = [
    { id: "admin", role: "admin", ativo: true },
    { id: "inativo", role: "admin", ativo: false },
  ];
  const doc = item => ({ id: item.id, exists: true, data: () => item });
  const db = { collection(nome) {
    return {
      where(campo, op, valor) {
        assert.equal(op, "==");
        return { get: async () => ({ docs: (nome === "agendamentos" ? registros : usuarios)
          .filter(x => x[campo] === valor).map(doc) }) };
      },
      doc(id) { return { get: async () => usuarios.some(x => x.id === id)
        ? doc(usuarios.find(x => x.id === id)) : { exists: false } }; },
    };
  } };
  const entregas = new Map();
  const updates = [];
  const pool = { async query(sql, args) {
    if (sql.includes("INSERT INTO public.push_entregas")) {
      if (!entregas.has(args[0])) entregas.set(args[0], {
        id: 1, chave_evento: args[0], agendamento_id: args[1], destinatario_uid: args[2],
        tipo: args[3], titulo: args[4], mensagem: args[5], destino: args[6],
      });
    } else updates.push(args);
    return { rowCount: 1 };
  } };
  await enfileirarAvisoConclusao({ pool, db, agora: antes });
  assert.equal(entregas.size, 0);
  await enfileirarAvisoConclusao({ pool, db, agora: depois });
  await enfileirarAvisoConclusao({ pool, db, agora: depois });
  assert.equal(entregas.size, 1);
  const entrega = [...entregas.values()][0];
  assert.match(entrega.mensagem, /2 atendimentos/);
  assert.equal((await validarAvisoConclusao(pool, entrega, db, depois)).titulo, "Atendimentos para revisar");
  registros.find(x => x.id === "b").status = "concluido";
  let enviados = 0;
  assert.equal(await processarEntrega(pool, entrega, {
    firestore: db, agora: depois, enviar: async (item) => {
      assert.match(item.mensagem, /1 atendimento/);
      enviados++;
      return "enviado";
    },
  }), "enviado");
  registros.find(x => x.id === "c").status = "concluido";
  assert.equal(await processarEntrega(pool, entrega, {
    firestore: db, agora: depois, enviar: async () => { enviados++; return "enviado"; },
  }), "cancelado");
  assert.equal(enviados, 1);
  assert.deepEqual(updates.at(-1), [1, "cancelado"]);
  usuarios[0].ativo = false;
  assert.equal(await validarAvisoConclusao(pool, entrega, db, depois), null);
});
