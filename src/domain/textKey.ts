/**
 * Convierte un texto libre en una clave segura para usar como id de documento
 * de Firestore y en rutas de archivos: sin acentos, en mayúsculas y solo con
 * letras, números, guion y guion bajo. "Cotización 190" → "COTIZACION-190".
 *
 * Dos textos que solo difieren en acentos, mayúsculas o espacios dan la misma
 * clave, así que sirve para detectar duplicados ("cotizacion 190" = "Cotización 190").
 */
export const toTextKey = (text: string, maxLength = 60): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, maxLength)
    .replace(/[-_]+$/g, '');

/** Espacios repetidos fuera y recorte de orillas: "  Cotización   190 " → "Cotización 190" */
export const tidyText = (text: string): string => text.replace(/\s+/g, ' ').trim();
