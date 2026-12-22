// Lógica da conversa do robô de agendamento. Não depende do WhatsApp nem do banco:
// recebe a mensagem do cliente e devolve as respostas a enviar.
// store: { getState(phone), setState(phone, st), isTaken(dia, prof, hora), book(b), myBookings(phone, hoje), cancel(id, phone) }

export const brl = (v) => "R$ " + v.toFixed(2).replace(".", ",");
const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

export function ymd(d) {
  return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
}
export function label(s) {
  const [y, m, d] = s.split("-").map(Number);
  return DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] + " " + String(d).padStart(2, "0") + "/" + String(m).padStart(2, "0");
}
// "agora" no fuso da loja, como data UTC deslocada (só para ler dia e hora)
export function localNow(cfg, now = new Date()) {
  return new Date(now.getTime() + cfg.fusoHoras * 3600e3);
}
export function proximosDias(cfg, now) {
  const base = localNow(cfg, now), r = [];
  for (let i = 0; r.length < cfg.diasParaFrente && i < 21; i++) {
    const d = new Date(base.getTime() + i * 86400e3);
    if (cfg.diasAbertos.includes(d.getUTCDay())) r.push(ymd(d));
  }
  return r;
}

// Respostas: {type:"text", text} | {type:"buttons", text, buttons:[{id,title}]} (até 3)
//            {type:"list", text, button, rows:[{id,title,description}]} (até 10)
const T = (text) => ({ type: "text", text });
const menu = (cfg) => ({
  type: "list", text: "Como posso ajudar?", button: "Ver opções",
  rows: [
    { id: "m:agendar", title: "Agendar horário" },
    { id: "m:precos", title: "Ver preços" },
    { id: "m:meus", title: "Meus horários" },
    { id: "m:endereco", title: "Endereço e horário" },
    { id: "m:humano", title: "Falar com " + cfg.nomeAtendente },
  ],
});

