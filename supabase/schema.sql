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

-- 帳號制（2026-12-18）：連結＝邀請，玩家用連結註冊帳號（名稱＋密碼），存檔跟著帳號
-- max_accounts：這條連結最多能開幾個帳號，null = 不限（公開連結）
alter table public.fw_codes add column max_accounts integer default 1 check (max_accounts is null or max_accounts >= 1);
create table public.fw_accounts(
  id bigint generated always as identity primary key,
  code_id bigint not null references public.fw_codes(id) on delete cascade,
  name text not null unique check (name ~ '^[a-z0-9]{3,12}$'),
  pass_hash text not null,
  fails integer not null default 0,
  lock_until timestamptz,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);
create index fw_accounts_code_idx on public.fw_accounts(code_id);
create table public.fw_sessions(
  token_hash text primary key,
  account_id bigint not null references public.fw_accounts(id) on delete cascade,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
create index fw_sessions_acct_idx on public.fw_sessions(account_id);
create table public.fw_acct_saves(
  account_id bigint primary key references public.fw_accounts(id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table public.fw_acct_chats(
  account_id bigint not null references public.fw_accounts(id) on delete cascade,
  npc text not null,
  at bigint not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (account_id, npc, at)
);
alter table public.fw_accounts enable row level security;
alter table public.fw_sessions enable row level security;
alter table public.fw_acct_saves enable row level security;
alter table public.fw_acct_chats enable row level security;
revoke all on public.fw_accounts, public.fw_sessions, public.fw_acct_saves, public.fw_acct_chats from anon, authenticated;

-- 註冊：鎖住連結那一列，確認還開著、名額沒滿，建帳號；連結的第一個帳號接手舊的代碼存檔（fw_saves／fw_chats）
create function public.fw_register(p_code bigint, p_name text, p_hash text)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare v_active boolean; v_max integer; v_n integer; v_id bigint;
begin
  select active, max_accounts into v_active, v_max from public.fw_codes where id = p_code for update;
  if not found or not v_active then raise exception 'inactive'; end if;
  select count(*) into v_n from public.fw_accounts where code_id = p_code;
  if v_max is not null and v_n >= v_max then raise exception 'full'; end if;
  if exists (select 1 from public.fw_accounts where name = p_name) then raise exception 'taken'; end if;
  insert into public.fw_accounts(code_id, name, pass_hash) values (p_code, p_name, p_hash) returning id into v_id;
  if v_n = 0 then
    insert into public.fw_acct_saves(account_id, data, updated_at) select v_id, data, updated_at from public.fw_saves where code_id = p_code;
    insert into public.fw_acct_chats(account_id, npc, at, data, updated_at) select v_id, npc, at, data, updated_at from public.fw_chats where code_id = p_code;
    delete from public.fw_saves where code_id = p_code;
    delete from public.fw_chats where code_id = p_code;
  end if;
  return v_id;
end $$;
revoke all on function public.fw_register(bigint, text, text) from public, anon, authenticated;
grant execute on function public.fw_register(bigint, text, text) to service_role;
-- code_play = '1'：過渡期仍接受舊版「直接用代碼玩」；新版網頁上線後改成 '0'
insert into public.fw_config(key, value) values ('code_play', '1') on conflict (key) do nothing;
