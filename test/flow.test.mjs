// node test/flow.test.mjs  — simula conversas com um banco em memória
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handle } from "../src/flow.js";
const cfg = JSON.parse(readFileSync(new URL("../config.json", import.meta.url)));
function mem() {
  const st = {}, ag = []; let n = 0;
  return { ag,
    getState: async (p) => st[p], setState: async (p, s) => { st[p] = s; },
    isTaken: async (d, p, h) => ag.some((b) => b.dia === d && b.prof === p && b.hora === h && b.status === "ok"),
    book: async (b) => { ag.push({ ...b, id: ++n, status: "ok" }); return true; },
    myBookings: async (p, hoje) => ag.filter((b) => b.phone === p && b.dia >= hoje && b.status === "ok"),
    cancel: async (id, p) => { const b = ag.find((x) => x.id === id && x.phone === p && x.status === "ok"); if (b) b.status = "x"; return !!b; },
  };
}
const now = new Date("2026-12-21T12:00:00Z"); // segunda, 9h em Brasília
const s = mem();
const say = (p, m) => handle(cfg, s, p, m, now);
let r = await say("5511900000001", { text: "Oi" });
assert.equal(r[1].type, "list");
r = await say("5511900000001", { id: "m:agendar" });
assert.equal(r[0].rows.length, 5);
r = await say("5511900000001", { id: "s:2" });
r = await say("5511900000001", { id: "p:Rafael" });
const dia = r[0].rows[0].id; assert.equal(dia, "d:2026-12-21");
r = await say("5511900000001", { id: dia });
assert.equal(r[0].rows[0].title, "10:00", "9h já passou ou é agora: primeiro livre deve ser 10h");
r = await say("5511900000001", { id: r[0].rows[0].id });
r = await say("5511900000001", { text: "João" });
assert.equal(r[0].type, "buttons");
r = await say("5511900000001", { id: "ok" });
assert.match(r[0].text, /confirmado/);
assert.equal(s.ag.length, 1);
// dois clientes confirmando ao mesmo tempo: o banco recusa o segundo e o robô pede outro horário
const corrida = { ...mem(), book: async () => false };
corrida.setState("5511900000009", { passo: "conf", serv: 0, dia: "2026-12-22", hora: "10:00", profFinal: "Rafael", nome: "Ana" });
r = await handle(cfg, corrida, "5511900000009", { id: "ok" }, now);
assert.match(r[0].text, /Escolha outro/);
// segundo cliente não vê 10h com o Rafael
await say("5511900000002", { text: "oi" }); await say("5511900000002", { id: "m:agendar" });
await say("5511900000002", { id: "s:0" }); await say("5511900000002", { id: "p:Rafael" });
r = await say("5511900000002", { id: dia });
assert.equal(r[0].rows[0].title, "11:00");
// "tanto faz" oferece 10h com o Diego
await say("5511900000003", { text: "oi" }); await say("5511900000003", { id: "m:agendar" });
await say("5511900000003", { id: "s:0" }); await say("5511900000003", { id: "p:*" });
r = await say("5511900000003", { id: dia });
assert.equal(r[0].rows[0].id, "h:10:00|Diego");
// feriado fora da lista de dias? 25/12 aparece (bloqueio é aplicado no banco real), domingo não aparece
const dias = (await (async () => { await say("5511900000004", { text: "oi" }); await say("5511900000004", { id: "m:agendar" }); await say("5511900000004", { id: "s:0" }); return say("5511900000004", { id: "p:*" }); })())[0].rows.map((x) => x.title);
assert.ok(!dias.some((t) => t.startsWith("dom")));
// meus horários e cancelar
r = await say("5511900000001", { id: "m:meus" });
assert.equal(r[0].rows.length, 1);
r = await say("5511900000001", { id: r[0].rows[0].id });
assert.match(r[0].text, /cancelado/);
// pedir humano silencia o robô
await say("5511900000005", { text: "oi" });
r = await say("5511900000005", { id: "m:humano" });
assert.equal(r[1].type, "notify");
assert.deepEqual(await say("5511900000005", { text: "quanto custa?" }), []);
console.log("ok: todos os testes passaram");
