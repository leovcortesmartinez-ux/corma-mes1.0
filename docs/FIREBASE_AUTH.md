# Inicio de sesión con Firebase Auth — puesta en marcha

CORMA MES ya no compara contraseñas en el navegador. Cada persona entra con su
**usuario** (ej. `jperez`) y contraseña a través de Firebase Auth. Por dentro el
usuario se convierte en un correo interno que nadie ve:
`jperez@usuarios.corma-mes.local`.

Las altas, cambios de contraseña y bajas los hace la función de Vercel
`api/cuentas.ts` con Firebase Admin, porque el navegador no puede tocar cuentas ajenas.

## Pasos (una sola vez)

### 1. Habilitar el proveedor en Firebase
Consola de Firebase → **Authentication** → *Comenzar* (si es la primera vez) →
pestaña **Método de acceso** → **Correo electrónico/contraseña** → *Habilitar* → Guardar.
(No hace falta habilitar "Vínculo del correo electrónico".)

### 2. Generar la clave de la cuenta de servicio
Consola de Firebase → ⚙️ **Configuración del proyecto** → **Cuentas de servicio** →
*Generar nueva clave privada*. Se descarga un archivo `.json`. **No lo subas a GitHub.**

### 3. Variables de entorno en Vercel
Vercel → proyecto `corma-mes1-0` → **Settings → Environment Variables**. Agrega,
marcando **Production** y **Preview** (y la casilla *Sensitive*):

| Nombre | Valor |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | Todo el contenido del archivo `.json` del paso 2 |
| `CORMA_CLAVE_INICIAL` | Una clave larga que solo tú conozcas (sirve para crear el primer Administrador) |

Después vuelve a desplegar (*Redeploy*) la vista previa para que tome las variables.

### 4. Crear el primer Administrador
Abre la app → en el login aparece **"Primera configuración: crear Administrador"**
(solo se ve mientras no exista ningún Administrador con acceso) → escribe la clave
inicial, tu nombre, usuario y contraseña (mínimo 6 caracteres) → inicia sesión.

### 5. Dar de alta al personal
En **Control**:
- **Alta de cuenta** (botón +): nombre, usuario, rol y contraseña.
- Las cuentas del sistema anterior aparecen como **"Sin acceso"**. Edítalas para
  *Activar acceso* (conservan su id, expediente y ausencias) o dalas de baja.
  Mientras sigan ahí, su contraseña vieja en texto plano sigue en Firestore.

### 6. Publicar las reglas nuevas — SOLO después de fusionar a producción
Copia `firestore.rules` en Consola de Firebase → **Firestore Database → Reglas** → *Publicar*.

⚠️ Si se publican antes de que producción tenga el nuevo login, la versión anterior
deja de funcionar (no inicia sesión con Firebase Auth y las reglas lo bloquean).

## Qué permiten las reglas
| Colección | Leer | Escribir |
|---|---|---|
| `users` | Cualquier cuenta con perfil | Administrador y RH editan expediente; **rol y usuario solo desde Control (servidor)**; nadie crea ni borra desde el navegador |
| `workOrders`, `activeLoans`, `inventory` | Todos | Administrador y Operador (inventario nunca negativo) |
| `absences` | Todos | Administrador y RH |
| `system_logs` | Todos | Solo agregar; nadie edita ni borra |
| `metrics_monthly`, `stock_alerts` | Todos | Crear/actualizar; nunca borrar |
| Otras | — | Bloqueadas |

Sin sesión no se lee ni escribe nada. Una baja o cambio de rol aplica al instante,
porque las reglas leen el rol del perfil `users/{uid}`.

## Olvidé mi contraseña
No hay correo de recuperación (los correos son internos). Un Administrador entra a
Control → Editar cuenta → escribe una contraseña nueva. Las sesiones abiertas de esa persona
se cierran en menos de una hora.
