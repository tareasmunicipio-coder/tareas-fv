# Puesta en marcha de Tareas FV con Supabase

Pasos para dejar funcionando el login real y los datos compartidos. Se hacen una sola vez, en el proyecto de Supabase de FV (no en el de Sevilla Control).

## 1. Crear la base de datos
1. Supabase → **SQL Editor** → **New query**.
2. Pegar todo el contenido de `supabase/esquema.sql` y tocar **Run**.
3. Tiene que terminar con "Success. No rows returned".

## 1b. Activar Novedades de personal
Igual que el paso 1, pero con el archivo `supabase/novedades.sql`. Crea la tabla donde se registran las altas, bajas y movimientos a cargar en el SAP (solo legajo y decreto, sin nombres). Si no se corre, la web funciona igual y la sección Novedades muestra un aviso.

## 1c. Activar Personal (fichas de agentes)
Igual que el paso 1, con `supabase/personal.sql`. Crea las fichas de agentes, el control de decretos, los cálculos y certificaciones guardados y el registro de cambios.
**Guarda datos personales:** no importar los Excel reales hasta tener la autorización escrita del municipio. Soporte no ve las fichas.

## 1d. Activar borradores y registro
Igual que el paso 1, con `supabase/borradores-y-registro.sql`, después de los tres anteriores. Hace que lo que queda a medio escribir se guarde solo (cada persona ve únicamente lo suyo), que quede registrado quién hizo qué en todo el sistema (pantalla **Registro**, para dirección y soporte) y que el mail de Legislación y la fecha del último respaldo sean los mismos para todo el equipo. Si no se corre, la web funciona igual pero sin borradores.

## 1e. Activar la subida de carpetas y archivos
Igual que el paso 1, con `supabase/archivos.sql`, después de `borradores-y-registro.sql`. En **Personal → Decretos** se pueden subir carpetas, Excel, PDF, escaneos, fotos y Word, y buscar adentro por legajo, nombre, DNI o decreto. La lectura se hace en la computadora de quien sube; lo leído queda en Supabase, y los originales en un depósito privado (`decretos`).
**Guarda datos personales:** no subir archivos reales hasta tener la autorización escrita del municipio. El plan gratuito da 1 GB para originales y 500 MB para la base.

## 2. Cerrar el registro libre
Supabase → **Authentication** → **Sign In / Providers** (o **Settings**):
- Desactivar **Allow new users to sign up**.
- En **Email**, desactivar **Confirm email** (los usuarios los creamos nosotros, no hace falta confirmación por mail).

Así nadie puede crearse un usuario por su cuenta. Igual, cualquier usuario nuevo arranca **desactivado** hasta que dirección o soporte lo activa.

## 3. Crear los usuarios
Supabase → **Authentication** → **Users** → **Add user** → **Create new user**, una vez por persona:
- **Email:** el mail de la persona.
- **Password:** una contraseña provisoria (mínimo 8 caracteres).
- Marcar **Auto Confirm User**.

La contraseña provisoria se le pasa a cada persona en privado. Al entrar por primera vez, la web le pide que elija una propia.

## 4. Activar al equipo y darle permisos
1. Abrir `supabase/configurar-equipo.sql`, reemplazar los mails de ejemplo por los reales.
2. Pegarlo en **SQL Editor** y tocar **Run**.
3. La tabla del final tiene que mostrar a todos con `activo = true`.

Después, dirección puede cambiar cargos, permisos y activar o desactivar personas desde la pantalla **Equipo** de la web.

## 5. Dirección de la web
Supabase → **Authentication** → **URL Configuration** → **Site URL**: `https://tareas-fv.vercel.app`

## Si alguien se olvida la contraseña
Por ahora Supabase no manda mails (habría que configurar un servidor de correo). Soporte entra a **Authentication → Users**, busca a la persona, **Reset password** / **Update user** y le pone una provisoria nueva. Para que la web le pida cambiarla al entrar, correr en SQL Editor:

```sql
update public.perfiles set debe_cambiar_clave = true where email = 'MAIL@ejemplo.com';
```

## Quién ve qué
| Permiso | Ve | Puede |
|---|---|---|
| Dirección | Todo | Crear, editar y borrar todo; manejar el equipo |
| Asigna tareas | Sus tareas y las que asignó | Crear tareas, notas y checklists; editar lo que creó |
| Integrante | Sus tareas, notas para todos o para ella | Cambiar el estado de sus tareas, marcar notas leídas, tildar checklists |
| Soporte | Todo | Manejar el equipo; no asigna tareas |

Estas reglas están en la base de datos, no solo en la web: aunque alguien toque el código del navegador, la base no le deja ver ni cambiar lo que no le corresponde.
