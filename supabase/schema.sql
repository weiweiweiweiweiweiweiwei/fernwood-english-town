-- Fernwood 英語小鎮：試玩代碼、用量、雲端存檔。所有讀寫都經由 Edge Function（service_role），瀏覽器不能直接碰這些表。
create table public.fw_codes(
  id bigint generated always as identity primary key,
  code_hash text not null unique,
  tail text not null,
  label text not null default '',
  daily_calls integer not null default 300 check (daily_calls >= 0),
  daily_chars integer not null default 20000 check (daily_chars >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create table public.fw_usage(
  code_id bigint not null references public.fw_codes(id) on delete cascade,
  day date not null,
  calls integer not null default 0,
  chars integer not null default 0,
  in_tokens bigint not null default 0,
  out_tokens bigint not null default 0,
  primary key (code_id, day)
);
create index fw_usage_day_idx on public.fw_usage(day);
create table public.fw_saves(
  code_id bigint primary key references public.fw_codes(id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table public.fw_chats(
  code_id bigint not null references public.fw_codes(id) on delete cascade,
  npc text not null,
  at bigint not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (code_id, npc, at)
);
create table public.fw_admins(
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table public.fw_config(
  key text primary key,
  value text not null
);
alter table public.fw_codes enable row level security;
alter table public.fw_usage enable row level security;
alter table public.fw_saves enable row level security;
alter table public.fw_chats enable row level security;
alter table public.fw_admins enable row level security;
alter table public.fw_config enable row level security;
revoke all on public.fw_codes, public.fw_usage, public.fw_saves, public.fw_chats, public.fw_admins, public.fw_config from anon, authenticated;

-- pepper 是隨機產生的，讓代碼雜湊值無法事先算好比對
insert into public.fw_config(key, value) values
  ('gem_model', ''),
  ('el_model', 'eleven_flash_v2_5'),
  ('price_in', '0.30'),
  ('price_out', '2.50'),
  ('pepper', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''));

create function public.fw_bump(p_code bigint, p_calls integer, p_chars integer, p_in bigint, p_out bigint)
returns void language sql security invoker set search_path = '' as $$
  insert into public.fw_usage(code_id, day, calls, chars, in_tokens, out_tokens)
  values (p_code, (now() at time zone 'Asia/Taipei')::date, p_calls, p_chars, p_in, p_out)
  on conflict (code_id, day) do update set
    calls = public.fw_usage.calls + excluded.calls,
    chars = public.fw_usage.chars + excluded.chars,
    in_tokens = public.fw_usage.in_tokens + excluded.in_tokens,
    out_tokens = public.fw_usage.out_tokens + excluded.out_tokens;
  update public.fw_codes set last_used_at = now() where id = p_code;
$$;

create function public.fw_set_secret(p_name text, p_value text)
returns void language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if p_name not in ('fw_gemini_key', 'fw_eleven_key') then raise exception 'bad secret name'; end if;
  select id into v from vault.secrets where name = p_name;
  if v is null then perform vault.create_secret(p_value, p_name);
  else perform vault.update_secret(v, p_value); end if;
end $$;

create function public.fw_get_secret(p_name text)
returns text language sql security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets
  where name = p_name and p_name in ('fw_gemini_key', 'fw_eleven_key') limit 1;
$$;

revoke all on function public.fw_bump(bigint, integer, integer, bigint, bigint) from public, anon, authenticated;
revoke all on function public.fw_set_secret(text, text) from public, anon, authenticated;
revoke all on function public.fw_get_secret(text) from public, anon, authenticated;
grant execute on function public.fw_bump(bigint, integer, integer, bigint, bigint) to service_role;
grant execute on function public.fw_set_secret(text, text) to service_role;
grant execute on function public.fw_get_secret(text) to service_role;
