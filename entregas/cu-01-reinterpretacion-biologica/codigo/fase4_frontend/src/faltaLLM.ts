// Una ruta a la que le faltan respuestas del LLM (sin claves, sin cupo o sin servicio) termina igualmente, con lo que
// sí se pudo decidir (p. ej. por Gene Ontology). Aquí, cómo se dice en cada gen y en el veredicto; si no falta nada,
// no se dice nada.

export const ETIQUETA_FALTA_LLM = 'Falta la respuesta del LLM';

// Lo que se enseña como signo de un gen: si quedó pendiente del LLM, eso, y no un «Sin conclusión» que parecería
// una conclusión
export function etiquetaSigno(signo: string, estado: string, textos: Record<string, string>): string {
  if (estado === 'pendiente') return ETIQUETA_FALTA_LLM;
  return textos[signo] || signo;
}

export function avisoIncompleta(nPendiente: number): string | null {
  if (!nPendiente) return null;
  const genes = nPendiente === 1 ? '1 gen' : `${nPendiente} genes`;
  return `La ejecución no fue del todo correcta: falta la respuesta del LLM en ${genes}, así que esta lectura puede cambiar cuando ${nPendiente === 1 ? 'se responda' : 'se respondan'}.`;
}
