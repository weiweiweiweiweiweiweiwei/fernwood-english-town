-- Fernwood 英語小鎮：雲端存檔
-- saves：每位玩家一份遊戲進度；chats：每一段和角色的聊天紀錄。
-- 權限規則：每個人只能看到、寫入自己的資料。

create table if not exists public.saves (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.chats (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  npc text not null,
  at bigint not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, npc, at)
);

alter table public.saves enable row level security;
alter table public.chats enable row level security;

create policy "saves: read own" on public.saves for select to authenticated using ((select auth.uid()) = user_id);
create policy "saves: insert own" on public.saves for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "saves: update own" on public.saves for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "saves: delete own" on public.saves for delete to authenticated using ((select auth.uid()) = user_id);

create policy "chats: read own" on public.chats for select to authenticated using ((select auth.uid()) = user_id);
create policy "chats: insert own" on public.chats for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "chats: update own" on public.chats for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "chats: delete own" on public.chats for delete to authenticated using ((select auth.uid()) = user_id);