export async function handle(cfg, store, phone, msg, now = new Date()) {
  // msg: { id?: "m:agendar" (resposta de botão/lista), text?: "oi" }
  const st = (await store.getState(phone)) || { passo: "inicio" };
  const id = msg.id || "";
  const txt = (msg.text || "").trim();
  const low = txt.toLowerCase();
  const out = [];
  const save = (s) => store.setState(phone, s);

  if (st.passo === "humano" && !/^(menu|robô|robo)$/.test(low)) return out; // pessoa atendendo: robô fica quieto
  if (low === "menu" || /^(oi|olá|ola|bom dia|boa tarde|boa noite|menu)\b/.test(low) && st.passo !== "nome") {
    await save({ passo: "menu" });
    if (st.passo === "inicio") out.push(T(`Olá! 👋 Aqui é o atendimento automático da ${cfg.nomeLoja}. Eu marco seu horário em menos de um minuto.`));
    out.push(menu(cfg));
    return out;
  }

  if (id === "m:agendar") {
    await save({ passo: "serv" });
    out.push({ type: "list", text: "Qual serviço?", button: "Serviços",
      rows: cfg.servicos.map((s, i) => ({ id: "s:" + i, title: s.nome.slice(0, 24), description: `${brl(s.preco)} · ${s.minutos} min` })) });
    return out;
  }
  if (id === "m:precos") {
    out.push(T(cfg.servicos.map((s) => `${s.nome}: ${brl(s.preco)} (${s.minutos} min)`).join("\n")), menu(cfg));
    return out;
  }
  if (id === "m:endereco") { out.push(T(cfg.endereco), menu(cfg)); return out; }
  if (id === "m:humano") {
    await save({ passo: "humano" });
    out.push(T(`Certo! Avisei ${cfg.nomeAtendente}, que te responde aqui em instantes. Para voltar ao atendimento automático, digite menu.`));
    out.push({ type: "notify", text: `Cliente ${phone} pediu para falar com uma pessoa.` });
    return out;
  }
  if (id === "m:meus") {
    const mine = await store.myBookings(phone, ymd(localNow(cfg, now)));
    if (!mine.length) { out.push(T("Você não tem horário marcado."), menu(cfg)); return out; }
    out.push({ type: "list", text: "Seus horários. Toque em um para cancelar:", button: "Meus horários",
      rows: mine.slice(0, 10).map((b) => ({ id: "c:" + b.id, title: `${label(b.dia)} ${b.hora}`, description: `${b.servico} com ${b.prof}` })) });
    return out;
  }
  if (id.startsWith("c:")) {
    const ok = await store.cancel(Number(id.slice(2)), phone);
    out.push(T(ok ? "Horário cancelado. Se quiser, marque outro pelo menu." : "Não achei esse horário."), menu(cfg));
    if (ok) out.push({ type: "notify", text: `Cliente ${phone} cancelou um horário.` });
    return out;
  }

  if (st.passo === "serv" && id.startsWith("s:")) {
    const serv = cfg.servicos[Number(id.slice(2))];
    if (!serv) return [menu(cfg)];
    const s = { passo: "prof", serv: Number(id.slice(2)) };
    if (cfg.profissionais.length === 1) { s.prof = cfg.profissionais[0]; s.passo = "dia"; await save(s); return [listaDias(cfg, now)]; }
    await save(s);
    return [{ type: "list", text: "Com quem?", button: "Profissionais",
      rows: [...cfg.profissionais.map((p) => ({ id: "p:" + p, title: p.slice(0, 24) })), { id: "p:*", title: "Tanto faz" }] }];
  }
  if (st.passo === "prof" && id.startsWith("p:")) {
    await save({ ...st, passo: "dia", prof: id === "p:*" ? null : id.slice(2) });
    return [listaDias(cfg, now)];
  }
  if (st.passo === "dia" && id.startsWith("d:")) {
    const dia = id.slice(2);
    const livres = await horariosLivres(cfg, store, dia, st.prof, now);
    if (!livres.length) return [T("Esse dia já está cheio."), listaDias(cfg, now)];
    await save({ ...st, passo: "hora", dia });
    return [{ type: "list", text: `Horários livres ${label(dia)}:`, button: "Horários",
      rows: livres.slice(0, 10).map(([h, p]) => ({ id: `h:${h}|${p}`, title: h, description: "com " + p })) }];
  }
  if (st.passo === "hora" && id.startsWith("h:")) {
    const [hora, prof] = id.slice(2).split("|");
    await save({ ...st, passo: "nome", hora, profFinal: prof });
    return [T("Para finalizar, qual é o seu nome?")];
  }
  if (st.passo === "nome" && txt) {
    if (txt.length < 2) return [T("Me diga seu nome, por favor.")];
    const s = { ...st, passo: "conf", nome: txt.slice(0, 40) };
    await save(s);
    const sv = cfg.servicos[s.serv];
    return [{ type: "buttons", text: `Confere?\n✂️ ${sv.nome} (${brl(sv.preco)})\n💈 ${s.profFinal}\n📅 ${label(s.dia)} às ${s.hora}\n🙋 ${s.nome}`,
      buttons: [{ id: "ok", title: "Confirmar" }, { id: "mudar", title: "Mudar" }] }];
  }
  if (st.passo === "conf" && id === "ok") {
    const sv = cfg.servicos[st.serv];
    const livre = !(await store.isTaken(st.dia, st.profFinal, st.hora));
    if (!livre || !(await store.book({ phone, nome: st.nome, servico: sv.nome, prof: st.profFinal, dia: st.dia, hora: st.hora }))) {
      await save({ ...st, passo: "dia" });
      return [T("Puxa, alguém acabou de pegar esse horário. Escolha outro:"), listaDias(cfg, now)];
    }
    await save({ passo: "menu" });
    return [T(`Pronto, ${st.nome}! ✅ Horário confirmado: ${sv.nome} com ${st.profFinal}, ${label(st.dia)} às ${st.hora}.\nNa véspera eu te mando um lembrete.`),
      { type: "notify", text: `Novo horário: ${st.nome} (${phone}), ${sv.nome} com ${st.profFinal}, ${label(st.dia)} às ${st.hora}.` }];
  }
  if (st.passo === "conf" && id === "mudar") { await save({ passo: "menu" }); return [T("Sem problema, vamos de novo."), menu(cfg)]; }

  // lembrete: resposta aos botões do modelo de lembrete
  if (id.startsWith("r:ok:")) return [T("Obrigado! Te esperamos. 💈")];
  if (id.startsWith("r:cancel:")) {
    const ok = await store.cancel(Number(id.split(":")[2]), phone);
    return [T(ok ? "Cancelei seu horário e ele voltou para a agenda. Quer marcar outro?" : "Não achei esse horário."), menu(cfg)];
  }

  // qualquer outra coisa: mostra o menu de novo
  await save({ passo: "menu" });
  return [T("Não entendi. Toque numa das opções:"), menu(cfg)];
}

function listaDias(cfg, now) {
  return { type: "list", text: "Para qual dia?", button: "Dias",
    rows: proximosDias(cfg, now).slice(0, 10).map((d) => ({ id: "d:" + d, title: label(d) })) };
}

export async function horariosLivres(cfg, store, dia, prof, now) {
  const agora = localNow(cfg, now);
  const hoje = ymd(agora), hm = String(agora.getUTCHours()).padStart(2, "0") + ":" + String(agora.getUTCMinutes()).padStart(2, "0");
  const r = [];
  for (const h of cfg.horarios) {
    if (dia === hoje && h <= hm) continue;
    for (const p of prof ? [prof] : cfg.profissionais) {
      if (!(await store.isTaken(dia, p, h))) { r.push([h, p]); break; }
    }
  }
  return r;
}
