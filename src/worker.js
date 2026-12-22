// Robô de agendamento no WhatsApp (API oficial da Meta, Cloud API) rodando num Cloudflare Worker.
// Rotas: GET/POST /webhook (Meta), GET /agenda?chave=... (agenda do dono). Cron: lembretes da véspera.
import { handle, label, localNow, ymd } from "./flow.js";
import CONFIG from "../config.json";

const GRAPH = (env) => `https://graph.facebook.com/${env.GRAPH_VERSION || "v23.0"}/${env.PHONE_NUMBER_ID}/messages`;

// ---------- banco (D1) ----------
function store(db) {
  return {
    async getState(phone) {
      const r = await db.prepare("SELECT data, updated FROM estado WHERE phone=?").bind(phone).first();
      if (!r) return null;
      if (Date.now() - r.updated > 6 * 3600e3) return null; // conversa parada há 6 h recomeça
      return JSON.parse(r.data);
    },
    setState: (phone, st) => db.prepare("INSERT INTO estado(phone,data,updated) VALUES(?,?,?) ON CONFLICT(phone) DO UPDATE SET data=excluded.data, updated=excluded.updated")
      .bind(phone, JSON.stringify(st), Date.now()).run(),
    async isTaken(dia, prof, hora) {
      if ((CONFIG.bloqueios || []).some((b) => b.dia === dia && (!b.prof || b.prof === prof) && (!b.hora || b.hora === hora))) return true;
      return !!(await db.prepare("SELECT 1 FROM agendamentos WHERE dia=? AND prof=? AND hora=? AND status='ok'").bind(dia, prof, hora).first());
    },
    // devolve false se outro cliente gravou o mesmo horário um instante antes (índice único no banco)
    book: async (b) => (await db.prepare("INSERT OR IGNORE INTO agendamentos(phone,nome,servico,prof,dia,hora,status,lembrete,criado) VALUES(?,?,?,?,?,?,'ok',0,?)")
      .bind(b.phone, b.nome, b.servico, b.prof, b.dia, b.hora, Date.now()).run()).meta.changes > 0,
    async myBookings(phone, hoje) {
      const r = await db.prepare("SELECT * FROM agendamentos WHERE phone=? AND dia>=? AND status='ok' ORDER BY dia, hora").bind(phone, hoje).all();
      return r.results;
    },
    async cancel(id, phone) {
      const r = await db.prepare("UPDATE agendamentos SET status='cancelado' WHERE id=? AND phone=? AND status='ok'").bind(id, phone).run();
      return r.meta.changes > 0;
    },
  };
}

