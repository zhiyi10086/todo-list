-- ============================================================
-- Todo List 初始化脚本
-- 功能：待办添加 / 勾选完成 / 编辑 / 删除
-- 安全：仅登录用户可读写自己的待办（RLS）
-- 说明：脚本为幂等设计，可重复执行
-- ============================================================

-- 1. 待办表
create table if not exists public.todos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  text text not null,
  done boolean not null default false,
  image_url text,
  due_date text,
  priority text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. 按用户查询加速索引
create index if not exists todos_user_id_idx on public.todos (user_id);

-- 3. 开启行级安全
alter table public.todos enable row level security;

-- 4. RLS 策略：每个用户只能读写自己的待办
drop policy if exists "todos_select_own" on public.todos;
create policy "todos_select_own" on public.todos
  for select using (auth.uid() = user_id);

drop policy if exists "todos_insert_own" on public.todos;
create policy "todos_insert_own" on public.todos
  for insert with check (auth.uid() = user_id);

drop policy if exists "todos_update_own" on public.todos;
create policy "todos_update_own" on public.todos
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "todos_delete_own" on public.todos;
create policy "todos_delete_own" on public.todos
  for delete using (auth.uid() = user_id);

-- 5. updated_at 自动更新触发器
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists todos_set_updated_at on public.todos;
create trigger todos_set_updated_at
  before update on public.todos
  for each row
  execute function public.handle_updated_at();
