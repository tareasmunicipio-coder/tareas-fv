-- =====================================================================
-- Tareas FV — activar al equipo y darle permisos
-- Correr en Supabase → SQL Editor DESPUÉS de crear los usuarios
-- (Authentication → Users → Add user → Create new user).
-- Reemplazá cada mail de ejemplo por el mail real con el que creaste el usuario.
-- Se puede correr de nuevo cuantas veces haga falta.
-- =====================================================================

-- Formato: (mail, nombre completo, cargo, permisos)
-- Permisos: 'direccion' = ve y asigna todo · 'asigna' = asigna al equipo
--           'integrante' = recibe tareas · 'soporte' = ve todo, no asigna
with equipo(email, nombre, cargo, rol) as (values
  ('MAIL-ESTELA@ejemplo.com',     'Estela Suaxú',          'Directora General',                          'direccion'),
  ('MAIL-NATALIA@ejemplo.com',    'Natalia Aguirre Luro',  'Directora',                                  'direccion'),
  ('MAIL-ISMAEL@ejemplo.com',     'Ismael Rosales',        'Director',                                   'integrante'),
  ('MAIL-DEBORA@ejemplo.com',     'Débora Cabrera',        'Subdirectora de Delegación Previsional',     'asigna'),
  ('MAIL-MARIAROSA@ejemplo.com',  'María Rosa Verón',      'Subdirectora de Certificación de Servicios', 'asigna'),
  ('MAIL-JULIETA@ejemplo.com',    'Julieta',               'Subdirectora',                               'integrante'),
  ('MAIL-LUCIA@ejemplo.com',      'Lucía Mongelos',        'Técnica 1',                                  'integrante'),
  ('MAIL-YANINA@ejemplo.com',     'Yanina Díaz',           'Técnica 1',                                  'integrante'),
  ('MAIL-MAURO@ejemplo.com',      'Mauro',                 'Soporte',                                    'soporte')
)
update public.perfiles p
   set nombre = e.nombre, cargo = e.cargo, rol = e.rol, activo = true
  from equipo e
 where lower(p.email) = lower(e.email);

-- Revisar cómo quedó: todos tienen que figurar con activo = true.
select nombre, email, cargo, rol, activo, debe_cambiar_clave
  from public.perfiles order by rol, nombre;
