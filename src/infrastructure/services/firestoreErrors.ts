/**
 * Traduce errores de Firebase/Firestore y de red a mensajes claros
 * para el piso de producción.
 */
export const describeFirestoreError = (error: unknown): string => {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : '';

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 'Sin conexión a internet. Revisa el Wi-Fi del taller e intenta de nuevo.';
  }

  switch (code) {
    case 'unavailable':
    case 'firestore/unavailable':
      return 'El servidor no responde. Revisa la conexión del taller e intenta de nuevo.';
    case 'deadline-exceeded':
    case 'firestore/deadline-exceeded':
      return 'La operación tardó demasiado. Intenta de nuevo en unos segundos.';
    case 'permission-denied':
    case 'firestore/permission-denied':
      return 'No tienes permiso para esta acción. Consulta con el administrador.';
    case 'resource-exhausted':
    case 'firestore/resource-exhausted':
      return 'Se alcanzó el límite diario del plan de la base de datos. Intenta más tarde.';
    case 'unauthenticated':
      return 'Tu sesión expiró. Cierra sesión y vuelve a entrar.';
    default:
      break;
  }

  if (error instanceof Error && /Failed to fetch|dynamically imported module|Importing a module script failed/i.test(error.message)) {
    return 'No se pudo descargar esta pantalla. Revisa la conexión e intenta de nuevo.';
  }

  return 'No se pudieron cargar los datos. Intenta de nuevo.';
};
