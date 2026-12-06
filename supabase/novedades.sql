-- =====================================================================
-- Tareas FV — Novedades de personal (control de carga en el SAP del IPS)
-- Correr UNA vez en Supabase → SQL Editor, después de esquema.sql.
-- Se puede volver a correr sin problema.
-- Solo guarda tipo de novedad, legajo y número de decreto: nada de nombres ni DNI.
-- =====================================================================

create table if not exists public.novedades (
  id            uuid primary key default gen_random_uuid(),
  tipo          text not null check (tipo in (
                  'alta', 'baja_jubilacion', 'baja_renuncia', 'baja_cesantia', 'baja_fallecimiento', 'baja_otra',
                  'cambio_categoria', 'cambio_sector', 'cambio_planta', 'reubicacion', 'licencia', 'otra')),
  legajo        text not null check (char_length(legajo) between 1 and 20),
  decreto       text not null default '',
  fecha         date,                                   -- fecha de la novedad o del decreto
  origen        text not null default 'rrhh' check (origen in ('rrhh', 'decreto', 'otro')),
  observacion   text not null default '' check (char_length(observacion) <= 300),
  responsable   uuid references public.perfiles(id) on delete set null,
  estado        text not null default 'pendiente' check (estado in ('pendiente', 'cargada')),
  cargada_por   uuid references public.perfiles(id) on delete set null,
  cargada_en    timestamptz,
  creado_por    uuid references public.perfiles(id) on delete set null default auth.uid(),
  creado_en     timestamptz not null default now()
);
create index if not exists novedades_estado_idx on public.novedades (estado, creado_en);
create index if not exists novedades_legajo_idx on public.novedades (legajo);

-- Quién y cuándo la cargó en el SAP lo registra la base.
create or replace function public.proteger_novedad()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.creado_por := old.creado_por; new.creado_en := old.creado_en;
  if new.estado = 'cargada' and old.estado <> 'cargada' then
    new.cargada_por := auth.uid(); new.cargada_en := now();
  elsif new.estado <> 'cargada' then
    new.cargada_por := null; new.cargada_en := null;
  else
    new.cargada_por := old.cargada_por; new.cargada_en := old.cargada_en;
  end if;
  return new;
end $$;

drop trigger if exists novedades_proteger on public.novedades;
create trigger novedades_proteger before update on public.novedades
  for each row execute function public.proteger_novedad();

alter table public.novedades enable row level security;

-- Todo el equipo activo las ve, las carga y las marca como cargadas en el SAP.
drop policy if exists nov_ver on public.novedades;
create policy nov_ver on public.novedades for select to authenticated
  using (public.mi_rol() in ('direccion', 'asigna', 'integrante', 'soporte'));
drop policy if exists nov_crear on public.novedades;
create policy nov_crear on public.novedades for insert to authenticated
  with check (public.mi_rol() in ('direccion', 'asigna', 'integrante') and creado_por = auth.uid());
drop policy if exists nov_editar on public.novedades;
create policy nov_editar on public.novedades for update to authenticated
  using (public.mi_rol() in ('direccion', 'asigna', 'integrante'))
  with check (public.mi_rol() in ('direccion', 'asigna', 'integrante'));
-- Borrar: dirección, o quien la cargó mientras siga pendiente.
drop policy if exists nov_borrar on public.novedades;
create policy nov_borrar on public.novedades for delete to authenticated
  using (public.es_direccion() or (public.mi_rol() is not null and creado_por = auth.uid() and estado = 'pendiente'));

grant select, insert, update, delete on public.novedades to authenticated;
revoke all on public.novedades from anon;
