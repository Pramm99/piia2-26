// Estimación de lo que falta mientras se ejecuta una ruta (src/estimacion.ts), con el avance real de las descargas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textoEstimacion } from '../src/estimacion.ts';

test('descargando abstracts: cuántos van y lo que falta, redondeado', () => {
  assert.equal(textoEstimacion({ etapa: 'Europe PMC (abstracts)', hechos: 520, total: 1435, quedan_s: 312 }),
    'Descargando abstracts: 520 de 1.435 · quedan unos 5 min');
  assert.equal(textoEstimacion({ etapa: 'NCBI (abstracts)', hechos: 10, total: 40, quedan_s: 45 }),
    'Descargando abstracts: 10 de 40 · queda menos de 1 min');
  assert.equal(textoEstimacion({ etapa: 'Europe PMC (búsquedas)', hechos: 3, total: 30, quedan_s: 95 }),
    'Buscando artículos: 3 de 30 · quedan unos 2 min');
});

test('sin datos o al terminar la descarga no se estima nada', () => {
  assert.equal(textoEstimacion(undefined), null);
  assert.equal(textoEstimacion({ etapa: 'x', hechos: 0, total: 10, quedan_s: null }), 'Descargando: 0 de 10');
  assert.equal(textoEstimacion({ etapa: 'Europe PMC (abstracts)', hechos: 10, total: 10, quedan_s: 0 }), null);
});
