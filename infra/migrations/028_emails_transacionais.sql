BEGIN;

-- Fila própria de e-mails. Não guarda endereços nem credenciais.
CREATE TABLE IF NOT EXISTS public.email_transacional_controle (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  ativado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cursor_agendamentos_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.email_transacional_fila (
  id BIGSERIAL PRIMARY KEY,
  chave_evento TEXT NOT NULL UNIQUE,
  tipo TEXT NOT NULL CHECK (tipo IN ('pix_pendente', 'reserva_expirada', 'confirmacao', 'lembrete_1h')),
  referencia_id TEXT NOT NULL,
  cliente_uid TEXT NOT NULL,
  data_agendamento TEXT,
  horario TEXT,
  enviar_apos TIMESTAMPTZ NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendente'
    CHECK (estado IN ('pendente', 'processando', 'aceito', 'cancelado', 'revisao')),
  tentativas INTEGER NOT NULL DEFAULT 0,
  lease_token UUID,
  lease_ate TIMESTAMPTZ,
  primeira_tentativa_em TIMESTAMPTZ,
  provedor_id TEXT,
  payload_hash TEXT,
  ultimo_codigo TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  aceito_em TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_email_transacional_pendente
  ON public.email_transacional_fila (enviar_apos, id)
  WHERE estado IN ('pendente', 'processando');

-- Cada tentativa externa consome cota, inclusive em caso de resposta incerta.
CREATE TABLE IF NOT EXISTS public.email_transacional_cota (
  id BIGSERIAL PRIMARY KEY,
  fila_id BIGINT NOT NULL REFERENCES public.email_transacional_fila(id),
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_transacional_cota_data
  ON public.email_transacional_cota (criado_em);

COMMIT;
