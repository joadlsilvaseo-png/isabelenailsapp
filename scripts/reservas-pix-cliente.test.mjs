import test from "node:test";
import assert from "node:assert/strict";
import { iniciarReservasPixCliente } from "../reservasPixCliente.mjs";

class Elemento {
  constructor(tag = "div") {
    this.tag = tag; this.children = []; this.dataset = {}; this.listeners = {}; this.hidden = true;
    this.textContent = ""; this.mapa = {};
  }
  append(...itens) { this.children.push(...itens); }
  replaceChildren(...itens) { this.children = itens; }
  setAttribute() {}
  addEventListener(nome, fn) { this.listeners[nome] = fn; }
  querySelector(seletor) { return this.mapa[seletor]; }
}
function secao() {
  const raiz = new Elemento();
  for (const seletor of [".reservas-pix__lista", "[data-reservas-estado]", "[data-reservas-mais]"])
    raiz.mapa[seletor] = new Elemento();
  return raiz;
}
const esperar = () => new Promise(resolve => setImmediate(resolve));

test("card e histórico carregam separadamente, com retomada e nova página", async () => {
  const pendentes = secao(), historico = secao();
  const docAnterior = globalThis.document;
  globalThis.document = {
    createElement: tag => new Elemento(tag),
    querySelector: seletor => seletor.includes("pendentes") ? pendentes : historico,
    addEventListener() {}, removeEventListener() {},
  };
  let aberto;
  try {
    const parar = iniciarReservasPixCliente({
      user: { uid: "a" },
      consultarReservas: async (_, tipo, offset) => tipo === "pendentes"
        ? { reservas: [{ reservaId: "r1", servico: "Manicure", data: "2027-01-15", horario: "10:00" }] }
        : { reservas: [{ servico: "Pedicure", data: "2027-01-14", horario: "09:00", estado: "expirada" }],
            proximoOffset: offset ? null : 20 },
      abrir: async reserva => { aberto = reserva.reservaId; },
    });
    await esperar();
    assert.equal(pendentes.hidden, false);
    assert.equal(historico.hidden, false);
    const lista = pendentes.mapa[".reservas-pix__lista"];
    const botao = lista.children[0].children.find(e => e.tag === "button");
    await botao.listeners.click();
    assert.equal(aberto, "r1");
    historico.mapa["[data-reservas-mais]"].onclick();
    await esperar();
    assert.equal(historico.mapa[".reservas-pix__lista"].children.length, 2);
    parar();
  } finally { globalThis.document = docAnterior; }
});

test("sem reserva ativa o card desaparece e erros oferecem nova tentativa", async () => {
  const pendentes = secao(), historico = secao();
  const docAnterior = globalThis.document;
  globalThis.document = {
    createElement: tag => new Elemento(tag),
    querySelector: seletor => seletor.includes("pendentes") ? pendentes : historico,
    addEventListener() {}, removeEventListener() {},
  };
  try {
    const parar = iniciarReservasPixCliente({ user: {}, consultarReservas: async (_, tipo) => {
      if (tipo === "historico") throw new Error("offline");
      return { reservas: [] };
    } });
    await esperar();
    assert.equal(pendentes.hidden, true);
    assert.equal(historico.hidden, false);
    assert.equal(historico.mapa["[data-reservas-estado]"].children[0].tag, "button");
    parar();
  } finally { globalThis.document = docAnterior; }
});
