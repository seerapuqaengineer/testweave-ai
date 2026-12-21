-- ============================================================================
-- TestWeave AI — Phase 1 Additive Schema Migration (v2)
-- Safe to run repeatedly on an existing database; no columns are dropped.
-- ============================================================================

-- Indexable classification axes on test_cases (mirrors payload JSONB)
alter table public.test_cases
  add column if not exists test_type text not null default 'functional',
  add column if not exists technique text not null default 'positive',
  add column if not exists suite_tags text[] not null default array['regression']::text[];

create index if not exists idx_test_cases_type
  on public.test_cases(project_id, test_type);

create index if not exists idx_test_cases_tags
  on public.test_cases using gin (suite_tags);

-- Link concrete test_runs back to parent test_cycles and track real engine
alter table public.test_runs
  add column if not exists cycle_id text,
  add column if not exists execution_engine text not null default 'manual';

create index if not exists idx_test_runs_cycle
  on public.test_runs(project_id, cycle_id);
