-- =====================================================================
-- Tareas FV — Personal: fichas de agentes, decretos, cálculos y certificaciones
-- Correr UNA vez en Supabase → SQL Editor, después de esquema.sql y novedades.sql.
-- Se puede volver a correr sin problema.
--
-- IMPORTANTE: estas tablas guardan DATOS PERSONALES de empleados municipales.
-- No importar datos reales hasta tener la autorización escrita del municipio.
-- =====================================================================

-- ¿Quién trabaja con Personal? Dirección, quienes asignan e integrantes.
-- Soporte NO ve fichas: no las necesita para dar soporte técnico.
create or replace function public.usa_personal()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.mi_rol() in ('direccion', 'asigna', 'integrante'), false)
$$;
grant execute on function public.usa_personal() to authenticated;
revoke execute on function public.usa_personal() from anon, public;

-- ---------- Agentes (una ficha por legajo) ----------
create table if not exists public.agentes (
  legajo             text primary key check (legajo ~ '^[0-9]{1,8}$'),
  apellido_nombre    text not null check (char_length(apellido_nombre) between 1 and 120),
  dni                text not null default '',
  cuil               text not null default '',
  fecha_nacimiento   date,
  fecha_ingreso      date,
  cargo              text not null default '',
  categoria          text not null default '',
  sector             text not null default '',
  reparticion        text not null default 'Ejecutivo' check (reparticion in ('Ejecutivo', 'HCD', 'Otra')),
  planta             text not null default '' check (planta in ('', 'temporario', 'permanente')),
  estado             text not null default 'activo' check (estado in ('activo', 'baja', 'jubilado', 'fallecido')),
  fecha_baja         date,
  telefono           text not null default '',
  aportes_nacionales text not null default '',
  tipo_jubilacion    text not null default '',
  situacion          text not null default '',      -- "legajo completo", "debe telex", "citado el…"
  ubicacion_legajo   text not null default '',      -- bibliorato / archivo
  observaciones      text not null default '' check (char_length(observaciones) <= 2000),
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now(),
  actualizado_por    uuid references public.perfiles(id) on delete set null default auth.uid()
);
create index if not exists agentes_dni_idx on public.agentes (dni);
create index if not exists agentes_nac_idx on public.agentes (fecha_nacimiento);

-- ---------- Decretos (control de lo que ingresa) ----------
create table if not exists public.decretos (
  id          uuid primary key default gen_random_uuid(),
  organismo   text not null default 'MFV' check (organismo in ('MFV', 'HCD')),
  numero      text not null check (numero ~ '^[0-9]{1,6}$'),
  anio        int  not null check (anio between 1900 and 2100),
  fecha       date,
  tipo        text not null default '',
  texto       text not null default '' check (char_length(texto) <= 4000),
  legajos     text[] not null default '{}',
  creado_por  uuid references public.perfiles(id) on delete set null default auth.uid(),
  creado_en   timestamptz not null default now(),
  unique (organismo, anio, numero)
);
create index if not exists decretos_legajos_idx on public.decretos using gin (legajos);

-- ---------- Documentos guardados en la ficha (cálculos y certificaciones) ----------
create table if not exists public.documentos (
  id          uuid primary key default gen_random_uuid(),
  legajo      text not null references public.agentes(legajo) on delete cascade on update cascade,
  tipo        text not null check (tipo in ('calculo', 'certificacion')),
  titulo      text not null default '',
  datos       jsonb not null default '{}',
  creado_por  uuid references public.perfiles(id) on delete set null default auth.uid(),
  creado_en   timestamptz not null default now()
);
create index if not exists documentos_legajo_idx on public.documentos (legajo, creado_en desc);

-- ---------- Registro de cambios (quién creó, cambió o borró qué) ----------
-- Guarda la tabla, el registro, la acción, quién y cuándo, y los NOMBRES de los campos
-- que cambiaron (no los valores, para no duplicar datos personales).
create table if not exists public.auditoria (
  id       bigserial primary key,
  tabla    text not null,
  clave    text not null,
  accion   text not null,
  usuario  uuid,
  cuando   timestamptz not null default now(),
  campos   text[] not null default '{}'
);
create index if not exists auditoria_clave_idx on public.auditoria (tabla, clave, cuando desc);

create or replace function public.registrar_cambio()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  k text; cs text[] := '{}';
  vn jsonb; vo jsonb;
