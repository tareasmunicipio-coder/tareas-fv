-- =====================================================================
-- Tareas FV — esquema de base de datos (Supabase)
-- Se corre UNA sola vez en: Supabase → SQL Editor → New query → Run.
-- Crea las tablas, las reglas de quién ve y edita qué, y los automatismos.
-- =====================================================================

-- ---------- Perfiles (una fila por persona con usuario) ----------
create table if not exists public.perfiles (
  id                 uuid primary key references auth.users(id) on delete cascade,
  nombre             text not null,
  email              text,
  cargo              text not null default '',
  rol                text not null default 'integrante'
                     check (rol in ('direccion', 'asigna', 'integrante', 'soporte')),
  activo             boolean not null default false,  -- cada usuario nuevo arranca desactivado
  debe_cambiar_clave boolean not null default true,
  creado_en          timestamptz not null default now()
);
comment on column public.perfiles.rol is
  'direccion: ve y asigna todo · asigna: asigna al equipo · integrante: recibe tareas · soporte: ve todo, no asigna';

-- ---------- Funciones de ayuda para las reglas ----------
-- Devuelven el rol de quien está usando la web (null si no tiene perfil activo).
create or replace function public.mi_rol()
returns text language sql stable security definer set search_path = public as $$
  select rol from public.perfiles where id = auth.uid() and activo
$$;

create or replace function public.ve_todo()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.mi_rol() in ('direccion', 'soporte'), false)
$$;

create or replace function public.puede_asignar()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.mi_rol() in ('direccion', 'asigna'), false)
$$;

create or replace function public.es_direccion()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.mi_rol() = 'direccion', false)
$$;

-- ---------- Perfil automático al crear un usuario ----------
create or replace function public.crear_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfiles (id, nombre, email)
  values (new.id,
          coalesce(nullif(new.raw_user_meta_data->>'nombre', ''), split_part(new.email, '@', 1)),
          new.email)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists al_crear_usuario on auth.users;
create trigger al_crear_usuario after insert on auth.users
  for each row execute function public.crear_perfil();

-- Cada persona solo puede cambiar su aviso de "cambiar contraseña".
-- Rol, cargo, nombre y estado los cambia dirección o soporte (o el SQL Editor).
create or replace function public.proteger_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.ve_todo() then
    return new;
  end if;
  new.nombre := old.nombre; new.email := old.email; new.cargo := old.cargo;
  new.rol := old.rol; new.activo := old.activo;
  return new;
end $$;

drop trigger if exists perfiles_proteger on public.perfiles;
create trigger perfiles_proteger before update on public.perfiles
  for each row execute function public.proteger_perfil();

-- ---------- Tareas ----------
create table if not exists public.tareas (
  id             uuid primary key default gen_random_uuid(),
  titulo         text not null check (char_length(titulo) between 1 and 200),
  descripcion    text not null default '',
  tipo           text not null default 'general',
  asignado_a     uuid references public.perfiles(id) on delete set null,
  creado_por     uuid references public.perfiles(id) on delete set null default auth.uid(),
  fecha          date not null,
  prioridad      text not null default 'media' check (prioridad in ('alta', 'media', 'baja')),
  estado         text not null default 'pendiente' check (estado in ('pendiente', 'en_curso', 'hecha')),
  creado_en      timestamptz not null default now(),
  completado_en  timestamptz,
  completado_por uuid references public.perfiles(id) on delete set null
);
create index if not exists tareas_asignado_idx on public.tareas (asignado_a);
create index if not exists tareas_fecha_idx on public.tareas (fecha);

-- Quien solo recibe la tarea puede cambiar el estado, nada más.
-- La fecha y la persona que la completó las pone la base, no la web.
create or replace function public.proteger_tarea()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not (public.es_direccion() or old.creado_por = auth.uid()) then
    new.titulo := old.titulo; new.descripcion := old.descripcion; new.tipo := old.tipo;
    new.asignado_a := old.asignado_a; new.fecha := old.fecha; new.prioridad := old.prioridad;
  end if;
  new.creado_por := old.creado_por; new.creado_en := old.creado_en;
  if new.estado = 'hecha' and old.estado <> 'hecha' then
    new.completado_en := now(); new.completado_por := auth.uid();
  elsif new.estado <> 'hecha' then
    new.completado_en := null; new.completado_por := null;
  else
    new.completado_en := old.completado_en; new.completado_por := old.completado_por;
  end if;
  return new;
