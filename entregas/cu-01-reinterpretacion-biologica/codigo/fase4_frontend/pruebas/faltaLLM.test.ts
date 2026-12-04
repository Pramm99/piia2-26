// Ruta con respuestas del LLM que faltan (src/faltaLLM.ts): el gen lo dice y el veredicto avisa; si no falta nada, nada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avisoIncompleta, etiquetaSigno } from '../src/faltaLLM.ts';

const TEXTOS = { '+1': 'Activa el proceso', UNKNOWN: 'Sin conclusión' };

test('un gen pendiente del LLM lo dice; los demás, su signo', () => {
  assert.equal(etiquetaSigno('UNKNOWN', 'pendiente', TEXTOS), 'Falta la respuesta del LLM');
  assert.equal(etiquetaSigno('UNKNOWN', 'no_concluyente', TEXTOS), 'Sin conclusión');
  assert.equal(etiquetaSigno('+1', 'resuelto', TEXTOS), 'Activa el proceso');
  assert.equal(etiquetaSigno('raro', 'resuelto', TEXTOS), 'raro');
});

test('el veredicto avisa solo si falta la respuesta del LLM en algún gen', () => {
  assert.equal(avisoIncompleta(0), null);
  assert.equal(avisoIncompleta(1),
    'La ejecución no fue del todo correcta: falta la respuesta del LLM en 1 gen, así que esta lectura puede cambiar cuando se responda.');
  assert.equal(avisoIncompleta(3),
    'La ejecución no fue del todo correcta: falta la respuesta del LLM en 3 genes, así que esta lectura puede cambiar cuando se respondan.');
});
