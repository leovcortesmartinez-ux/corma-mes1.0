import { useCallback, useRef, useState } from 'react';

/**
 * Bloqueo de doble envío (REGLAS_NEGOCIO_MES §1.4): mientras una acción
 * crítica está en curso, los botones se deshabilitan y cualquier toque
 * adicional se ignora. No cambia la lógica de la acción, solo evita que
 * se ejecute dos veces por un doble toque en la tableta.
 */
export const useSubmitLock = () => {
  const lockRef = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const runLocked = useCallback(async (action: () => Promise<void>) => {
    if (lockRef.current) return;
    lockRef.current = true;
    setIsSubmitting(true);
    try {
      await action();
    } finally {
      lockRef.current = false;
      setIsSubmitting(false);
    }
  }, []);

  return { isSubmitting, runLocked };
};
