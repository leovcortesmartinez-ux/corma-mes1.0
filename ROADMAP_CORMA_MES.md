# ROADMAP · CORMA MES

> Plan maestro de producto para convertir CORMA MES en la herramienta diaria del taller
> (tabletas en piso de producción + computadora en oficina).
> Última revisión: diciembre 2026.

---

## 0. Punto de partida (estado real del repositorio)

Antes de planear conviene ser honestos con lo que hay hoy en el código (rama `main`, después del rediseño claro y cálido):

| Área | Hoy | Comentario |
|---|---|---|
| Órdenes (`workOrders`) | Kanban de 4 etapas: Pendiente → Asignado → Trabajando → Inspección → Terminada. Campos: pieza, cliente, material, cantidad, descripción, fecha de entrega, prioridad, operadores, teléfono/correo. | No hay folio consecutivo, plano/revisión, lote de material, tiempos ni costos. |
| Inventario (`inventory`, `activeLoans`) | Herramientas con vida útil por unidad, materiales con consumo, máquinas con estado OPERATIVA/PARADA. Préstamo y devolución. | **Las operaciones de stock NO usan `runTransaction`**: se lee en la tableta, se modifica en memoria y se escribe con `setDoc`. Dos tabletas a la vez, o un doble toque, pueden desincronizar el stock. |
| Historial (`system_logs`) | Bitácora por mes/año con módulo, acción, operador y detalle. | Buena base de auditoría. |
| RH (`users`, `absences`, …) | Empleados, horarios, ausencias, vacaciones. | — |
| Acceso | Inicio de sesión eligiendo usuario de una lista y comparando la contraseña **en el navegador**; las contraseñas viven en texto plano en `users`. | **Riesgo serio**: cualquiera con la URL y la clave pública de Firebase puede leer la colección `users`. Es lo primero que yo arreglaría. |
| Tiempo real | Las vistas leen con `getDocs` (una sola vez) y recargan después de cada acción. | Una tableta no se entera de lo que hizo otra hasta recargar. |

> Nota: `corma-mes-contexto/ARQUITECTURA_FIRESTORE.md` describe un modelo ideal (`jobs`, `machines`, `loans`, `availableStock`…) que **no coincide** con las colecciones reales (`workOrders`, `inventory`, `activeLoans`, `quantity`, `unitLives`). Este roadmap se basa en el código real.

---

## 1. Benchmark: qué hacen los sistemas de taller CNC de verdad

Se tomaron como referencia sistemas especializados en talleres de maquinado y manufactura por pedido, no CRMs:

| Sistema | En qué destaca | Qué tomamos para CORMA |
|---|---|---|
| **ProShop ERP** (hecho por un taller CNC para talleres CNC) | Todo gira alrededor de la orden: hoja de viajero digital, control de revisiones de plano, procedimientos con fotos, calidad e inspección integradas, sin papel. | Hoja de viajero con folio/QR, revisión de plano obligatoria, fotos/PDF por orden, checklist de inspección. |
| **JobBOSS²** | Job costing: costo estimado vs. real por orden, captura de tiempos en piso (inicio/paro/fin por operación) y tableros de rentabilidad. | Registro de tiempos por orden y operador, costo estimado vs. real, reporte de rentabilidad por cliente. |
| **Odoo Manufacturing + Shop Floor** | App de piso pensada para tableta: el operador ve sus órdenes, inicia/pausa/termina con botones grandes, registra lote/serie y reporta bloqueos. | Vista "Mi trabajo" para el operador, botones grandes, motivo de paro, lote de material. |
| **Katana MRP** | Simplicidad para talleres pequeños: inventario en tiempo real, Shop Floor App, consumo automático de material al terminar. | No sobrecargar; inventario vivo y consumo ligado a la orden. |

**Lo común a todos**: (1) la orden es el centro de todo, (2) el operador registra tiempo con 1–2 toques, (3) hay trazabilidad (quién, qué plano, qué material, cuándo), (4) el costo real sale solo de esos registros.

### 1.1 Funciones clave de alto impacto para un taller CNC