begin
  if tg_op = 'DELETE' then vo := to_jsonb(old); else vn := to_jsonb(new); end if;
  if tg_op = 'UPDATE' then
    vo := to_jsonb(old);
    select coalesce(array_agg(key), '{}') into cs from jsonb_each(vn) e
     where e.value is distinct from vo -> e.key and e.key not in ('actualizado_en', 'actualizado_por');
    if cardinality(cs) = 0 then return new; end if;
  end if;
  k := coalesce(vn ->> 'legajo', vo ->> 'legajo', vn ->> 'id', vo ->> 'id');
  if tg_table_name = 'decretos' then k := coalesce(vn, vo) ->> 'organismo' || ' ' || (coalesce(vn, vo) ->> 'numero') || '/' || (coalesce(vn, vo) ->> 'anio'); end if;
  if tg_table_name = 'documentos' then k := coalesce(vn, vo) ->> 'legajo'; end if;
  insert into public.auditoria (tabla, clave, accion, usuario, campos)
  values (tg_table_name, k, lower(tg_op), auth.uid(), cs);
  return coalesce(new, old);
end $$;

drop trigger if exists agentes_auditoria on public.agentes;
create trigger agentes_auditoria after insert or update or delete on public.agentes
  for each row execute function public.registrar_cambio();
drop trigger if exists decretos_auditoria on public.decretos;
create trigger decretos_auditoria after insert or update or delete on public.decretos
  for each row execute function public.registrar_cambio();
drop trigger if exists documentos_auditoria on public.documentos;
create trigger documentos_auditoria after insert or update or delete on public.documentos
  for each row execute function public.registrar_cambio();

-- Fecha y autor de la última modificación de una ficha, puestos por la base.
create or replace function public.sellar_agente()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.actualizado_en := now(); new.actualizado_por := auth.uid();
  if tg_op = 'UPDATE' then new.creado_en := old.creado_en; end if;
  return new;
end $$;
drop trigger if exists agentes_sellar on public.agentes;
create trigger agentes_sellar before insert or update on public.agentes
  for each row execute function public.sellar_agente();

-- ---------- Reglas de acceso ----------
alter table public.agentes    enable row level security;
alter table public.decretos   enable row level security;
alter table public.documentos enable row level security;
alter table public.auditoria  enable row level security;

drop policy if exists ag_ver on public.agentes;
create policy ag_ver on public.agentes for select to authenticated using (public.usa_personal());
drop policy if exists ag_crear on public.agentes;
create policy ag_crear on public.agentes for insert to authenticated with check (public.usa_personal());
drop policy if exists ag_editar on public.agentes;
create policy ag_editar on public.agentes for update to authenticated using (public.usa_personal()) with check (public.usa_personal());
drop policy if exists ag_borrar on public.agentes;
create policy ag_borrar on public.agentes for delete to authenticated using (public.es_direccion());

drop policy if exists de_ver on public.decretos;
create policy de_ver on public.decretos for select to authenticated using (public.usa_personal());
drop policy if exists de_crear on public.decretos;
create policy de_crear on public.decretos for insert to authenticated with check (public.usa_personal() and creado_por = auth.uid());
drop policy if exists de_editar on public.decretos;
create policy de_editar on public.decretos for update to authenticated using (public.usa_personal()) with check (public.usa_personal());
drop policy if exists de_borrar on public.decretos;
create policy de_borrar on public.decretos for delete to authenticated using (public.es_direccion() or (public.usa_personal() and creado_por = auth.uid()));

drop policy if exists doc_ver on public.documentos;
create policy doc_ver on public.documentos for select to authenticated using (public.usa_personal());
drop policy if exists doc_crear on public.documentos;
create policy doc_crear on public.documentos for insert to authenticated with check (public.usa_personal() and creado_por = auth.uid());
drop policy if exists doc_borrar on public.documentos;
create policy doc_borrar on public.documentos for delete to authenticated using (public.es_direccion() or (public.usa_personal() and creado_por = auth.uid()));

-- El registro de cambios lo leen dirección y soporte; nadie lo puede escribir ni borrar desde la web.
drop policy if exists au_ver on public.auditoria;
create policy au_ver on public.auditoria for select to authenticated using (public.ve_todo());

grant select, insert, update, delete on public.agentes, public.decretos to authenticated;
grant select, insert, delete on public.documentos to authenticated;
grant select on public.auditoria to authenticated;
revoke all on public.agentes, public.decretos, public.documentos, public.auditoria from anon;
