// Lo que la interfaz comprueba al abrirse (src/arranque.ts): una ruta ya en marcha y si faltan claves del LLM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avisoDeError, faltanClavesLLM, mensajeEnganche, rutaEnMarcha } from '../src/arranque.ts';

test('una ruta en marcha en el puente se recupera con su fase y su hora de inicio', () => {
  const d = { estado: 'ejecutando', fase: 2, GO_ID: 'GO:0072676', Descripcion: 'lymphocyte migration', inicio: 1796403265.5 };
  assert.deepEqual(rutaEnMarcha(d), { goId: 'GO:0072676', descripcion: 'lymphocyte migration', fase: 2, inicioMs: 1796403265500 });
});

test('sin ruta en marcha no hay nada que recuperar', () => {
  for (const d of [{ estado: 'libre' }, { estado: 'terminado', fase: 4, GO_ID: 'GO:1' }, { estado: 'error', fase: 1 }, null, undefined, 'x', {}]) {
    assert.equal(rutaEnMarcha(d), null);
  }
});

test('una ruta en marcha con datos incompletos se recupera con lo que hay', () => {
  assert.deepEqual(rutaEnMarcha({ estado: 'ejecutando' }), { goId: '', descripcion: '', fase: 1, inicioMs: null });
});

test('faltan claves del LLM solo si ni Gemini ni Groq tienen ninguna', () => {
  assert.equal(faltanClavesLLM([{ id: 'gemini', claves: [] }, { id: 'groq', claves: [] }]), true);
  assert.equal(faltanClavesLLM([{ id: 'gemini', claves: ['AIza…xxxx'] }, { id: 'groq', claves: [] }]), false);
  assert.equal(faltanClavesLLM([{ id: 'gemini', claves: [] }, { id: 'groq', claves: ['gsk_…zzzz'] }]), false);
});

test('si el puente no dice qué claves hay, no se avisa', () => {
  for (const p of [undefined, null, [], 'x', [{ id: 'gemini' }]]) {
    assert.equal(faltanClavesLLM(p), false);
  }
});

test('mensaje al engancharse a una ruta que ya estaba en marcha', () => {
  assert.equal(mensajeEnganche({ goId: 'GO:0072676', descripcion: 'lymphocyte migration', fase: 2, inicioMs: 1 }),
    'Ya se estaba ejecutando GO:0072676 (lymphocyte migration): aquí ves su progreso y su resultado.');
  assert.equal(mensajeEnganche({ goId: 'GO:0072676', descripcion: '', fase: 1, inicioMs: null }),
    'Ya se estaba ejecutando GO:0072676: aquí ves su progreso y su resultado.');
  assert.equal(mensajeEnganche({ goId: '', descripcion: '', fase: 1, inicioMs: null }),
    'Ya se estaba ejecutando una ruta: aquí ves su progreso y su resultado.');
});

test('el error de una ruta sin acceso al LLM se enseña tal cual y con el botón de añadir clave', () => {
  const msg = 'No se pudo ejecutar la ruta correctamente: no se pudo acceder al modelo de lenguaje y 3 preguntas…';
  assert.deepEqual(avisoDeError({ estado: 'error', fase: 2, error: msg, sin_llm: true }), { msg, tokens: true });
  assert.deepEqual(avisoDeError({ estado: 'error', fase: 1, error: 'RuntimeError: sin evidencia' }),
    { msg: 'Error en la Fase 1: RuntimeError: sin evidencia', tokens: false });
});
