import test from "node:test";
import assert from "node:assert/strict";
import { consultasLimitadas } from "../agendaConsultasLimitadas.mjs";

test("respeita concorrência máxima 2 e mantém a ordem", async () => {
  let simultaneas = 0, maximo = 0;
  const resultados = await consultasLimitadas([1,2,3,4,5], async (n) => {
    simultaneas++; maximo = Math.max(maximo, simultaneas);
    await new Promise((resolve) => setTimeout(resolve, n % 2 ? 12 : 2));
    simultaneas--; return n * 10;
  }, 2);
  assert.equal(maximo, 2);
  assert.deepEqual(resultados.map(x => x.value), [10,20,30,40,50]);
  assert.ok(resultados.every(x => x.status === "fulfilled"));
});
test("falha em um grupo é preservada, sem impedir outros grupos", async () => {
  const resultados=await consultasLimitadas(["a","b","c"],async x=>{
    if(x==="b") throw Object.assign(new Error("indisponivel"),{code:"TIMEOUT"});
    return x.toUpperCase();
  });
  assert.deepEqual(resultados.map(x=>x.status),["fulfilled","rejected","fulfilled"]);
  assert.equal(resultados[1].reason.code,"TIMEOUT");
});
test("nenhuma consulta retorna vazio sem executar",async()=>{
  let chamadas=0;
  assert.deepEqual(await consultasLimitadas([],async()=>{chamadas++;}),[]);
  assert.equal(chamadas,0);
});
test("limite inválido falha antes de requisitar",async()=>{
  await assert.rejects(consultasLimitadas([1],async()=>1,0),TypeError);
});
