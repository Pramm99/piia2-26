// Lo que falta de una ruta en marcha, con el avance real de las descargas largas de la Fase 1 (lo que más tarda en
// una ruta nueva). El puente lo da en GET /estado como `descarga` mientras dura; sin descarga no se estima nada.

export interface Descarga {
  etapa: string; // p. ej. «Europe PMC (abstracts)», de fase1_ingesta/red.py:Progreso
  hechos: number;
  total: number;
  quedan_s: number | null; // lo que falta según el ritmo hasta ahora
}

const miles = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function textoEstimacion(d: Descarga | null | undefined): string | null {
  if (!d || !d.total || d.hechos >= d.total) return null;
  const que = d.etapa.includes('abstracts') ? 'Descargando abstracts' : d.etapa.includes('búsquedas') ? 'Buscando artículos' : 'Descargando';
  const cuenta = `${que}: ${miles(d.hechos)} de ${miles(d.total)}`;
  if (d.quedan_s === null || d.quedan_s === undefined) return cuenta;
  const queda = d.quedan_s < 60 ? 'queda menos de 1 min' : `quedan unos ${Math.round(d.quedan_s / 60)} min`;
  return `${cuenta} · ${queda}`;
}
