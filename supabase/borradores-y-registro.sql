-- =====================================================================
-- Tareas FV — Borradores automáticos, registro de movimientos y ajustes
-- Correr UNA vez en Supabase → SQL Editor, después de esquema.sql,
-- novedades.sql y personal.sql. Se puede volver a correr sin problema.
-- =====================================================================

-- ---------- Borradores: lo que cada persona dejó sin terminar ----------
-- Pueden tener DATOS PERSONALES (los de la ficha o el cálculo a medio hacer),
-- por eso cada uno ve solo los suyos: ni dirección ni soporte ven los ajenos.
create table if not exists public.borradores (
  usuario_id     uuid not null default auth.uid() references public.perfiles(id) on delete cascade,
  clave          text not null check (char_length(clave) between 1 and 120),   -- "tarea:nueva", "agente:editar:1234"…
  datos          jsonb not null default '{}' check (char_length(datos::text) <= 200000),
  actualizado_en timestamptz not null default now(),
  primary key (usuario_id, clave)
);

create or replace function public.sellar_borrador()
returns trigger language plpgsql set search_path = public as $$
begin
  new.actualizado_en := now();
  return new;
end $$;
drop trigger if exists borradores_sellar on public.borradores;
create trigger borradores_sellar before insert or update on public.borradores
  for each row execute function public.sellar_borrador();

alter table public.borradores enable row level security;
drop policy if exists bo_propios on public.borradores;
create policy bo_propios on public.borradores for all to authenticated
  using (usuario_id = auth.uid() and public.mi_rol() is not null)
  with check (usuario_id = auth.uid() and public.mi_rol() is not null);
grant select, insert, update, delete on public.borradores to authenticated;
revoke all on public.borradores from anon;

-- ---------- Ajustes de la oficina (antes quedaban en cada computadora) ----------
create table if not exists public.ajustes (
  clave           text primary key check (clave in ('mail_legislacion', 'ultimo_respaldo')),
  valor           text not null default '' check (char_length(valor) <= 200),
  actualizado_en  timestamptz not null default now(),
  actualizado_por uuid references public.perfiles(id) on delete set null default auth.uid()
);
create or replace function public.sellar_ajuste()
returns trigger language plpgsql set search_path = public as $$
begin
  new.actualizado_en := now(); new.actualizado_por := auth.uid();
  return new;
end $$;
drop trigger if exists ajustes_sellar on public.ajustes;
create trigger ajustes_sellar before insert or update on public.ajustes
  for each row execute function public.sellar_ajuste();

alter table public.ajustes enable row level security;
drop policy if exists aj_ver on public.ajustes;
create policy aj_ver on public.ajustes for select to authenticated using (public.mi_rol() is not null);
drop policy if exists aj_crear on public.ajustes;
create policy aj_crear on public.ajustes for insert to authenticated with check (public.usa_personal());
drop policy if exists aj_editar on public.ajustes;
create policy aj_editar on public.ajustes for update to authenticated using (public.usa_personal()) with check (public.usa_personal());
grant select, insert, update on public.ajustes to authenticated;
revoke all on public.ajustes from anon;

-- ---------- Registro de movimientos en todo el sistema ----------
-- Fichas, decretos y documentos ya se registraban (personal.sql). Se suman tareas, notas,
-- checklists, novedades, equipo y ajustes. Guarda quién, cuándo, qué acción y qué campos
-- cambiaron. "detalle" es solo el título, para poder reconocer algo que ya se borró.
-- Los borradores no se registran.
alter table public.auditoria add column if not exists detalle text not null default '';
create index if not exists auditoria_cuando_idx on public.auditoria (cuando desc, id desc);

create or replace function public.registrar_movimiento()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  vn jsonb; vo jsonb; v jsonb; cs text[] := '{}';
begin
  if tg_op <> 'INSERT' then vo := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then vn := to_jsonb(new); end if;
  v := coalesce(vn, vo);
  if tg_op = 'UPDATE' then
    select coalesce(array_agg(e.key order by e.key), '{}') into cs from jsonb_each(vn) e
     where e.value is distinct from vo -> e.key
       and e.key not in ('actualizado_en', 'actualizado_por', 'completado_en', 'completado_por',
                         'hecho_en', 'hecho_por', 'cargada_en', 'cargada_por');
    if cardinality(cs) = 0 then return null; end if;
  end if;
  insert into public.auditoria (tabla, clave, accion, usuario, campos, detalle)
  values (tg_table_name,
          coalesce(v ->> 'legajo', v ->> 'id', v ->> 'clave'),
          lower(tg_op), auth.uid(), cs,
          left(case tg_table_name
                 when 'perfiles' then v ->> 'nombre'
                 when 'checklist_items' then v ->> 'texto'
                 when 'novedades' then v ->> 'tipo'
                 when 'ajustes' then v ->> 'clave'
                 else coalesce(v ->> 'titulo', '') end, 200));
  return null;
end $$;
revoke execute on function public.registrar_movimiento() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['tareas', 'notas', 'checklists', 'novedades', 'perfiles', 'ajustes'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_registro', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.registrar_movimiento()', t || '_registro', t);
  end loop;
end $$;
-- De los ítems de una checklist se registran solo los cambios (tildar, destildar).
drop trigger if exists checklist_items_registro on public.checklist_items;
create trigger checklist_items_registro after update on public.checklist_items
  for each row execute function public.registrar_movimiento();
