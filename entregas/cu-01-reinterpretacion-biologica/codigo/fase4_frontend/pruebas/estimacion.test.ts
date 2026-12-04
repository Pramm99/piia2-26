// Estimación de lo que falta mientras se ejecuta una ruta (src/estimacion.ts), con el avance real de las descargas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineaEstimacion, textoEstimacion, textoFase } from '../src/estimacion.ts';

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

test('las preguntas al LLM de la Fase 2', () => {
  assert.equal(textoEstimacion({ etapa: 'LLM', hechos: 3, total: 12, quedan_s: 90 }),
    'Preguntando al LLM: 3 de 12 · quedan unos 2 min');
});

test('estimado de la fase entera', () => {
  const abstracts = { etapa: 'Europe PMC (abstracts)', hechos: 120, total: 425, quedan_s: 150 };
  assert.equal(textoFase(1, abstracts, false), 'Fase 1: quedan al menos 3 min');
  assert.equal(textoFase(1, abstracts, true), 'Fase 1: quedan unos 3 min');
  assert.equal(textoFase(1, { ...abstracts, quedan_s: 40 }, false), null); // «al menos» menos de un minuto no dice nada
  assert.equal(textoFase(1, { ...abstracts, quedan_s: 40 }, true), 'Fase 1: queda menos de 1 min');
  assert.equal(textoFase(1, null, false), null);
  assert.equal(textoFase(2, { etapa: 'LLM', hechos: 0, total: 12, quedan_s: 96 }, false), 'Fase 2: quedan unos 2 min');
  assert.equal(textoFase(2, null, false), null);
  assert.equal(textoFase(3, null, false), 'Fase 3: unos segundos');
});

test('la línea de la barra junta la fase y la subfase', () => {
  const abstracts = { etapa: 'Europe PMC (abstracts)', hechos: 120, total: 425, quedan_s: 150 };
  assert.equal(lineaEstimacion(1, abstracts, false), 'Fase 1: quedan al menos 3 min · Descargando abstracts: 120 de 425 · quedan unos 3 min');
  assert.equal(lineaEstimacion(2, { etapa: 'LLM', hechos: 3, total: 12, quedan_s: 90 }, false), 'Fase 2: quedan unos 2 min · 3 de 12 llamadas al LLM');
  assert.equal(lineaEstimacion(3, null, false), 'Fase 3: unos segundos');
  assert.equal(lineaEstimacion(1, null, false), null);
});