1. **Hoja de Viajero (Job Traveler)** imprimible/PDF con folio, código QR, material, plano/revisión, ruta de operaciones y firmas. Al escanear el QR en la tableta se abre la orden. *(Primera versión incluida en esta entrega.)*
2. **Control de revisiones de plano**: cada orden apunta a un número de plano y revisión; si se sube una revisión nueva, las órdenes abiertas con la anterior se marcan "Revisión obsoleta" y la hoja de viajero lo muestra en rojo. Evita fabricar piezas con un plano viejo (el error más caro de un taller).
3. **Trazabilidad de lote de material**: número de colada/lote y certificado del proveedor (foto/PDF) ligados a la orden. Clientes automotrices lo piden en auditorías.
4. **Registro de tiempos y paros de máquina**: Iniciar / Pausar (con motivo: falta de material, ajuste, herramienta rota, mantenimiento, esperando inspección) / Terminar. Da tiempo real por orden y por máquina, y el % de disponibilidad.
5. **Costo estimado vs. costo real por orden**: horas estimadas × tarifa de máquina + material + herramienta consumida vs. lo registrado. Muestra qué piezas/clientes dejan dinero y cuáles no.
6. **Inspección con evidencia**: checklist dimensional sencilla (cota, tolerancia, medido, OK/NO OK) y foto antes de pasar a Terminada.
7. **Inventario ligado a la orden**: el préstamo de herramienta y el consumo de material piden la O.T. (ya existe como texto libre en Consumo; formalizarlo).

### 1.2 Pilares de experiencia profesional ("que den ganas de usarlo")

**Operador en tableta (piso de producción)**
- Botones de 56 px o más, con texto de la acción real ("Iniciar maquinado", no "Siguiente").
- Acciones críticas **a prueba de toques accidentales**: mantener presionado o confirmar. *(Incluido en esta entrega.)*
- Vista "Mi trabajo": solo las órdenes asignadas al operador, la siguiente primero.
- Escanear QR de la hoja de viajero para abrir la orden sin buscar.
- Indicador claro cuando se pierde la red del taller. *(Incluido.)*
- Nunca una pantalla en blanco: esqueletos de carga y estados vacíos con acción directa. *(Incluido.)*

**Supervisor / administrador en computadora**
- Paleta de comandos `Ctrl + K` para saltar a cualquier orden, herramienta, operador o vista. *(Incluida.)*
- Atajos de teclado en el Kanban (flechas para mover selección, `Enter` para abrir, `P` para imprimir viajero).
- Filtros guardados ("retrasadas", "críticas", "de cliente X").
- Exportar a Excel/PDF los reportes que hoy se arman a mano.

**Confianza en los datos**
- Tiempo real (`onSnapshot`): lo que hace una tableta se ve en las demás en 1 segundo.
- Confirmaciones visuales claras después de cada acción, con el nombre de lo que se afectó.
- Bitácora completa (ya existe) visible desde la propia orden.

---

## 2. Mi opinión: qué vale más para un taller CNC pequeño

Leo, siendo directo:

1. **Primero la confianza en los datos, después las funciones nuevas.** Hoy hay dos riesgos reales que valen más que cualquier pantalla nueva:
   - **Contraseñas legibles en Firestore**. Con Firebase Auth (gratis en plan Spark) se resuelve y además permite reglas de seguridad de verdad. Sin esto, las reglas de Firestore no pueden proteger nada porque la app no tiene identidad del usuario.
   - **Stock sin transacciones**. Préstamo, devolución, consumo y desgaste deben pasar a `runTransaction`. Es el bug que ya les pasó (stock que sube solo) y volverá a pasar con dos tabletas.
2. **La Hoja de Viajero con QR es el "quick win" que más se nota en el taller**: se imprime, viaja con la pieza y conecta el papel con el sistema. Ya queda una primera versión.
3. **El registro de tiempos (iniciar/pausar/terminar con motivo de paro) es la función que convierte esto en un MES de verdad.** De ahí salen eficiencia real, paros de máquina y costo real. Es la mejor inversión de la Fase 2.
4. **Plano/revisión y lote de material**: dos campos más en la orden + subir el PDF/foto. Poco trabajo, mucho valor ante clientes automotrices.

