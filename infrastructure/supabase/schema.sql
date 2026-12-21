-- AgentDesk Supabase Schema
-- Backend-only access via service_role / sb_secret_ key (RLS enabled, default-deny for anon/authenticated).

create table if not exists public.orders (
  order_id text primary key check (order_id = upper(order_id) and length(trim(order_id)) > 0),
  customer_name text not null,
  status text not null check (status in ('Processing', 'Shipped', 'Delivered', 'Delayed', 'Cancelled', 'Returned')),
  eta text not null,
  item text not null,
  carrier text not null,
  tracking_number text not null,
  total_cents integer not null check (total_cents >= 0),
  ordered_at date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_orders_status_ordered_at on public.orders (status, ordered_at desc);

create table if not exists public.kb_articles (
  id text primary key check (length(trim(id)) > 0),
  title text not null,
  keywords text[] not null default '{}',
  content text not null,
  source_url text not null,
  search_vector tsvector,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_kb_articles_search_vector on public.kb_articles using gin (search_vector);

create table if not exists public.tickets (
  ticket_id text primary key check (length(trim(ticket_id)) > 0),
  customer_name text not null,
  reason text not null,
  priority text not null check (priority in ('low', 'normal', 'high')),
  sla_response_window text not null,
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'closed')),
  order_id text references public.orders(order_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tickets_order_id on public.tickets (order_id);
create index if not exists idx_tickets_status_created_at on public.tickets (status, created_at desc);

create or replace function public.update_kb_article_search_vector()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.search_vector :=
    pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english', coalesce(new.title, '')), 'A') ||
    pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english', coalesce(pg_catalog.array_to_string(new.keywords, ' '), '')), 'B') ||
    pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english', coalesce(new.content, '')), 'C');
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

drop trigger if exists trg_kb_articles_search_vector on public.kb_articles;
create trigger trg_kb_articles_search_vector
  before insert or update of title, keywords, content
  on public.kb_articles
  for each row
  execute function public.update_kb_article_search_vector();

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at
  before update on public.orders
  for each row
  execute function public.set_updated_at();

drop trigger if exists trg_tickets_updated_at on public.tickets;
create trigger trg_tickets_updated_at
  before update on public.tickets
  for each row
  execute function public.set_updated_at();

-- Ranked full-text search RPC (AND match first, OR-token fallback for conversational queries)
create or replace function public.search_kb_articles(
  query_text text,
  max_results integer default 3
)
returns table (
  id text,
  title text,
  content text,
  source_url text,
  relevance_score real
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  and_query tsquery;
  or_query tsquery;
  limit_n integer := greatest(1, least(coalesce(max_results, 3), 10));
begin
  and_query := pg_catalog.websearch_to_tsquery('pg_catalog.english', coalesce(query_text, ''));

  return query
    select
      k.id,
      k.title,
      k.content,
      k.source_url,
      pg_catalog.ts_rank(k.search_vector, and_query) as relevance_score
    from public.kb_articles k
    where and_query is not null
      and and_query <> ''::tsquery
      and k.search_vector @@ and_query
    order by relevance_score desc
    limit limit_n;

  if found then
    return;
  end if;

  select pg_catalog.to_tsquery(
    'pg_catalog.english',
    pg_catalog.string_agg(lexeme, ' | ')
  )
  into or_query
  from (
    select distinct lexeme
    from pg_catalog.unnest(pg_catalog.to_tsvector('pg_catalog.english', coalesce(query_text, ''))) as t(lexeme, positions, weights)
    limit 12
  ) tokens;

  if or_query is null or or_query = ''::tsquery then
    return;
  end if;

  return query
    select
      k.id,
      k.title,
      k.content,
      k.source_url,
      pg_catalog.ts_rank(k.search_vector, or_query) as relevance_score
    from public.kb_articles k
    where k.search_vector @@ or_query
    order by relevance_score desc
    limit limit_n;
end;
$$;

-- Structured audit trail for every tool call executed by the agent (PII-redacted before insert)
create table if not exists public.tool_audit_logs (
  id bigint generated always as identity primary key,
  tool_name text not null,
  status text not null check (status in ('done', 'error')),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  input jsonb not null default '{}'::jsonb,
  output_summary text,
  created_at timestamptz not null default now()
);

create index if not exists idx_tool_audit_logs_created_at on public.tool_audit_logs (created_at desc);
create index if not exists idx_tool_audit_logs_tool_status on public.tool_audit_logs (tool_name, status);

-- Lock down all tables and functions to backend service_role only
alter table public.orders enable row level security;
alter table public.kb_articles enable row level security;
alter table public.tickets enable row level security;
alter table public.tool_audit_logs enable row level security;

revoke all on table public.orders from anon, authenticated;
revoke all on table public.kb_articles from anon, authenticated;
revoke all on table public.tickets from anon, authenticated;
revoke all on table public.tool_audit_logs from anon, authenticated;
revoke all on function public.update_kb_article_search_vector() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.search_kb_articles(text, integer) from public, anon, authenticated;
grant execute on function public.search_kb_articles(text, integer) to service_role;
