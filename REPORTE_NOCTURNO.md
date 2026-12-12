# Reporte nocturno · rama `feat/professional-polish`

**Fecha:** 12 de diciembre de 2026
**Estado:** `npm run build` compila limpio (TypeScript + Vite, sin errores ni advertencias). La rama **no se ha fusionado** a `main`; está en un PR para revisar en la vista previa de Vercel.

> Regla respetada: **no se cambió la lógica de negocio, el esquema ni las transacciones de Firestore.** Todas las lecturas y escrituras siguen pasando por los mismos repositorios y métodos de dominio. Las reglas de seguridad solo se documentaron.

---

## 1. Qué probar en la mañana

Abre la vista previa del PR (Vercel la genera sola) e inicia sesión como siempre.

| # | Qué probar | Dónde | Qué deberías ver |
|---|---|---|---|
| 1 | **Búsqueda rápida** | `Ctrl + K` en computadora, o la lupa arriba a la derecha en tableta/teléfono, o "Buscar…" en el menú | Escribe parte de una pieza, cliente, código de herramienta o nombre. Enter en una orden abre su hoja de viajero; en una herramienta abre Inventario filtrado por ese código. |
| 2 | **Hoja de viajero** | Producción → selecciona una tarjeta → botón **Hoja de viajero** (también en clic derecho) | Hoja tamaño carta con folio, QR, datos de la orden, etapas, ruta de operaciones y firmas. "Imprimir o guardar PDF" sale en **una sola hoja**. |
| 3 | **QR de la hoja** | Escanea el QR con el teléfono | Abre CORMA MES; después de iniciar sesión se abre la hoja de esa orden. |
| 4 | **Botones de etapa a prueba de toques** | Producción en tableta | Los botones dicen la acción real: "Asignar", "Iniciar maquinado", "Enviar a inspección", "Regresar a …". **Con el dedo hay que mantener presionado** (se llena una barra); un toque rápido muestra "Mantén presionado". Con mouse funciona con un clic normal. |
| 5 | **Esqueletos de carga** | Todas las pestañas | Mientras cargan, aparece la forma gris de tarjetas/tablas en lugar de "Cargando...". |
| 6 | **Estados vacíos** | Kanban sin órdenes, inventario vacío o búsqueda sin resultados, sin préstamos, historial de un mes sin movimientos | Ícono, explicación y botón directo (Crear orden, Registrar artículo, Limpiar filtros, Ver herramientas…). |
| 7 | **Avisos de confirmación** | Avanzar/regresar etapa, terminar, eliminar, préstamos | Aviso arriba con ícono ✓ o ⚠ y el nombre de lo afectado ("Brida… pasó a Trabajando"). |
| 8 | **Doble toque bloqueado** | Registrar préstamo, devolver, consumir, guardar/eliminar | El botón se desactiva y muestra "Guardando…" hasta terminar; un segundo toque no registra dos veces. |
| 9 | **Sin conexión** | Apaga el Wi-Fi de la tableta | Aviso ámbar abajo "Sin conexión con el servidor" y punto ámbar en el menú. Al regresar: "Conexión restablecida" con botón **Actualizar datos**. |
| 10 | **Errores de carga** | (difícil de forzar) | Si Firestore falla, cada vista muestra el error en español con botón **Reintentar** en lugar de quedarse vacía. Si una pestaña no se puede descargar, aparece una pantalla de recuperación. |

Se verificó en navegador automatizado: computadora 1440 px, teléfono (iPhone 13) y tableta táctil; el PDF de la hoja de viajero en tamaño carta; y que "mantener presionado" ignora toques cortos y responde a clic de mouse. **No se pudo probar contra tu Firebase real** (no hay acceso), así que las pantallas con datos reales hay que revisarlas en la vista previa.

---

## 2. Archivos creados

