// Lo que falta de una ruta en marcha, con el avance real de lo que más tarda: las descargas de la Fase 1 y las
// llamadas al LLM de la Fase 2. El puente lo da en GET /estado como `descarga` mientras dura (y `fase1_final` en la
// última etapa de la Fase 1); sin él no se estima nada.

export interface Descarga {
  etapa: string; // «Europe PMC (abstracts)»… (fase1_ingesta/red.py:Progreso) o «LLM» (fase2_inferencia/ejecucion.py)
  hechos: number;
  total: number;
  quedan_s: number | null; // lo que falta según el ritmo hasta ahora
}

const miles = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function textoEstimacion(d: Descarga | null | undefined): string | null {
  if (!d || !d.total || d.hechos >= d.total) return null;
  const que = d.etapa === 'LLM' ? 'Preguntando al LLM' : d.etapa.includes('abstracts') ? 'Descargando abstracts' : d.etapa.includes('búsquedas') ? 'Buscando artículos' : 'Descargando';
  const cuenta = `${que}: ${miles(d.hechos)} de ${miles(d.total)}`;
  if (d.quedan_s === null || d.quedan_s === undefined) return cuenta;
  const queda = d.quedan_s < 60 ? 'queda menos de 1 min' : `quedan unos ${Math.round(d.quedan_s / 60)} min`;
  return `${cuenta} · ${queda}`;
}

const minutos = (s: number) => Math.max(1, Math.round(s / 60));

// Lo que falta de la fase entera. Fase 1: lo que falta de la descarga en curso es un mínimo («al menos») hasta su
// última etapa (abstracts finales), en la que ya es casi todo («unos»). Fase 2: las llamadas al LLM que faltan.
export function textoFase(fase: number, d: Descarga | null | undefined, fase1Final: boolean): string | null {
  if (fase === 3) return 'Fase 3: unos segundos';
  if (!d || d.quedan_s === null || d.quedan_s === undefined) return null;
  const s = d.quedan_s;
  if (fase === 1) {
    if (fase1Final) return s < 60 ? 'Fase 1: queda menos de 1 min' : `Fase 1: quedan unos ${minutos(s)} min`;
    return s < 60 ? null : `Fase 1: quedan al menos ${minutos(s)} min`;
  }
  if (fase === 2 && d.etapa === 'LLM') return s < 60 ? 'Fase 2: queda menos de 1 min' : `Fase 2: quedan unos ${minutos(s)} min`;
  return null;
}

// La línea que enseña la barra: la fase entera y, debajo de ella, la subfase en curso
export function lineaEstimacion(fase: number, d: Descarga | null | undefined, fase1Final: boolean): string | null {
  const partes = [textoFase(fase, d, fase1Final), fase === 2 && d?.etapa === 'LLM' ? `${d.hechos} de ${d.total} llamadas al LLM` : textoEstimacion(d)];
  const linea = partes.filter(Boolean).join(' · ');
  return linea || null;
}
