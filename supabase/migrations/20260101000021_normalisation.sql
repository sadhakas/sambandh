alter table public.orgs add column default_country text;

create table public.country_calling_codes (
  iso text primary key check (iso ~ '^[A-Z]{2}$'),
  calling_code text not null check (calling_code ~ '^[0-9]{1,3}$'),
  trunk_prefix text
);

insert into public.country_calling_codes (iso, calling_code, trunk_prefix) values
  ('US', '1', null), ('CA', '1', null), ('GB', '44', '0'), ('IE', '353', '0'), ('IN', '91', '0'),
  ('AU', '61', '0'), ('NZ', '64', '0'), ('SG', '65', null), ('MY', '60', '0'), ('LK', '94', '0'),
  ('NP', '977', '0'), ('BD', '880', '0'), ('PK', '92', '0'), ('AE', '971', '0'), ('SA', '966', '0'),
  ('ZA', '27', '0'), ('NG', '234', '0'), ('KE', '254', '0'), ('DE', '49', '0'), ('FR', '33', '0'),
  ('ES', '34', null), ('IT', '39', null), ('NL', '31', '0'), ('BE', '32', '0'), ('CH', '41', '0'),
  ('AT', '43', '0'), ('SE', '46', '0'), ('NO', '47', null), ('DK', '45', null), ('FI', '358', '0'),
  ('PT', '351', null), ('PL', '48', null), ('BR', '55', '0'), ('MX', '52', null), ('AR', '54', '0'),
  ('JP', '81', '0'), ('KR', '82', '0'), ('CN', '86', '0'), ('HK', '852', null), ('PH', '63', '0'),
  ('ID', '62', '0'), ('TH', '66', '0'), ('VN', '84', '0'), ('IL', '972', '0'), ('TR', '90', '0');

alter table public.country_calling_codes enable row level security;
revoke all on public.country_calling_codes from anon;
revoke insert, update, delete, truncate on public.country_calling_codes from authenticated;
create policy country_calling_codes_select on public.country_calling_codes
  for select to authenticated using (true);

create function public.normalise_phone(p_value text, p_country text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_trim text := btrim(coalesce(p_value, ''));
  v_digits text := regexp_replace(v_trim, '[^0-9]', '', 'g');
  v_cc public.country_calling_codes;
  v_result text;
begin
  if v_digits = '' then
    return null;
  end if;
  if left(v_trim, 1) = '+' then
    v_result := v_digits;
  elsif left(v_digits, 2) = '00' then
    v_result := substr(v_digits, 3);
  else
    select * into v_cc from public.country_calling_codes where iso = upper(p_country);
    if not found then
      return null;
    end if;
    if v_cc.trunk_prefix is not null and left(v_digits, length(v_cc.trunk_prefix)) = v_cc.trunk_prefix then
      v_digits := substr(v_digits, length(v_cc.trunk_prefix) + 1);
    end if;
    v_result := v_cc.calling_code || v_digits;
  end if;
  if length(v_result) < 8 or length(v_result) > 15 or left(v_result, 1) = '0' then
    return null;
  end if;
  return '+' || v_result;
end;
$$;

create function public.normalise_email(p_value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(lower(btrim(coalesce(p_value, ''))), '');
$$;

alter table public.contact_phones add column normalised text;
alter table public.contact_emails add column normalised text;

create function public.contact_phones_normalise()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.normalised := public.normalise_phone(
    new.value, (select o.default_country from public.orgs o where o.id = new.org_id)
  );
  return new;
end;
$$;

create function public.contact_emails_normalise()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.normalised := public.normalise_email(new.value);
  return new;
end;
$$;

create trigger contact_phones_normalise before insert or update on public.contact_phones
  for each row execute function public.contact_phones_normalise();
create trigger contact_emails_normalise before insert or update on public.contact_emails
  for each row execute function public.contact_emails_normalise();

create function public.orgs_renormalise_phones()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.contact_phones set value = value where org_id = new.id;
  return null;
end;
$$;

create trigger orgs_renormalise_phones after update of default_country on public.orgs
  for each row when (old.default_country is distinct from new.default_country)
  execute function public.orgs_renormalise_phones();

create index contact_phones_org_normalised_idx on public.contact_phones (org_id, normalised);
create index contact_emails_org_normalised_idx on public.contact_emails (org_id, normalised);

revoke execute on function
  public.normalise_phone(text, text), public.normalise_email(text),
  public.contact_phones_normalise(), public.contact_emails_normalise(), public.orgs_renormalise_phones()
  from public, anon, authenticated;