end $$;

drop trigger if exists tareas_proteger on public.tareas;
create trigger tareas_proteger before update on public.tareas
  for each row execute function public.proteger_tarea();

-- ---------- Notas y avisos ----------
create table if not exists public.notas (
  id         uuid primary key default gen_random_uuid(),
  tipo       text not null default 'nota' check (tipo in ('nota', 'advertencia')),
  titulo     text not null check (char_length(titulo) between 1 and 150),
  texto      text not null,
  para       uuid references public.perfiles(id) on delete cascade,  -- null = todo el equipo
  creado_por uuid references public.perfiles(id) on delete set null default auth.uid(),
  creado_en  timestamptz not null default now()
);

create table if not exists public.notas_leidas (
  nota_id    uuid not null references public.notas(id) on delete cascade,
  usuario_id uuid not null references public.perfiles(id) on delete cascade default auth.uid(),
  leida_en   timestamptz not null default now(),
  primary key (nota_id, usuario_id)
);

-- ---------- Checklists ----------
create table if not exists public.checklists (
  id         uuid primary key default gen_random_uuid(),
  titulo     text not null check (char_length(titulo) between 1 and 150),
  para       uuid references public.perfiles(id) on delete cascade,  -- null = todo el equipo
  creado_por uuid references public.perfiles(id) on delete set null default auth.uid(),
  creado_en  timestamptz not null default now()
);

create table if not exists public.checklist_items (
  id           uuid primary key default gen_random_uuid(),
  checklist_id uuid not null references public.checklists(id) on delete cascade,
  texto        text not null,
  orden        int not null default 0,
  hecho        boolean not null default false,
  hecho_por    uuid references public.perfiles(id) on delete set null,
  hecho_en     timestamptz
);
create index if not exists checklist_items_cl_idx on public.checklist_items (checklist_id);

-- Quien marca un ítem queda registrado por la base.
create or replace function public.proteger_item()
returns trigger language plpgsql security definer set search_path = public as $$
declare dueno uuid;
begin
  select creado_por into dueno from public.checklists where id = old.checklist_id;
  if auth.uid() is not null and not (public.es_direccion() or dueno = auth.uid()) then
    new.texto := old.texto; new.orden := old.orden;
  end if;
  new.checklist_id := old.checklist_id;
  if new.hecho and not old.hecho then
    new.hecho_por := auth.uid(); new.hecho_en := now();
  elsif not new.hecho then
    new.hecho_por := null; new.hecho_en := null;
  else
    new.hecho_por := old.hecho_por; new.hecho_en := old.hecho_en;
  end if;
  return new;
end $$;

drop trigger if exists items_proteger on public.checklist_items;
create trigger items_proteger before update on public.checklist_items
  for each row execute function public.proteger_item();

-- =====================================================================
-- Reglas de acceso (Row Level Security)
-- =====================================================================
alter table public.perfiles        enable row level security;
alter table public.tareas          enable row level security;
alter table public.notas           enable row level security;
alter table public.notas_leidas    enable row level security;
alter table public.checklists      enable row level security;
alter table public.checklist_items enable row level security;

-- Perfiles: todo el equipo activo se ve entre sí; cada uno edita lo suyo (limitado por el trigger).
drop policy if exists perfiles_ver on public.perfiles;
create policy perfiles_ver on public.perfiles for select to authenticated
  using (public.mi_rol() is not null);
drop policy if exists perfiles_editar on public.perfiles;
create policy perfiles_editar on public.perfiles for update to authenticated
  using (public.ve_todo() or id = auth.uid())
  with check (public.ve_todo() or id = auth.uid());

-- Tareas
drop policy if exists tareas_ver on public.tareas;
create policy tareas_ver on public.tareas for select to authenticated
  using (public.mi_rol() is not null
         and (public.ve_todo() or asignado_a = auth.uid() or creado_por = auth.uid()));
drop policy if exists tareas_crear on public.tareas;
create policy tareas_crear on public.tareas for insert to authenticated
  with check (public.puede_asignar() and creado_por = auth.uid());
