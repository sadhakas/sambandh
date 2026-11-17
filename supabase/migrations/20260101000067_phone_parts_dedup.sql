-- SPEC v3 §3.1, §3.8: every country, the calling code and national number stored separately,
-- tolerant input, and a number held by at most one contact in an org.
alter table public.country_calling_codes
  add column name text not null default '',
  add column min_length integer not null default 4,
  add column max_length integer not null default 15;

-- max_length is the longest mobile number: anything longer that starts with the calling code carries it.
insert into public.country_calling_codes (iso, name, calling_code, trunk_prefix, min_length, max_length) values
  ('AC', 'Ascension Island', '247', null, 5, 5),
  ('AD', 'Andorra', '376', null, 6, 9),
  ('AE', 'United Arab Emirates', '971', '0', 5, 9),
  ('AF', 'Afghanistan', '93', '0', 9, 9),
  ('AG', 'Antigua & Barbuda', '1', '1', 10, 10),
  ('AI', 'Anguilla', '1', '1', 10, 10),
  ('AL', 'Albania', '355', '0', 6, 9),
  ('AM', 'Armenia', '374', '0', 8, 8),
  ('AO', 'Angola', '244', null, 9, 9),
  ('AR', 'Argentina', '54', '0', 10, 11),
  ('AS', 'American Samoa', '1', '1', 10, 10),
  ('AT', 'Austria', '43', '0', 4, 13),
  ('AU', 'Australia', '61', '0', 5, 9),
  ('AW', 'Aruba', '297', null, 7, 7),
  ('AX', 'Åland Islands', '358', '0', 5, 10),
  ('AZ', 'Azerbaijan', '994', '0', 9, 9),
  ('BA', 'Bosnia & Herzegovina', '387', '0', 8, 9),
  ('BB', 'Barbados', '1', '1', 10, 10),
  ('BD', 'Bangladesh', '880', '0', 6, 10),
  ('BE', 'Belgium', '32', '0', 8, 9),
  ('BF', 'Burkina Faso', '226', null, 8, 8),
  ('BG', 'Bulgaria', '359', '0', 6, 9),
  ('BH', 'Bahrain', '973', null, 8, 8),
  ('BI', 'Burundi', '257', null, 8, 8),
  ('BJ', 'Benin', '229', null, 10, 10),
  ('BL', 'St. Barthélemy', '590', '0', 9, 9),
  ('BM', 'Bermuda', '1', '1', 10, 10),
  ('BN', 'Brunei', '673', null, 7, 7),
  ('BO', 'Bolivia', '591', '0', 8, 8),
  ('BQ', 'Caribbean Netherlands', '599', null, 7, 7),
  ('BR', 'Brazil', '55', '0', 8, 11),
  ('BS', 'Bahamas', '1', '1', 10, 10),
  ('BT', 'Bhutan', '975', null, 7, 8),
  ('BW', 'Botswana', '267', null, 7, 8),
  ('BY', 'Belarus', '375', '8', 6, 9),
  ('BZ', 'Belize', '501', null, 7, 7),
  ('CA', 'Canada', '1', null, 7, 10),
  ('CC', 'Cocos (Keeling) Islands', '61', '0', 6, 9),
  ('CD', 'Congo - Kinshasa', '243', '0', 7, 9),
  ('CF', 'Central African Republic', '236', null, 8, 8),
  ('CG', 'Congo - Brazzaville', '242', null, 9, 9),
  ('CH', 'Switzerland', '41', '0', 9, 9),
  ('CI', 'Côte d’Ivoire', '225', null, 10, 10),
  ('CK', 'Cook Islands', '682', null, 5, 5),
  ('CL', 'Chile', '56', null, 9, 9),
  ('CM', 'Cameroon', '237', null, 8, 9),
  ('CN', 'China', '86', '0', 7, 11),
  ('CO', 'Colombia', '57', '0', 8, 10),
  ('CR', 'Costa Rica', '506', null, 8, 8),
  ('CU', 'Cuba', '53', '0', 6, 8),
  ('CV', 'Cape Verde', '238', null, 7, 7),
  ('CW', 'Curaçao', '599', null, 7, 8),
  ('CX', 'Christmas Island', '61', '0', 6, 9),
  ('CY', 'Cyprus', '357', null, 8, 8),
  ('CZ', 'Czechia', '420', null, 9, 9),
  ('DE', 'Germany', '49', '0', 4, 11),
  ('DJ', 'Djibouti', '253', null, 8, 8),
  ('DK', 'Denmark', '45', null, 8, 8),
  ('DM', 'Dominica', '1', '1', 10, 10),
  ('DO', 'Dominican Republic', '1', '1', 10, 10),
  ('DZ', 'Algeria', '213', '0', 8, 9),
  ('EC', 'Ecuador', '593', '0', 8, 9),
  ('EE', 'Estonia', '372', null, 7, 8),
  ('EG', 'Egypt', '20', '0', 8, 10),
  ('EH', 'Western Sahara', '212', '0', 9, 9),
  ('ER', 'Eritrea', '291', '0', 7, 7),
  ('ES', 'Spain', '34', null, 9, 9),
  ('ET', 'Ethiopia', '251', '0', 9, 9),
  ('FI', 'Finland', '358', '0', 5, 10),
  ('FJ', 'Fiji', '679', null, 7, 7),
  ('FK', 'Falkland Islands', '500', null, 5, 5),
  ('FM', 'Micronesia', '691', null, 7, 7),
  ('FO', 'Faroe Islands', '298', null, 6, 6),
  ('FR', 'France', '33', '0', 9, 9),
  ('GA', 'Gabon', '241', null, 7, 8),
  ('GB', 'United Kingdom', '44', '0', 7, 10),
  ('GD', 'Grenada', '1', '1', 10, 10),
  ('GE', 'Georgia', '995', '0', 9, 9),
  ('GF', 'French Guiana', '594', '0', 9, 9),
  ('GG', 'Guernsey', '44', '0', 7, 10),
  ('GH', 'Ghana', '233', '0', 8, 9),
  ('GI', 'Gibraltar', '350', null, 8, 8),
  ('GL', 'Greenland', '299', null, 6, 6),
  ('GM', 'Gambia', '220', null, 7, 9),
  ('GN', 'Guinea', '224', null, 8, 9),
  ('GP', 'Guadeloupe', '590', '0', 9, 9),
  ('GQ', 'Equatorial Guinea', '240', null, 9, 9),
  ('GR', 'Greece', '30', null, 10, 10),
  ('GT', 'Guatemala', '502', null, 8, 8),
  ('GU', 'Guam', '1', '1', 10, 10),
  ('GW', 'Guinea-Bissau', '245', null, 7, 9),
  ('GY', 'Guyana', '592', null, 7, 7),
  ('HK', 'Hong Kong SAR China', '852', null, 5, 8),
  ('HN', 'Honduras', '504', null, 8, 8),
  ('HR', 'Croatia', '385', '0', 7, 9),
  ('HT', 'Haiti', '509', null, 8, 8),
  ('HU', 'Hungary', '36', '06', 8, 9),
  ('ID', 'Indonesia', '62', '0', 7, 12),
  ('IE', 'Ireland', '353', '0', 7, 9),
  ('IL', 'Israel', '972', '0', 7, 9),
  ('IM', 'Isle of Man', '44', '0', 10, 10),
  ('IN', 'India', '91', '0', 8, 10),
  ('IO', 'British Indian Ocean Territory', '246', null, 7, 7),
  ('IQ', 'Iraq', '964', '0', 8, 10),
  ('IR', 'Iran', '98', '0', 4, 10),
  ('IS', 'Iceland', '354', null, 7, 9),
  ('IT', 'Italy', '39', null, 6, 10),
  ('JE', 'Jersey', '44', '0', 10, 10),
  ('JM', 'Jamaica', '1', '1', 10, 10),
  ('JO', 'Jordan', '962', '0', 8, 9),
  ('JP', 'Japan', '81', '0', 8, 10),
  ('KE', 'Kenya', '254', '0', 7, 9),
  ('KG', 'Kyrgyzstan', '996', '0', 9, 9),
  ('KH', 'Cambodia', '855', '0', 8, 9),
  ('KI', 'Kiribati', '686', '0', 5, 8),
  ('KM', 'Comoros', '269', null, 7, 7),
  ('KN', 'St. Kitts & Nevis', '1', '1', 10, 10),
  ('KP', 'North Korea', '850', '0', 8, 10),
  ('KR', 'South Korea', '82', '0', 5, 10),
  ('KW', 'Kuwait', '965', null, 7, 8),
  ('KY', 'Cayman Islands', '1', '1', 10, 10),
  ('KZ', 'Kazakhstan', '7', '8', 10, 10),
  ('LA', 'Laos', '856', '0', 8, 10),
  ('LB', 'Lebanon', '961', '0', 7, 8),
  ('LC', 'St. Lucia', '1', '1', 10, 10),
  ('LI', 'Liechtenstein', '423', '0', 7, 9),
  ('LK', 'Sri Lanka', '94', '0', 9, 9),
  ('LR', 'Liberia', '231', '0', 7, 9),
  ('LS', 'Lesotho', '266', null, 8, 8),
  ('LT', 'Lithuania', '370', '0', 8, 8),
  ('LU', 'Luxembourg', '352', null, 4, 9),
  ('LV', 'Latvia', '371', null, 8, 8),
  ('LY', 'Libya', '218', '0', 9, 9),
  ('MA', 'Morocco', '212', '0', 9, 9),
  ('MC', 'Monaco', '377', '0', 8, 9),
  ('MD', 'Moldova', '373', '0', 8, 8),
  ('ME', 'Montenegro', '382', '0', 8, 8),
  ('MF', 'St. Martin', '590', '0', 9, 9),
  ('MG', 'Madagascar', '261', '0', 9, 9),
  ('MH', 'Marshall Islands', '692', '1', 7, 7),
  ('MK', 'North Macedonia', '389', '0', 8, 8),
  ('ML', 'Mali', '223', null, 8, 8),
  ('MM', 'Myanmar (Burma)', '95', '0', 6, 10),
  ('MN', 'Mongolia', '976', '0', 8, 8),
  ('MO', 'Macao SAR China', '853', null, 7, 8),
  ('MP', 'Northern Mariana Islands', '1', '1', 10, 10),
  ('MQ', 'Martinique', '596', '0', 9, 9),
  ('MR', 'Mauritania', '222', null, 8, 8),
  ('MS', 'Montserrat', '1', '1', 10, 10),
  ('MT', 'Malta', '356', null, 8, 8),
  ('MU', 'Mauritius', '230', null, 7, 8),
  ('MV', 'Maldives', '960', null, 7, 7),
  ('MW', 'Malawi', '265', '0', 7, 9),
  ('MX', 'Mexico', '52', null, 10, 10),
  ('MY', 'Malaysia', '60', '0', 8, 10),
  ('MZ', 'Mozambique', '258', null, 8, 9),
  ('NA', 'Namibia', '264', '0', 8, 9),
  ('NC', 'New Caledonia', '687', null, 6, 6),
  ('NE', 'Niger', '227', null, 8, 8),
  ('NF', 'Norfolk Island', '672', null, 6, 6),
  ('NG', 'Nigeria', '234', '0', 10, 10),
  ('NI', 'Nicaragua', '505', null, 8, 8),
  ('NL', 'Netherlands', '31', '0', 5, 11),
  ('NO', 'Norway', '47', null, 5, 8),
  ('NP', 'Nepal', '977', '0', 8, 10),
  ('NR', 'Nauru', '674', null, 7, 7),
  ('NU', 'Niue', '683', null, 4, 7),
  ('NZ', 'New Zealand', '64', '0', 5, 10),
  ('OM', 'Oman', '968', null, 7, 8),
  ('PA', 'Panama', '507', null, 7, 8),
  ('PE', 'Peru', '51', '0', 8, 9),
  ('PF', 'French Polynesia', '689', null, 6, 8),
  ('PG', 'Papua New Guinea', '675', null, 7, 8),
  ('PH', 'Philippines', '63', '0', 6, 10),
  ('PK', 'Pakistan', '92', '0', 8, 10),
  ('PL', 'Poland', '48', null, 6, 9),
  ('PM', 'St. Pierre & Miquelon', '508', '0', 6, 9),
  ('PR', 'Puerto Rico', '1', '1', 10, 10),
  ('PS', 'Palestinian Territories', '970', '0', 8, 9),
  ('PT', 'Portugal', '351', null, 9, 9),
  ('PW', 'Palau', '680', null, 7, 7),
  ('PY', 'Paraguay', '595', '0', 6, 9),
  ('QA', 'Qatar', '974', null, 7, 8),
  ('RE', 'Réunion', '262', '0', 9, 9),
  ('RO', 'Romania', '40', '0', 6, 9),
  ('RS', 'Serbia', '381', '0', 6, 10),
  ('RU', 'Russia', '7', '8', 10, 10),
  ('RW', 'Rwanda', '250', '0', 8, 9),
  ('SA', 'Saudi Arabia', '966', '0', 9, 9),
  ('SB', 'Solomon Islands', '677', null, 5, 7),
  ('SC', 'Seychelles', '248', null, 7, 7),
  ('SD', 'Sudan', '249', '0', 9, 9),
  ('SE', 'Sweden', '46', '0', 6, 9),
  ('SG', 'Singapore', '65', null, 8, 8),
  ('SH', 'St. Helena', '290', null, 4, 5),
  ('SI', 'Slovenia', '386', '0', 5, 8),
  ('SJ', 'Svalbard & Jan Mayen', '47', null, 5, 8),
  ('SK', 'Slovakia', '421', '0', 6, 9),
  ('SL', 'Sierra Leone', '232', '0', 8, 8),
  ('SM', 'San Marino', '378', null, 8, 8),
  ('SN', 'Senegal', '221', null, 9, 9),
  ('SO', 'Somalia', '252', '0', 6, 9),
  ('SR', 'Suriname', '597', null, 6, 7),
  ('SS', 'South Sudan', '211', '0', 9, 9),
  ('ST', 'São Tomé & Príncipe', '239', null, 7, 7),
  ('SV', 'El Salvador', '503', null, 7, 8),
  ('SX', 'Sint Maarten', '1', '1', 10, 10),
  ('SY', 'Syria', '963', '0', 8, 9),
  ('SZ', 'Eswatini', '268', null, 8, 8),
  ('TA', 'Tristan da Cunha', '290', null, 4, 4),
  ('TC', 'Turks & Caicos Islands', '1', '1', 10, 10),
  ('TD', 'Chad', '235', null, 8, 8),
  ('TG', 'Togo', '228', null, 8, 8),
  ('TH', 'Thailand', '66', '0', 8, 9),
  ('TJ', 'Tajikistan', '992', null, 9, 9),
  ('TK', 'Tokelau', '690', null, 4, 7),
  ('TL', 'Timor-Leste', '670', null, 7, 8),
  ('TM', 'Turkmenistan', '993', '8', 8, 8),
  ('TN', 'Tunisia', '216', null, 8, 8),
  ('TO', 'Tonga', '676', null, 5, 7),
  ('TR', 'Türkiye', '90', '0', 7, 10),
  ('TT', 'Trinidad & Tobago', '1', '1', 10, 10),
  ('TV', 'Tuvalu', '688', null, 5, 7),
  ('TW', 'Taiwan', '886', '0', 7, 9),
  ('TZ', 'Tanzania', '255', '0', 9, 9),
  ('UA', 'Ukraine', '380', '0', 9, 9),
  ('UG', 'Uganda', '256', '0', 9, 9),
  ('US', 'United States', '1', null, 10, 10),
  ('UY', 'Uruguay', '598', '0', 4, 8),
  ('UZ', 'Uzbekistan', '998', null, 9, 9),
  ('VA', 'Vatican City', '39', null, 6, 10),
  ('VC', 'St. Vincent & Grenadines', '1', '1', 10, 10),
  ('VE', 'Venezuela', '58', '0', 10, 10),
  ('VG', 'British Virgin Islands', '1', '1', 10, 10),
  ('VI', 'U.S. Virgin Islands', '1', '1', 10, 10),
  ('VN', 'Vietnam', '84', '0', 7, 9),
  ('VU', 'Vanuatu', '678', null, 5, 7),
  ('WF', 'Wallis & Futuna', '681', null, 6, 6),
  ('WS', 'Samoa', '685', null, 5, 10),
  ('XK', 'Kosovo', '383', '0', 8, 8),
  ('YE', 'Yemen', '967', '0', 7, 9),
  ('YT', 'Mayotte', '262', '0', 9, 9),
  ('ZA', 'South Africa', '27', '0', 5, 9),
  ('ZM', 'Zambia', '260', '0', 9, 9),
  ('ZW', 'Zimbabwe', '263', '0', 7, 9)
