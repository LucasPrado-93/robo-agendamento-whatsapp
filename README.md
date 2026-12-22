# Robô de agendamento pelo WhatsApp

Robô para barbearia, salão, pet shop ou qualquer negócio com hora marcada. O cliente manda "oi", escolhe serviço, profissional, dia e horário em listas e botões, e o horário entra na agenda. Na véspera, recebe um lembrete para confirmar ou cancelar.

**[Testar a demonstração no navegador](https://lucasprado-93.github.io/robo-agendamento-whatsapp/demo/)** (conversa simulada, sem WhatsApp)

## O que ele faz

- Menu com agendar, ver preços, meus horários, endereço e falar com uma pessoa
- Mostra só os horários livres de cada profissional
- Impede dois clientes no mesmo horário, inclusive quando os dois confirmam juntos (índice único no banco)
- Fica em silêncio quando o cliente pede atendimento humano, até ele digitar "menu"
- Envia lembrete automático na véspera
- Tem uma página de agenda para o dono, protegida por chave

## Tecnologias

JavaScript · Cloudflare Workers · Cloudflare D1 (SQLite) · WhatsApp Cloud API (oficial da Meta)

## Como o código está dividido

| Arquivo | Função |
|---|---|
| `src/flow.js` | Regras da conversa. Não depende do WhatsApp nem do banco, por isso é fácil de testar |
| `src/worker.js` | Webhook com validação de assinatura, envio de mensagens, banco, lembretes e página da agenda |
| `config.json` | Dados da loja: serviços, preços, horários, profissionais e feriados |
| `schema.sql` | Tabelas do banco |
| `demo/index.html` | Demonstração que roda no navegador |

## Rodar os testes

```bash
npm test
```

Os testes simulam conversas completas: agendar, disputar o mesmo horário, cancelar e pedir atendente.

## Publicar

1. Crie um app do tipo Empresa em developers.facebook.com, adicione o WhatsApp e gere o token de um usuário do sistema.
2. Crie o modelo de mensagem `lembrete_horario` (categoria Utilidade), com quatro variáveis no corpo (nome, serviço, hora e profissional) e dois botões de resposta rápida.
3. Ajuste o `config.json`.
4. Suba no Cloudflare:

```bash
npx wrangler login
npx wrangler d1 create robo-agendamento     # copie o database_id para o wrangler.toml
npx wrangler d1 execute robo-agendamento --remote --file=schema.sql
npx wrangler secret put WHATSAPP_TOKEN
npx wrangler secret put PHONE_NUMBER_ID
npx wrangler secret put APP_SECRET
npx wrangler secret put VERIFY_TOKEN
npx wrangler secret put ADMIN_KEY
npx wrangler secret put OWNER_PHONE         # opcional: avisa o dono
npx wrangler deploy
```

5. No app da Meta, aponte o webhook para `https://SEU-WORKER.workers.dev/webhook` e assine o campo `messages`.

As chaves ficam nos segredos do Cloudflare, nunca no código.

## Limites atuais

- Cada horário da lista vale um atendimento, mesmo em serviços mais longos.
- Os testes cobrem a conversa. A ligação com a Meta ainda não foi testada com um número real.

---

Projeto de Lucas Prado, desenvolvido com apoio de IA (Claude Code). A loja e os dados são fictícios.