**Lo que recortaría o dejaría para después**:
- Planeación MRP con lista de materiales (BOM) y explosión de requerimientos: para trabajo por pedido de pocas piezas no paga el esfuerzo.
- Programación de capacidad tipo Gantt automático: con 4–6 máquinas, el Kanban + fecha compromiso basta.
- Cotizador completo, facturación o CRM: mejor seguir con lo que ya usan y, si acaso, exportar.
- Predicciones con IA o mantenimiento predictivo: sin datos de tiempos de al menos 6 meses no hay nada que predecir.
- Conexión directa a los controles CNC (MTConnect/OPC-UA): caro y frágil con maquinaria mixta (manual + CNC). El botón en tableta da el 80 % del valor.

---

## 3. Fases

### Fase 1 · Quick wins y calidad de producto (1–2 semanas)

| # | Mejora | Estado |
|---|---|---|
| 1.1 | Esqueletos de carga y estados vacíos con acción directa | ✅ En esta entrega |
| 1.2 | Confirmaciones visuales (avisos con ícono) y bloqueo de doble envío en acciones críticas | ✅ En esta entrega |
| 1.3 | Paleta de comandos `Ctrl + K` | ✅ En esta entrega |
| 1.4 | Botones de fase con nombre real y "mantener presionado" en tableta | ✅ En esta entrega |
| 1.5 | Hoja de Viajero imprimible con folio y QR | ✅ Versión 1 en esta entrega |
| 1.6 | Indicador de conexión y recuperación de errores de carga | ✅ En esta entrega |
| 1.7 | **Migrar préstamo/devolución/consumo/desgaste a `runTransaction`** dentro de los repositorios | ⏳ Pendiente (requiere probar contra un Firebase de pruebas) |
| 1.8 | **Firebase Authentication** (correo + contraseña o PIN por operador) y borrar contraseñas de `users` | ⏳ Pendiente (requiere acceso a la consola de Firebase) |
| 1.9 | Pasar las lecturas a `onSnapshot` (tiempo real) | ⏳ Pendiente |

### Fase 2 · Operación de piso (3–6 semanas)

- Campos nuevos en la orden (cambio de esquema, aditivo y opcional): `folio` consecutivo (`OT-2026-0001`), `drawingNumber`, `drawingRevision`, `materialLot`, `materialCertUrl`, `estimatedHours`.
- Registro de tiempos: colección `workOrderEvents` (`start`/`pause`/`resume`/`finish`, motivo de paro, operador, máquina, timestamp). Botones Iniciar/Pausar/Terminar en tableta.
- Vista "Mi trabajo" del operador y apertura de órdenes por QR (`?ot=ID`, ya soportado por la app).
- Adjuntos (fotos y PDF de planos/certificados) con **Cloudinary**: se sube el archivo y en Firestore se guarda solo `{url, publicId, tipo, subidoPor, fecha}`. Recomendación: subida firmada mediante una función de Vercel (no usar un *preset* sin firma, porque permitiría subir archivos a cualquiera). El plan gratis de Cloudinary alcanza para un taller pequeño.
- Control de revisiones: catálogo `drawings` (número, revisión vigente, archivo); alerta en órdenes abiertas con revisión obsoleta.
- Checklist de inspección simple antes de "Terminada".

### Fase 3 · Inteligencia, costos y seguridad (6–12 semanas)

- Costo estimado vs. real por orden (tarifa por máquina, material consumido, herramienta desgastada, horas registradas).
- Tablero de paros: Pareto de motivos, disponibilidad por máquina, OEE simplificado (disponibilidad × rendimiento; calidad cuando haya rechazos).
- Eficiencia de operador con horas estándar vs. horas reales (ya definida en `REGLAS_NEGOCIO_MES.md`).
- Roles con permisos finos en reglas de Firestore (custom claims: `admin`, `operador`, `rh`).
- Respaldo automático semanal (exportación de Firestore) y modo sin conexión con `persistentLocalCache` una vez que todo use transacciones.

---

## 4. Seguridad recomendada para producción (solo documentado, no desplegado)

> Estas reglas **no se han desplegado**. Requieren primero Firebase Authentication (1.8); desplegarlas antes dejaría la app sin acceso, porque hoy ningún usuario tiene sesión de Firebase.