on conflict (iso) do update
  set name = excluded.name, min_length = excluded.min_length, max_length = excluded.max_length;

alter table public.contact_phones add column country_code text;
alter table public.contact_phones add column national_number text;

create function public.phone_parts(p_value text, p_country text, out country_code text, out national_number text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_trim text := btrim(coalesce(p_value, ''));
  v_digits text := regexp_replace(v_trim, '[^0-9]', '', 'g');
  v_intl text;
  v_cc public.country_calling_codes;
  v_trunk text;
begin
  if v_digits = '' then
    return;
  end if;
  if left(v_trim, 1) = '+' then
    v_intl := v_digits;
  elsif left(v_digits, 2) = '00' then
    v_intl := substr(v_digits, 3);
  end if;
  if v_intl is not null then
    select c.calling_code into country_code from public.country_calling_codes c
    where left(v_intl, length(c.calling_code)) = c.calling_code
    order by length(c.calling_code) desc limit 1;
    if country_code is null then
      return;
    end if;
    national_number := substr(v_intl, length(country_code) + 1);
    -- "+44 (0)20 …": a trunk prefix written after the calling code
    select c.trunk_prefix into v_trunk from public.country_calling_codes c
    where c.calling_code = country_code and c.trunk_prefix is not null
      and left(national_number, length(c.trunk_prefix)) = c.trunk_prefix
      and length(national_number) - length(c.trunk_prefix) >= c.min_length
    order by c.iso limit 1;
    if v_trunk is not null then
      national_number := substr(national_number, length(v_trunk) + 1);
    end if;
  else
    select * into v_cc from public.country_calling_codes c where c.iso = upper(p_country);
    if not found then
      return;
    end if;
    if v_cc.trunk_prefix is not null and left(v_digits, length(v_cc.trunk_prefix)) = v_cc.trunk_prefix then
      v_digits := substr(v_digits, length(v_cc.trunk_prefix) + 1);
    elsif length(v_digits) > v_cc.max_length
      and left(v_digits, length(v_cc.calling_code)) = v_cc.calling_code
      and length(v_digits) - length(v_cc.calling_code) >= v_cc.min_length then
      v_digits := substr(v_digits, length(v_cc.calling_code) + 1);
    end if;
    country_code := v_cc.calling_code;
    national_number := v_digits;
  end if;
  if length(country_code || national_number) < 8 or length(country_code || national_number) > 15
     or national_number = '' then
    country_code := null;
    national_number := null;
  end if;
end;
$$;

create or replace function public.normalise_phone(p_value text, p_country text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select '+' || p.country_code || p.national_number from public.phone_parts(p_value, p_country) p;
$$;

create or replace function public.contact_phones_normalise()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p record;
begin
  select * into v_p from public.phone_parts(
    new.value, (select o.default_country from public.orgs o where o.id = new.org_id)
  );
  new.country_code := v_p.country_code;
  new.national_number := v_p.national_number;
  new.normalised := '+' || v_p.country_code || v_p.national_number;
  return new;
end;
$$;

update public.contact_phones set value = value;

-- The same number twice on one contact: keep the first.
delete from public.contact_phones p
using public.contact_phones k
where k.contact_id = p.contact_id and k.normalised = p.normalised and k.id <> p.id
  and (k.position, k.id) < (p.position, p.id);

-- Raises duplicate_phone when another contact of the org already holds one of the numbers.
create function public.contact_assert_phones_free(p_org_id uuid, p_contact_id uuid, p_values text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_country text := (select o.default_country from public.orgs o where o.id = p_org_id);
begin
  if exists (
    select 1
    from unnest(coalesce(p_values, '{}')) v
    join public.contact_phones p
      on p.org_id = p_org_id and p.normalised = public.normalise_phone(v, v_country)
    where p.contact_id <> p_contact_id
  ) then
    raise exception 'duplicate_phone' using errcode = '23505';
  end if;
end;
$$;

create or replace function public.contact_apply_phones(p_contact_id uuid, p_org_id uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_country text := (select o.default_country from public.orgs o where o.id = p_org_id);
  v_item jsonb;
  v_pos integer := 0;
  v_ids uuid[] := '{}';
  v_seen text[] := '{}';
  v_norm text;
  v_id uuid;
begin
  p_items := coalesce(p_items, '[]'::jsonb);
  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid_phones' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_id := (v_item ->> 'id')::uuid;
    if exists (select 1 from public.contact_phones where id = v_id and contact_id <> p_contact_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    v_norm := public.normalise_phone(v_item ->> 'value', v_country);
    if v_norm = any (v_seen) then
      continue;
    end if;
    v_seen := v_seen || v_norm;
    insert into public.contact_phones (id, contact_id, org_id, value, label, position)
    values (v_id, p_contact_id, p_org_id, v_item ->> 'value', coalesce(v_item ->> 'label', ''), v_pos)
    on conflict (id) do update set value = excluded.value, label = excluded.label, position = excluded.position;
    v_ids := v_ids || v_id;
    v_pos := v_pos + 1;
  end loop;
  delete from public.contact_phones where contact_id = p_contact_id and id <> all (v_ids);
end;
$$;

create or replace function public.set_contact_phones(p_contact_id uuid, p_phones jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  v_org := public.assert_contact_editable(p_contact_id);
  if jsonb_typeof(coalesce(p_phones, '[]'::jsonb)) = 'array' then
    perform public.contact_assert_phones_free(v_org, p_contact_id, array(
      select x ->> 'value' from jsonb_array_elements(coalesce(p_phones, '[]'::jsonb)) x
    ));
  end if;
  perform public.contact_apply_phones(p_contact_id, v_org, p_phones);
  update public.contacts set updated_at = now() where id = p_contact_id;
end;
$$;

create or replace function public.add_contact_phone(p_id uuid, p_contact_id uuid, p_value text, p_label text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_norm text;
begin
  v_org := public.assert_contact_editable(p_contact_id);
  if p_value is null or length(btrim(p_value)) = 0 then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  if exists (select 1 from public.contact_phones where id = p_id and contact_id <> p_contact_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if exists (select 1 from public.contact_phones where id = p_id) then
    return;
  end if;
  v_norm := public.normalise_phone(p_value, (select o.default_country from public.orgs o where o.id = v_org));
  if exists (select 1 from public.contact_phones where contact_id = p_contact_id and normalised = v_norm) then
    return;
  end if;
  perform public.contact_assert_phones_free(v_org, p_contact_id, array[p_value]);
  insert into public.contact_phones (id, contact_id, org_id, value, label, position)
  select p_id, p_contact_id, v_org, p_value, coalesce(p_label, ''), coalesce(max(position) + 1, 0)
  from public.contact_phones where contact_id = p_contact_id
  on conflict (id) do nothing;
end;
$$;

drop function public.create_contact(uuid, uuid, text, text, public.contact_source, text, uuid, jsonb, jsonb, text[], jsonb);

create function public.create_contact(
  p_id uuid,
  p_pool_id uuid,
  p_full_name text,
  p_address text default '',
  p_source public.contact_source default 'manual',
  p_source_ref text default null,
  p_level_id uuid default null,
  p_phones jsonb default '[]',
  p_emails jsonb default '[]',
  p_tags text[] default '{}',
  p_fields jsonb default '[]',
  p_about text default '',
  p_assignee_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pool public.pools;
  v_existing public.contacts;
  v_item jsonb;
  v_assignee uuid := coalesce(p_assignee_id, auth.uid());
begin
  select * into v_pool from public.pools where id = p_pool_id;
  if not found or coalesce(public.pool_role(p_pool_id) in ('editor', 'admin'), false) is not true then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_existing from public.contacts where id = p_id;
  if found then
    if v_existing.org_id <> v_pool.org_id or not public.can_edit_contact(p_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return p_id;
  end if;
  if v_pool.archived then
    raise exception 'pool_archived' using errcode = '22023';
  end if;
  if p_level_id is not null and not exists (
    select 1 from public.levels l where l.id = p_level_id and l.org_id = v_pool.org_id
  ) then
    raise exception 'invalid_level' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_fields, '[]'::jsonb)) <> 'array' then
    raise exception 'invalid_fields' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_phones, '[]'::jsonb)) = 'array' then
    perform public.contact_assert_phones_free(v_pool.org_id, p_id, array(
      select x ->> 'value' from jsonb_array_elements(coalesce(p_phones, '[]'::jsonb)) x
    ));
  end if;
  insert into public.contacts (id, org_id, full_name, about, address, level_id, source, source_ref, created_by, assignee_id)
  values (
    p_id, v_pool.org_id, p_full_name, coalesce(btrim(p_about), ''), coalesce(p_address, ''), p_level_id,
    coalesce(p_source, 'manual'), p_source_ref, auth.uid(), v_assignee
  );
  insert into public.contact_pools (contact_id, pool_id, org_id, added_by)
  values (p_id, p_pool_id, v_pool.org_id, auth.uid());
  if not public.user_can_read_contact(v_assignee, p_id) then
    raise exception 'invalid_assignee' using errcode = '22023';
  end if;
  perform public.contact_apply_phones(p_id, v_pool.org_id, p_phones);
  perform public.contact_apply_emails(p_id, v_pool.org_id, p_emails);
  perform public.contact_apply_tags(p_id, v_pool.org_id, p_tags);
  for v_item in select * from jsonb_array_elements(coalesce(p_fields, '[]'::jsonb)) loop
    perform public.contact_apply_field(p_id, v_pool.org_id, (v_item ->> 'field_id')::uuid, v_item -> 'value');
  end loop;
  return p_id;
end;
$$;

revoke execute on function
  public.phone_parts(text, text), public.contact_assert_phones_free(uuid, uuid, text[])
  from public, anon, authenticated;
revoke execute on function
  public.create_contact(uuid, uuid, text, text, public.contact_source, text, uuid, jsonb, jsonb, text[], jsonb, text, uuid)
  from public, anon;
grant execute on function
  public.create_contact(uuid, uuid, text, text, public.contact_source, text, uuid, jsonb, jsonb, text[], jsonb, text, uuid)
  to authenticated;
