-- =========================================================================
-- Migration 009: Create public.user_feedback table & owner-scoped RLS
-- Safely creates public.user_feedback (which migration 006 only altered IF EXISTS)
-- and ensures non-destructive, idempotent owner-scoped SELECT/DELETE policies.
-- =========================================================================

create table if not exists public.user_feedback (
  id text primary key,
  user_id uuid references auth.users(id) on delete set null,
  rating integer not null default 5,
  category text not null default 'General Feedback',
  message text not null,
  name text,
  email text,
  page_url text,
  client_ip text,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

alter table public.user_feedback
  add column if not exists user_id uuid references auth.users(id) on delete set null;

create index if not exists idx_user_feedback_created_at on public.user_feedback(created_at desc);
create index if not exists idx_user_feedback_user_id on public.user_feedback(user_id);

alter table public.user_feedback enable row level security;

drop policy if exists "Anyone can read feedback" on public.user_feedback;
drop policy if exists "Anyone can submit feedback" on public.user_feedback;
drop policy if exists "Users can view own feedback" on public.user_feedback;
drop policy if exists "feedback_insert_public" on public.user_feedback;
drop policy if exists "feedback_select_owner" on public.user_feedback;
drop policy if exists "feedback_delete_owner" on public.user_feedback;

create policy "feedback_insert_public" on public.user_feedback
  for insert with check (message is not null and length(trim(message)) > 0);

create policy "feedback_select_owner" on public.user_feedback
  for select using (auth.uid() is not null and auth.uid() = user_id);

create policy "feedback_delete_owner" on public.user_feedback
  for delete using (auth.uid() is not null and auth.uid() = user_id);

revoke select, delete on public.user_feedback from anon;
grant insert on public.user_feedback to anon, authenticated;
grant select, delete on public.user_feedback to authenticated, service_role;

notify pgrst, 'reload schema';
