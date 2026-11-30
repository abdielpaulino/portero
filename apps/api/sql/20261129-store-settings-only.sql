-- Aplicação manual e revisada no banco em que as duas tabelas estão ausentes.
-- Confirme o projeto Supabase, a loja e o papel SQL da API antes de aplicar.
-- Este recorte substitui a parte de configurações de 20261122-operational-extension.sql.
-- Nesta base, revise os objetos restantes separadamente antes de qualquer outra migração operacional.
-- Se uma das tabelas já existir, o CREATE TABLE interrompe a transação inteira.
BEGIN;

CREATE TABLE public.configuracoes_loja (
  loja_id integer PRIMARY KEY REFERENCES public.lojas(id) ON DELETE CASCADE,
  limite_ruptura integer NOT NULL DEFAULT 0 CHECK (limite_ruptura BETWEEN 0 AND 2147483647),
  notificacoes_ativas boolean NOT NULL DEFAULT false,
  email_notificacoes text CHECK (length(email_notificacoes) BETWEEN 3 AND 254 AND email_notificacoes=lower(btrim(email_notificacoes))),
  atualizacao_automatica boolean NOT NULL DEFAULT true,
  intervalo_segundos integer NOT NULL DEFAULT 60 CHECK (intervalo_segundos BETWEEN 60 AND 3600),
  versao integer NOT NULL DEFAULT 1 CHECK (versao>0),
  atualizado_por integer NOT NULL REFERENCES public.usuarios_app(id),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  monitor_proxima_pagina integer NOT NULL DEFAULT 1 CHECK (monitor_proxima_pagina BETWEEN 1 AND 10000),
  monitor_id uuid,
  monitor_em timestamptz,
  monitor_resultado text,
  CONSTRAINT configuracoes_loja_destinatario_check CHECK (NOT notificacoes_ativas OR email_notificacoes IS NOT NULL)
);

CREATE TABLE public.alertas_estoque (
  loja_id integer NOT NULL REFERENCES public.configuracoes_loja(loja_id) ON DELETE CASCADE,
  variante_id text NOT NULL CHECK (variante_id ~ '^[1-9][0-9]{0,19}$'),
  produto_id text NOT NULL CHECK (produto_id ~ '^[1-9][0-9]{0,19}$'),
  nome_produto text NOT NULL,
  quantidade integer,
  limite integer NOT NULL CHECK (limite>=0),
  abaixo_limite boolean NOT NULL,
  evento_id uuid NOT NULL UNIQUE,
  estado text NOT NULL CHECK (estado IN ('normal','pendente','em_envio','enviado','incerto','falhou')),
  destinatario text,
  observado_em timestamptz NOT NULL DEFAULT now(),
  envio_iniciado_em timestamptz,
  enviado_em timestamptz,
  provedor_id text,
  PRIMARY KEY(loja_id,variante_id),
  CONSTRAINT alertas_estoque_saldo_check CHECK (NOT abaixo_limite OR quantidade IS NOT NULL),
  CONSTRAINT alertas_estoque_destinatario_check CHECK (estado NOT IN ('pendente','em_envio','enviado') OR destinatario IS NOT NULL)
);

ALTER TABLE public.configuracoes_loja ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alertas_estoque ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.configuracoes_loja,public.alertas_estoque FROM PUBLIC,anon,authenticated;

COMMIT;