drop policy if exists tareas_editar on public.tareas;
create policy tareas_editar on public.tareas for update to authenticated
  using (public.mi_rol() is not null
         and (public.es_direccion() or creado_por = auth.uid() or asignado_a = auth.uid()))
  with check (public.mi_rol() is not null);
drop policy if exists tareas_borrar on public.tareas;
create policy tareas_borrar on public.tareas for delete to authenticated
  using (public.es_direccion() or (public.mi_rol() is not null and creado_por = auth.uid()));

-- Notas
drop policy if exists notas_ver on public.notas;
create policy notas_ver on public.notas for select to authenticated
  using (public.mi_rol() is not null
         and (public.ve_todo() or para is null or para = auth.uid() or creado_por = auth.uid()));
drop policy if exists notas_crear on public.notas;
create policy notas_crear on public.notas for insert to authenticated
  with check (public.puede_asignar() and creado_por = auth.uid());
drop policy if exists notas_borrar on public.notas;
create policy notas_borrar on public.notas for delete to authenticated
  using (public.es_direccion() or (public.mi_rol() is not null and creado_por = auth.uid()));

-- Lecturas de notas: cada uno marca las suyas; quien escribió la nota ve quién la leyó.
drop policy if exists leidas_ver on public.notas_leidas;
create policy leidas_ver on public.notas_leidas for select to authenticated
  using (public.mi_rol() is not null and (
         usuario_id = auth.uid()
         or exists (select 1 from public.notas n
                    where n.id = nota_id and (public.ve_todo() or n.creado_por = auth.uid()))));
drop policy if exists leidas_marcar on public.notas_leidas;
create policy leidas_marcar on public.notas_leidas for insert to authenticated
  with check (usuario_id = auth.uid() and exists (select 1 from public.notas n where n.id = nota_id));

-- Checklists
drop policy if exists cl_ver on public.checklists;
create policy cl_ver on public.checklists for select to authenticated
  using (public.mi_rol() is not null
         and (public.ve_todo() or para is null or para = auth.uid() or creado_por = auth.uid()));
drop policy if exists cl_crear on public.checklists;
create policy cl_crear on public.checklists for insert to authenticated
  with check (public.puede_asignar() and creado_por = auth.uid());
drop policy if exists cl_borrar on public.checklists;
create policy cl_borrar on public.checklists for delete to authenticated
  using (public.es_direccion() or (public.mi_rol() is not null and creado_por = auth.uid()));

-- Ítems: los ve y los tilda quien ve la checklist; los agrega o borra quien la creó.
drop policy if exists items_ver on public.checklist_items;
create policy items_ver on public.checklist_items for select to authenticated
  using (exists (select 1 from public.checklists c where c.id = checklist_id));
drop policy if exists items_tildar on public.checklist_items;
create policy items_tildar on public.checklist_items for update to authenticated
  using (exists (select 1 from public.checklists c where c.id = checklist_id))
  with check (exists (select 1 from public.checklists c where c.id = checklist_id));
drop policy if exists items_crear on public.checklist_items;
create policy items_crear on public.checklist_items for insert to authenticated
  with check (exists (select 1 from public.checklists c where c.id = checklist_id
                      and (public.es_direccion() or c.creado_por = auth.uid())));
drop policy if exists items_borrar on public.checklist_items;
create policy items_borrar on public.checklist_items for delete to authenticated
  using (exists (select 1 from public.checklists c where c.id = checklist_id
                 and (public.es_direccion() or c.creado_por = auth.uid())));

-- ---------- Permisos ----------
-- Solo usuarios con sesión iniciada; nada para visitantes anónimos.
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.perfiles, public.tareas, public.notas, public.notas_leidas,
  public.checklists, public.checklist_items to authenticated;
revoke all on
  public.perfiles, public.tareas, public.notas, public.notas_leidas,
  public.checklists, public.checklist_items from anon;
grant execute on function public.mi_rol(), public.ve_todo(), public.puede_asignar(), public.es_direccion()
  to authenticated;
revoke execute on function public.mi_rol(), public.ve_todo(), public.puede_asignar(), public.es_direccion()
  from anon, public;
