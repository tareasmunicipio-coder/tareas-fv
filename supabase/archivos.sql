-- =====================================================================
-- Tareas FV — Archivos subidos (decretos escaneados, Excel, Word…) y su buscador
-- Correr UNA vez en Supabase → SQL Editor, después de borradores-y-registro.sql.
-- Se puede volver a correr sin problema.
--
-- IMPORTANTE: guarda DATOS PERSONALES (nombres, DNI, legajos).
-- No subir archivos reales hasta tener la autorización escrita del municipio.
-- =====================================================================

-- ---------- Un renglón por archivo ----------
create table if not exists public.archivos (
  id          uuid primary key default gen_random_uuid(),
  titulo      text not null check (char_length(titulo) between 1 and 300),   -- nombre del archivo
  ruta        text not null default '',              -- carpeta de la que vino: "Legislacion/1995/"
  huella      text not null unique,                  -- identifica el contenido: el mismo archivo no se carga dos veces
  tamano      bigint not null default 0,
  lectura     text not null default 'texto' check (lectura in ('texto', 'ocr', 'planilla', 'sin_texto')),
  numero      text not null default '',              -- decreto que reconoció el sistema
  anio        int,
  legajos     text[] not null default '{}',
  original    text not null default '',              -- lugar en el depósito; vacío si solo se guardó el texto
  completo    boolean not null default false,        -- false si la carga se cortó por la mitad
  creado_por  uuid references public.perfiles(id) on delete set null default auth.uid(),
  creado_en   timestamptz not null default now()
);
create index if not exists archivos_decreto_idx on public.archivos (numero, anio);

-- ---------- El contenido: una parte por página o por fila de Excel ----------
create table if not exists public.archivo_partes (
  id          bigserial primary key,
  archivo_id  uuid not null references public.archivos(id) on delete cascade,
  lugar       text not null default '',              -- "Pág. 2", "Hoja ALTAS, fila 15"
  texto       text not null default '',
  persona     jsonb,                                 -- filas de Excel: { legajo, nombre, dni }
  busca       text not null default '',              -- texto en mayúsculas, sin acentos ni signos
  numeros     text[] not null default '{}'           -- 2141, L2141 (legajo), D26843468 (DNI), 1859/2025 (decreto)
);
create index if not exists partes_archivo_idx on public.archivo_partes (archivo_id);
create index if not exists partes_numeros_idx on public.archivo_partes using gin (numeros);

-- ---------- Reglas de acceso: las mismas que Personal (soporte no ve) ----------
alter table public.archivos       enable row level security;
alter table public.archivo_partes enable row level security;

drop policy if exists ar_ver on public.archivos;
create policy ar_ver on public.archivos for select to authenticated using ((select public.usa_personal()));
drop policy if exists ar_crear on public.archivos;
create policy ar_crear on public.archivos for insert to authenticated with check ((select public.usa_personal()) and creado_por = auth.uid());
drop policy if exists ar_editar on public.archivos;
create policy ar_editar on public.archivos for update to authenticated
  using ((select public.usa_personal()) and creado_por = auth.uid()) with check (creado_por = auth.uid());
drop policy if exists ar_borrar on public.archivos;
create policy ar_borrar on public.archivos for delete to authenticated
  using ((select public.es_direccion()) or ((select public.usa_personal()) and creado_por = auth.uid()));

drop policy if exists pa_ver on public.archivo_partes;
create policy pa_ver on public.archivo_partes for select to authenticated using ((select public.usa_personal()));
drop policy if exists pa_crear on public.archivo_partes;
create policy pa_crear on public.archivo_partes for insert to authenticated
  with check ((select public.usa_personal()) and exists (select 1 from public.archivos a where a.id = archivo_id and a.creado_por = auth.uid()));

grant select, insert, update, delete on public.archivos to authenticated;
grant select, insert on public.archivo_partes to authenticated;
grant usage on sequence public.archivo_partes_id_seq to authenticated;
revoke all on public.archivos, public.archivo_partes from anon;

-- ---------- Buscador ----------
-- Tienen que estar todas las palabras y todos los números. Primero lo más seguro:
-- el nombre completo seguido, o el número reconocido como legajo o DNI.
create or replace function public.buscar_en_archivos(q_palabras text[], q_numeros text[], q_frases text[])
returns table (id bigint, archivo_id uuid, lugar text, texto text, persona jsonb, exacta boolean, es_legajo boolean, es_dni boolean)
language sql stable set search_path = public as $$
  select * from (
    select p.id, p.archivo_id, p.lugar, p.texto, p.persona,
           exists (select 1 from unnest(q_frases) f where strpos(' ' || p.busca || ' ', ' ' || f || ' ') > 0) as exacta,
           p.numeros && array(select 'L' || ltrim(n, 'L') from unnest(q_numeros) n) as es_legajo,
           p.numeros && array(select 'D' || n from unnest(q_numeros) n) as es_dni
    from public.archivo_partes p
    join public.archivos a on a.id = p.archivo_id and a.completo
    where cardinality(q_palabras) + cardinality(q_numeros) > 0
      and p.numeros @> q_numeros
      and not exists (select 1 from unnest(q_palabras) w where strpos(p.busca, w) = 0)
  ) r
  order by r.exacta desc, r.es_legajo desc, r.es_dni desc, r.id
  limit 200
$$;
revoke execute on function public.buscar_en_archivos(text[], text[], text[]) from public, anon;
grant execute on function public.buscar_en_archivos(text[], text[], text[]) to authenticated;

-- ---------- Registro de movimientos: quién subió y quién borró ----------
drop trigger if exists archivos_registro on public.archivos;
create trigger archivos_registro after insert or delete on public.archivos
  for each row execute function public.registrar_movimiento();

-- ---------- Depósito privado para los originales ----------
insert into storage.buckets (id, name, public) values ('decretos', 'decretos', false)
on conflict (id) do update set public = false;
drop policy if exists fv_dep_ver on storage.objects;
create policy fv_dep_ver on storage.objects for select to authenticated
  using (bucket_id = 'decretos' and (select public.usa_personal()));
drop policy if exists fv_dep_subir on storage.objects;
create policy fv_dep_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'decretos' and (select public.usa_personal()));
drop policy if exists fv_dep_borrar on storage.objects;
create policy fv_dep_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'decretos' and ((select public.es_direccion()) or ((select public.usa_personal()) and owner_id = auth.uid()::text)));
