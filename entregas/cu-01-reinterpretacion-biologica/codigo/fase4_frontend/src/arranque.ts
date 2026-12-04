// Lo que la interfaz comprueba al abrirse, sin React para poder probarlo (pruebas/arranque.test.ts):
//  - si el puente ya está ejecutando una ruta (la ventana se recargó, el programa se abrió otra vez o se lanzó desde
//    otra ventana), para engancharse a ella con su barra de progreso en vez de quedarse sin saber nada; también al
//    pulsar «Ejecutar» si el puente responde que ya hay una en marcha;
//  - si no hay ninguna clave del LLM, para avisar de que hace falta una antes de analizar rutas nuevas.

export interface RutaEnMarcha {
  goId: string;
  descripcion: string;
  fase: number;
  inicioMs: number | null; // cuándo empezó, en ms; null si el puente no lo dice
}

export function rutaEnMarcha(estado: unknown): RutaEnMarcha | null {
  if (!estado || typeof estado !== 'object') return null;
  const d = estado as Record<string, unknown>;
  if (d.estado !== 'ejecutando') return null;
  return {
    goId: typeof d.GO_ID === 'string' ? d.GO_ID : '',
    descripcion: typeof d.Descripcion === 'string' ? d.Descripcion : '',
    fase: typeof d.fase === 'number' && d.fase >= 1 ? d.fase : 1,
    inicioMs: typeof d.inicio === 'number' ? Math.round(d.inicio * 1000) : null, // el puente da segundos (time.time())
  };
}

// true si el puente dice qué claves hay y ningún proveedor del LLM (Gemini, Groq) tiene ninguna
export function faltanClavesLLM(proveedores: unknown): boolean {
  if (!Array.isArray(proveedores) || proveedores.length === 0) return false;
  const listas = proveedores.map((p) => (p && typeof p === 'object' ? (p as { claves?: unknown }).claves : undefined));
  if (!listas.every(Array.isArray)) return false;
  return listas.every((c) => (c as unknown[]).length === 0);
}

// Lo que se dice al engancharse a una ruta que ya estaba en marcha (al pulsar «Ejecutar» o al abrir otra ventana)
export function mensajeEnganche(en: RutaEnMarcha): string {
  const ruta = en.goId ? `${en.goId}${en.descripcion ? ` (${en.descripcion})` : ''}` : 'una ruta';
  return `Ya se estaba ejecutando ${ruta}: aquí ves su progreso y su resultado.`;
}

// Aviso cuando una ruta termina en error. Si no se pudo acceder al LLM (sin clave, sin cupo o sin servicio), el
// puente ya da el mensaje completo y la ruta no se da por buena: va con el botón que abre ⚙ → token-api.
export function avisoDeError(estado: { fase?: number; error?: string; sin_llm?: boolean }): { msg: string; tokens: boolean } {
  if (estado.sin_llm) return { msg: estado.error || 'No se pudo acceder al modelo de lenguaje.', tokens: true };
  return { msg: `Error en la Fase ${estado.fase ?? '?'}: ${estado.error ?? 'desconocido'}`, tokens: false };
}
