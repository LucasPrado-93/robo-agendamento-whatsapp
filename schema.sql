CREATE TABLE IF NOT EXISTS agendamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL, nome TEXT NOT NULL, servico TEXT NOT NULL, prof TEXT NOT NULL,
  dia TEXT NOT NULL, hora TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ok',
  lembrete INTEGER NOT NULL DEFAULT 0, criado INTEGER NOT NULL
);
-- impede dois clientes no mesmo horário com o mesmo profissional
CREATE UNIQUE INDEX IF NOT EXISTS um_por_horario ON agendamentos(dia, prof, hora) WHERE status = 'ok';
CREATE TABLE IF NOT EXISTS estado (phone TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS vistos (id TEXT PRIMARY KEY, quando INTEGER NOT NULL);