### 4.1 Autenticación
1. Activar Firebase Authentication (correo/contraseña). Para operadores en tableta conviene "usuario + PIN": cada operador tiene una cuenta con correo generado por el sistema (por ejemplo `beto@ops.<dominio-de-corma>`) y un PIN de 6 dígitos como contraseña, así no tienen que recordar correos.
2. Guardar el rol en **custom claims** (`role: 'Administrador' | 'Operador' | 'RH'`) con una función de administración (Firebase Admin SDK, por ejemplo en una función de Vercel).
3. Quitar el campo `password` de la colección `users` cuando todos tengan cuenta.
4. Restringir la API key en Google Cloud a los dominios `corma-mes1-0.vercel.app` y `localhost`.
5. Activar App Check (reCAPTCHA Enterprise) cuando esté estable.

### 4.2 Reglas de Firestore propuestas (`firestore.rules`)

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    function signedIn() { return request.auth != null; }
    function role() { return request.auth.token.role; }
    function isAdmin() { return signedIn() && role() == 'Administrador'; }
    function isOperator() { return signedIn() && role() == 'Operador'; }
    function isRH() { return signedIn() && role() == 'RH'; }

    // Usuarios: cada quien ve su perfil; solo admin y RH administran.
    match /users/{userId} {
      allow read: if signedIn();
      allow write: if isAdmin() || isRH();
    }

    // Órdenes de trabajo: todos leen; admin crea/edita/borra;
    // el operador solo cambia el estado de órdenes donde está asignado.
    match /workOrders/{orderId} {
      allow read: if signedIn();
      allow create, delete: if isAdmin();
      allow update: if isAdmin()
        || (isOperator()
            && request.auth.token.name in resource.data.assignedOperators
            && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['status']));
    }

    // Inventario: la cantidad nunca negativa; vidas útiles entre 0 y 100.
    match /inventory/{itemId} {
      allow read: if signedIn();
      allow create, delete: if isAdmin();
      allow update: if isAdmin()
        || (isOperator()
            && request.resource.data.quantity is int
            && request.resource.data.quantity >= 0
            && request.resource.data.minStock == resource.data.minStock);
    }

    // Préstamos activos: operadores y admin registran/devuelven.
    match /activeLoans/{loanId} {
      allow read: if signedIn();
      allow create: if (isAdmin() || isOperator())
        && request.resource.data.quantity is int
        && request.resource.data.quantity > 0;
      allow delete: if isAdmin() || isOperator();
      allow update: if isAdmin();
    }

    // Bitácora: solo se agrega, nunca se edita ni se borra.
    match /system_logs/{logId} {
      allow read: if signedIn();
      allow create: if signedIn();
      allow update, delete: if false;
    }

    // RH
    match /absences/{absenceId} {
      allow read: if signedIn();
      allow write: if isAdmin() || isRH();
    }

    // Todo lo demás, cerrado.
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

**Antes de desplegar**: revisar en RHView si hay otras colecciones (horarios, turnos) y agregarlas; probar con el *Emulator Suite* de Firebase o un proyecto de pruebas, nunca directo en producción.

---

## 5. Cómo medir si funcionó

- % de órdenes con hoja de viajero impresa y escaneada.
- Diferencias de inventario en el conteo físico mensual (meta: 0 después de las transacciones).
- Tiempo para encontrar una orden (con `Ctrl + K` y QR: < 5 s).
- % de horas registradas vs. horas pagadas (meta Fase 2: > 80 %).

---

### Fuentes del benchmark
- ProShop ERP: https://www.proshoperp.com/manufacturing/ · https://www.capterra.com/p/155436/ProShop/
- JobBOSS²: https://ecisolutions.com/en-au/products/jobboss2/features/cost-reporting-and-dashboards · https://erpresearch.com/en-us/jobboss-erp
- Odoo Shop Floor: https://www.odoo.com/documentation/17.0/applications/inventory_and_mrp/manufacturing/shop_floor/shop_floor_overview.html · https://www.odoo.com/page/manufacturing-features
- Katana MRP (Shop Floor App e inventario en tiempo real): https://katanamrp.com