// ---------- envio para o WhatsApp ----------
function toPayload(to, m) {
  const base = { messaging_product: "whatsapp", to };
  if (m.type === "text") return { ...base, type: "text", text: { body: m.text } };
  if (m.type === "buttons") return { ...base, type: "interactive", interactive: { type: "button", body: { text: m.text },
    action: { buttons: m.buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })) } } };
  if (m.type === "list") return { ...base, type: "interactive", interactive: { type: "list", body: { text: m.text },
    action: { button: m.button.slice(0, 20), sections: [{ title: "Opções", rows: m.rows.map((r) => ({ id: r.id, title: r.title.slice(0, 24), ...(r.description ? { description: r.description.slice(0, 72) } : {}) })) }] } } };
  throw new Error("tipo desconhecido " + m.type);
}
async function send(env, payload) {
  const r = await fetch(GRAPH(env), { method: "POST", headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  if (!r.ok) console.log("erro ao enviar", r.status, await r.text());
  return r.ok;
}

// ---------- assinatura da Meta (X-Hub-Signature-256) ----------
async function validSignature(env, body, header) {
  if (!env.APP_SECRET) return false; // sem a chave configurada, nada é aceito
  if (!header?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  const got = header.slice(7);
  if (got.length !== hex.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

// mensagem recebida -> {id, text}
function parseIncoming(m) {
  if (m.type === "text") return { text: m.text.body };
  if (m.type === "interactive") return { id: (m.interactive.button_reply || m.interactive.list_reply).id };
  if (m.type === "button") return { id: m.button.payload, text: m.button.text }; // botão de modelo (lembrete)
  return { text: "" };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function agendaPage(env) {
  const hoje = ymd(localNow(CONFIG));
  const r = await env.DB.prepare("SELECT * FROM agendamentos WHERE dia>=? AND status='ok' ORDER BY dia, hora LIMIT 300").bind(hoje).all();
  const by = {};
  for (const b of r.results) (by[b.dia] ||= []).push(b);
  const dias = Object.keys(by).map((d) => `<h2>${esc(label(d))}</h2><table>${by[d].map((b) => `<tr><td><b>${esc(b.hora)}</b></td><td>${esc(b.nome)}<br><small>${esc(b.servico)} · ${esc(b.prof)} · +${esc(b.phone)}</small></td></tr>`).join("")}</table>`).join("");
  return new Response(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Agenda ${esc(CONFIG.nomeLoja)}</title>
<style>body{font:16px system-ui,sans-serif;margin:0;padding:16px;max-width:640px;margin:auto;background:#f6f3ec;color:#1b201d}h1{font-size:26px}h2{font-size:18px;margin:22px 0 6px}table{width:100%;border-collapse:collapse;background:#fff;border-radius:10px}td{padding:10px;border-top:1px solid #eee;vertical-align:top}small{color:#667}</style></head>
<body><h1>Agenda · ${esc(CONFIG.nomeLoja)}</h1>${dias || "<p>Nenhum horário marcado.</p>"}<p><small>Atualize a página para ver novos horários.</small></p></body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === "/webhook" && req.method === "GET") {
      const ok = url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === env.VERIFY_TOKEN;
      return ok ? new Response(url.searchParams.get("hub.challenge")) : new Response("proibido", { status: 403 });
    }
    if (url.pathname === "/webhook" && req.method === "POST") {
      const body = await req.text();
      if (!(await validSignature(env, body, req.headers.get("x-hub-signature-256")))) return new Response("assinatura inválida", { status: 401 });
      ctx.waitUntil(processar(env, JSON.parse(body)));
      return new Response("ok"); // a Meta precisa de resposta rápida
    }
    if (url.pathname === "/agenda" && env.ADMIN_KEY && url.searchParams.get("chave") === env.ADMIN_KEY) return agendaPage(env);
    return new Response("Robô de agendamento no ar.", { status: 200 });
  },

  // Cron (ver wrangler.toml): manda lembrete para os horários de amanhã
  async scheduled(event, env) {
    const amanha = ymd(new Date(localNow(CONFIG).getTime() + 86400e3));
    const r = await env.DB.prepare("SELECT * FROM agendamentos WHERE dia=? AND status='ok' AND lembrete=0").bind(amanha).all();
    for (const b of r.results) {
      const ok = await send(env, { messaging_product: "whatsapp", to: b.phone, type: "template", template: {
        name: CONFIG.modeloLembrete, language: { code: "pt_BR" },
        components: [
          { type: "body", parameters: [b.nome, b.servico, b.hora, b.prof].map((t) => ({ type: "text", text: String(t) })) },
          { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: "r:ok:" + b.id }] },
          { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: "r:cancel:" + b.id }] },
        ] } });
      if (ok) await env.DB.prepare("UPDATE agendamentos SET lembrete=1 WHERE id=?").bind(b.id).run();
    }
  },
};

async function processar(env, data) {
  const st = store(env.DB);
  for (const entry of data.entry || []) for (const ch of entry.changes || []) {
    for (const m of ch.value?.messages || []) {
      // evita responder duas vezes se a Meta reenviar o mesmo evento
      const dup = await env.DB.prepare("INSERT OR IGNORE INTO vistos(id, quando) VALUES(?, ?)").bind(m.id, Date.now()).run();
      if (!dup.meta.changes) continue;
      const replies = await handle(CONFIG, st, m.from, parseIncoming(m));
      for (const r of replies) {
        if (r.type === "notify") { if (env.OWNER_PHONE) await send(env, toPayload(env.OWNER_PHONE, { type: "text", text: r.text })); continue; }
        await send(env, toPayload(m.from, r));
      }
    }
  }
}
