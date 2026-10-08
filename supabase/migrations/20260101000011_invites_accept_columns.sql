alter table public.invites
  add column accepted_by uuid references auth.users (id) on delete set null,
  add column responded_at timestamptz;