| Archivo | Para qué |
|---|---|
| `ROADMAP_CORMA_MES.md` | Benchmark (ProShop, JobBOSS², Odoo, Katana), opinión de prioridades, fases 1–3 y reglas de Firestore/autenticación recomendadas. |
| `REPORTE_NOCTURNO.md` | Este reporte. |
| `src/infrastructure/ui/components/Skeleton.tsx` | Esqueletos de carga para tablas y tarjetas. |
| `src/infrastructure/ui/components/EmptyState.tsx` | Estado vacío / error con botones de acción. |
| `src/infrastructure/ui/components/ToastBanner.tsx` | Aviso de confirmación o error con ícono, accesible. |
| `src/infrastructure/ui/components/HoldToConfirmButton.tsx` | Botón "mantener presionado" para tableta. |
| `src/infrastructure/ui/components/CommandPalette.tsx` | Búsqueda rápida `Ctrl + K`. |
| `src/infrastructure/ui/components/WorkOrderTraveler.tsx` | Hoja de viajero imprimible con QR. |
| `src/infrastructure/ui/components/ConnectionBanner.tsx` | Aviso de pérdida y recuperación de conexión. |
| `src/infrastructure/ui/components/ViewErrorBoundary.tsx` | Pantalla de recuperación si una vista falla. |
| `src/infrastructure/ui/hooks/useSubmitLock.ts` | Bloqueo de doble envío. |
| `src/infrastructure/ui/hooks/useOnlineStatus.ts` | Estado de red. |
| `src/infrastructure/services/firestoreErrors.ts` | Traduce errores de Firestore/red a mensajes de piso. |

## 3. Archivos modificados

| Archivo | Cambio |
|---|---|
| `src/infrastructure/ui/pages/Dashboard.tsx` | Botón Buscar + `Ctrl + K`, hoja de viajero por `?ot=`, indicador En línea/Sin conexión, recuperación de errores por vista, recarga de datos al reconectar. |
| `src/infrastructure/ui/views/KanbanBoard.tsx` | Esqueletos, estado vacío y de error, botones de etapa con nombre real y "mantener presionado", botón Hoja de viajero, bloqueo de doble envío, avisos con nombre de la pieza. |
| `src/infrastructure/ui/views/InventarioView.tsx` | Esqueletos, estados vacíos con acción, error con Reintentar, bloqueo de doble envío en alta/edición/baja/préstamo/consumo/devolución, búsqueda inicial desde `Ctrl + K`. Después de guardar, ahora **espera a recargar los datos** antes de liberar el botón (solo orden de refresco de pantalla; la lógica de stock es la misma). |
| `src/infrastructure/ui/views/HistorialView.tsx` | Esqueletos, estado vacío, error con Reintentar. |
| `src/infrastructure/ui/views/ControlView.tsx` | Esqueletos, estado vacío con "Crear cuenta", aviso con ícono. |
| `src/infrastructure/ui/views/RHView.tsx` | Esqueletos de tarjetas, estado vacío, aviso con ícono. |
| `src/infrastructure/ui/views/DashboardOverview.tsx` | Indicador "Actualizando" y aviso de error con Reintentar. |
| `src/index.css` | Estilos de la hoja de viajero y reglas de impresión (carta, una hoja). |
| `package.json` / `package-lock.json` | Nueva dependencia `qrcode.react` (genera el QR, ~4 KB). |

---

## 4. Pendiente para la siguiente sesión (por prioridad)

1. **Migrar préstamo, devolución, consumo y desgaste a `runTransaction`** en los repositorios. Hoy el stock se calcula en la tableta y se escribe con `setDoc`; dos tabletas a la vez pueden desincronizarlo. El bloqueo de doble toque de esta noche reduce el riesgo en una sola tableta, pero no lo elimina entre tabletas. Necesita un proyecto Firebase de pruebas.
2. **Firebase Authentication** y quitar contraseñas en texto plano de la colección `users` (ver sección 4 del roadmap). Sin esto, las reglas de seguridad no se pueden desplegar.
3. **Plano/revisión y lote de material** como campos reales de la orden (hoy la hoja de viajero los deja para llenar a mano), y adjuntos de PDF/fotos con Cloudinary guardando solo el enlace.
4. **Botón de Pausa con motivo de paro**: no se agregó porque el esquema actual no tiene un estado "en pausa" ni registro de tiempos; requiere la colección `workOrderEvents` de la Fase 2.
5. **Tiempo real con `onSnapshot`**, para que todas las tabletas vean los cambios sin recargar.
6. **Folio consecutivo legible** (`OT-2026-0001`): hoy el folio es el ID existente de la orden (`OT-<número>`).
7. **ESLint no corre**: `typescript-eslint` todavía no soporta TypeScript 7 (error previo a estos cambios). Alinear versiones o esperar la actualización.
8. Detalle: si la tableta está sin conexión, Firestore puede devolver la lista vacía desde caché y mostrar "El inventario está vacío"; el aviso ámbar de conexión aparece al mismo tiempo, pero conviene distinguirlo cuando se pase a `onSnapshot`.
