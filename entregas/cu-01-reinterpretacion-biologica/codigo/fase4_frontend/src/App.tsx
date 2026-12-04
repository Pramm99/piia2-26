import React, { useState, useMemo, useEffect, useRef, useCallback, useContext } from 'react';
import {
  UploadCloud,
  FileSpreadsheet,
  Search,
  Info,
  Circle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Play,
  Moon,
  Sun,
  X,
  Lock
} from 'lucide-react';
import { colorLectura, formatoNPS, loadXLSX, mensaje, MOTIVO_AGOTADO, NOMBRE_PROVEEDOR } from './comun';
import ExcelResultados from './ExcelResultados';
import { AvisoClaves, MenuAjustes, PanelCaducidad, PanelTokens } from './TokenApi';
import { avisoDeError, faltanClavesLLM, mensajeEnganche, rutaEnMarcha, type RutaEnMarcha } from './arranque';
import { lineaEstimacion, type Descarga } from './estimacion';
import { avisoIncompleta, etiquetaSigno } from './faltaLLM';
import Progreso, { Girador } from './Progreso';
import Logo from './Logo';
import { celulaPenaliza, celulasQuePesanEntero, ESTUDIO_NK, EstudioContexto, etiquetaEstudio, extrasVersion2, leerEstudio, leerTablaLog2fc, TIPO_CELULAR_TEXTO, VERSION_2, type Estudio } from './estudio';
import { aplicarCriterio, genesParaCambiar, MIN_COBERTURA, MIN_PARES_CON_SIGNO, recalcularRuta, UMBRAL_NPS, type Criterio } from './lectura';

// En desarrollo (npm run dev) el puente va aparte, en el 8000. Compilada (npm run build), la sirve el propio puente
// o el programa de escritorio (codigo/empaquetado/), en el puerto que sea: misma dirección, ruta relativa.
const API_URL = import.meta.env.DEV ? 'http://127.0.0.1:8000' : '';

const descargarBase64Excel = (b64: string, filename: string) => {
  const byteCharacters = atob(b64);
  const byteNumbers = new Array(byteCharacters.length);
  for (let i = 0; i < byteCharacters.length; i++) {
    byteNumbers[i] = byteCharacters.charCodeAt(i);
  }
  const blob = new Blob([new Uint8Array(byteNumbers)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

// Un Excel subido de una de las dos listas (columnas ID, Description y geneID). Solo hay uno por lista.
interface ExcelLista {
  nombre: string;
  filas: { GO_ID: string; Descripcion: string; geneID: string }[];
}

// Una ruta GO de los Excels subidos: puede estar en las dos listas (sobreexpresadas y infraexpresadas)
interface Ruta {
  GO_ID: string;
  Descripcion: string;
  Genes_up: string;
  Genes_down: string;
}

interface GeneContribution {
  Gen: string;
  GO_ID: string;
  Direccion: string;
  Signo_par: string;
  Estado_par: string;
  Motivos: string | null;
  Origen: string;
  W_pos: number | null;
  W_neg: number | null;
  Log2FC: number | null;
  Contribucion: number;
}

interface PathwayResult {
  GO_ID: string;
  Ruta_Nombre: string;
  NPS: number | null;
  Lectura: string;
  NPS_log2FC?: number | null;
  Lectura_log2FC?: string | null;
  Sensible_al_peso?: string;
  n_total: number;
  n_activan: number;
  n_inhiben: number;
  n_pendiente: number;
  Cobertura: number;
}

interface Articulo {
  PMID: string;
  Titulo: string;
  Signo: string;
  Estado: string;
  Motivos: string;
  Confianza: number | null;
  Cita: string;
  Efecto_LLM: string;
  Confianza_LLM: number | null;
  Tipo_evidencia: string;
  Se_contradice: boolean; // sus respuestas se contradicen entre subprocesos: no vota (#41)
  Votos: Voto[];
}

// Una respuesta del artículo, una por cada subproceso de la ruta por el que se preguntó al LLM. El artículo vota una
// sola vez por gen: con la respuesta de mayor peso (Cuenta), o ninguna si se contradicen (fase3_scoring/nps.py)
interface Voto {
  Proceso: string;
  Signo: string;
  Cuenta: boolean;
  Organismo: string;
  Tipo_celular: string;
  Confianza: number | null;
  Peso: number;
  Factor_GO: number | null; // FACTOR_FUENTE_GO si el artículo lo cita la anotación de GO del gen
}

interface DetalleGen {
  articulos: Articulo[];
  GO?: { Evidencias: string; PMIDs: string[]; Motivo: string };
}

interface Resultado {
  rutas: PathwayResult[];
  pares: GeneContribution[];
  genes: Record<string, DetalleGen>;
  resumen: {
    fase1: { genes: number; inmunoglobulinas: number; signo_GO: number; genes_con_articulos: number; articulos: number; sin_articulos: number };
    fase2: { articulos_leidos: number; no_mencionan_gen: number; con_signo: number; sin_conclusion: number };
  };
  // agotados: proveedor (gemini | groq) -> por qué dejó de responder en esta ejecución (cupo, clave, sin_clave, fallo)
  llm: { llamadas: number; reutilizadas: number; pendientes: number; tokens: number; agotados?: Record<string, string> };
  aviso_llm?: string | null; // faltan respuestas del LLM: la ruta terminó con lo que sí se pudo decidir
  tiempos: { fase1: number; fase2: number; fase3: number };
  carpeta: string;
  excel_b64: string;
  nombre_excel: string;
}

// La Fase 3 de la ruta recalculada por el puente con los signos de «Tu criterio» (POST /criterio)
interface ResultadoCriterio {
  rutas: PathwayResult[];
  pares: GeneContribution[];
  excel_b64: string;
  nombre_excel: string;
}

const genes = (s: string) => s.split('/').map((g) => g.trim()).filter(Boolean);


// Los códigos de las fases, dichos en lenguaje llano
const SIGNO_TEXTO: Record<string, string> = {
  '+1': 'Activa el proceso',
  '-1': 'Inhibe el proceso',
  neutro: 'No lo cambia',
  UNKNOWN: 'Sin conclusión',
};

const MOTIVO_TEXTO: Record<string, string> = {
  aceptado_por_GO: 'Gene Ontology lo anota con evidencia experimental; no hace falta el LLM.',
  evidencia_debil: 'Evidencia débil: pocos artículos o poca confianza (suelen ser un solo artículo).',
  inmunoglobulina: 'Es una inmunoglobulina: se cuenta como neutra.',
  sin_evidencia: 'No se encontró ningún artículo sobre el gen en este proceso.',
  no_menciona_gen: 'Los artículos encontrados no nombran el gen, así que no se preguntó al LLM.',
  baja_confianza: 'El LLM no estaba lo bastante seguro.',
  marcador_correlacion: 'El artículo solo usa el gen como marcador o muestra una correlación, no un efecto.',
  contexto_ajeno: 'El artículo trata de otro proceso.',
  direccion_inversa: 'En el artículo el gen es el que recibe el efecto, no el que lo causa.',
  efecto_indirecto: 'El efecto es de otra molécula, no del gen.',
  especulativo: 'El artículo solo lo plantea como hipótesis.',
  contradictorio: 'El artículo da resultados contradictorios.',
  cita_no_verificada: 'La frase que citó el LLM no está en el abstract: se descarta.',
  conflicto_entre_abstracts: 'Unos artículos dicen que activa y otros que inhibe: hay que revisarlo a mano.',
  minoria_discrepante: 'Algún artículo dice lo contrario que la mayoría.',
  discrepancia_polaridad_GO: 'El LLM y Gene Ontology no coinciden.',
  coincide_polaridad_GO: 'El LLM coincide con Gene Ontology.',
  respaldo_secundario: 'Respondió gpt-oss porque Gemini falló.',
  peso_por_defecto: 'Sin confianza del modelo: se usó un peso por defecto.',
  votos_sin_peso: 'Los artículos no pesan lo suficiente.',
  pendiente_fase2: 'No se pudo preguntar al LLM (sin clave, sin cupo o sin servicio): cuando se responda, este gen puede tener signo.',
  incoherencia_respuesta: 'La respuesta del LLM era incoherente.',
  json_invalido: 'La respuesta del LLM no se pudo leer.',
  LLM_y_revision: 'Gen con función doble conocida: se revisa siempre.',
  criterio_experto: 'Cambiado a mano por una persona experta.',
};

// Lo que contestó el modelo antes de que el código decidiera (UMBRAL_VEREDICTO, fase2_inferencia/esquema.py)
const UMBRAL_VEREDICTO = 80;
const EFECTO_TEXTO: Record<string, string> = { INCREASES: 'activa', DECREASES: 'inhibe', NO_EFFECT: 'no lo cambia' };
const TIPO_EVIDENCIA_TEXTO: Record<string, string> = {
  gain_of_function: 'experimento de ganancia de función (sobreexpresión, activación del gen)',
  loss_of_function: 'experimento de pérdida de función (knockout, silenciamiento, bloqueo)',
  direct_measurement: 'medida directa del efecto del gen',
  correlation_or_marker: 'solo correlación o uso como marcador (no prueba que el gen cause el efecto)',
  background_statement: 'afirmación de contexto, no un experimento del propio artículo',
  none: 'el artículo no aporta evidencia sobre el gen',
};

const motivos = (m: string | null | undefined) =>
  (m || '').split('|').map((x) => x.trim()).filter(Boolean).map((x) => MOTIVO_TEXTO[x] || x);

// Peso de cada voto en la Fase 3 (fase3_scoring/config.py): confianza / 100, por 0,5 si el estudio no es en humano,
// otro 0,5 si su tipo celular no es de la clase de la célula del estudio (src/estudio.ts) y por FACTOR_FUENTE_GO (lo envía el puente) si el artículo lo cita la
// anotación de GO. Un gen con menos de MIN_PESO_EVIDENCIA a su favor tiene evidencia débil.
const MIN_PESO_EVIDENCIA = 0.7;
const ORGANISMOS_VALIDOS = ['human', 'not_stated', ''];
const ORGANISMO_TEXTO: Record<string, string> = { mouse: 'ratón', rat: 'rata', other: 'otro organismo' };

const coma = (v: number) => v.toFixed(2).replace('.', ',');

const calculoPeso = (v: Voto, estudio: Estudio) => {
  const factores: string[] = [];
  if (v.Factor_GO) factores.push(`${String(v.Factor_GO).replace('.', ',')} por citarlo la anotación de GO`);
  if (!ORGANISMOS_VALIDOS.includes(v.Organismo)) factores.push(`0,5 por ser en ${ORGANISMO_TEXTO[v.Organismo] || v.Organismo}`);
  if (celulaPenaliza(estudio, v.Tipo_celular)) factores.push(`0,5 por ser en ${TIPO_CELULAR_TEXTO[v.Tipo_celular] || v.Tipo_celular}`);
  const confianza = v.Confianza === null ? 'confianza por defecto 50 %' : `confianza ${v.Confianza} %`;
  return factores.length ? `${coma(v.Peso)} (${confianza} × ${factores.join(' × ')})` : `${coma(v.Peso)} (${confianza})`;
};

// Códigos de evidencia experimental de GO (los únicos con los que se acepta el signo sin el LLM)
const EVIDENCIA_GO_TEXTO: Record<string, string> = {
  EXP: 'experimento', IDA: 'ensayo directo', IMP: 'fenotipo de un mutante', IGI: 'interacción genética',
  IPI: 'interacción física', IEP: 'patrón de expresión', HTP: 'experimento de alto rendimiento',
  HDA: 'ensayo directo de alto rendimiento', HMP: 'mutantes de alto rendimiento', HGI: 'interacción genética de alto rendimiento',
  HEP: 'expresión de alto rendimiento',
};

const PesoEvidencia = ({ g, d }: { g: GeneContribution; d?: DetalleGen }) => {
  if (g.Signo_par === 'neutro') {
    return <span style={{ fontSize: '11px', fontWeight: 'bold', letterSpacing: '0.05em', color: 'var(--c-94a3b8)', backgroundColor: 'var(--c-1e293b)', padding: '2px 8px', borderRadius: '4px' }}>NEUTRO</span>;
  }
  if (g.Origen === 'GO') {
    // El signo GO no se pondera: se acepta entero porque lo respalda una anotación experimental cercana a la ruta
    const codigos = (d?.GO?.Evidencias || '').split('|').filter(Boolean);
    const color = g.Signo_par === '+1' ? 'var(--c-2dd4bf)' : 'var(--c-fb7185)';
    return (
      <div style={{ minWidth: '120px' }} title={codigos.map((c) => `${c}: ${EVIDENCIA_GO_TEXTO[c] || c}`).join(' · ')}>
        <div style={{ width: '120px', height: '6px', borderRadius: '3px', backgroundColor: color }} />
        <div style={{ fontSize: '11px', color: 'var(--c-cbd5e1)', marginTop: '3px' }}>
          Gene Ontology{codigos.length > 0 && <> ({codigos.join(', ')})</>}: experimental, no se pondera
        </div>
      </div>
    );
  }
  if (g.Origen === 'Experto') return <span style={{ fontSize: '11px', color: 'var(--c-fbbf24)' }}>Criterio experto</span>;
  if (g.Origen !== 'LLM') return <span style={{ color: 'var(--c-475569)' }}>—</span>;
  const pos = Number(g.W_pos || 0);
  const neg = Number(g.W_neg || 0);
  const debil = Math.max(pos, neg) < MIN_PESO_EVIDENCIA;
  const barra = (w: number, color: string) => (
    <div style={{ width: `${Math.min(w / 2, 1) * 100}%`, height: '100%', backgroundColor: color }} />
  );
  return (
    <div style={{ minWidth: '120px' }}>
      <div style={{ position: 'relative', width: '120px', height: '6px', backgroundColor: 'var(--c-1e293b)', borderRadius: '3px', overflow: 'hidden', display: 'flex' }}>
        {pos > 0 && barra(pos, 'var(--c-2dd4bf)')}
        {neg > 0 && barra(neg, 'var(--c-fb7185)')}
        <div title="Umbral: peso 0,7" style={{ position: 'absolute', left: `${(MIN_PESO_EVIDENCIA / 2) * 100}%`, top: 0, bottom: 0, width: '2px', backgroundColor: 'var(--c-f8fafc)' }} />
      </div>
      <div style={{ fontSize: '11px', color: debil ? 'var(--c-fbbf24)' : 'var(--c-cbd5e1)', marginTop: '3px' }}>
        {pos > 0 && <>{coma(pos)} activa</>}
        {pos > 0 && neg > 0 && ' · '}
        {neg > 0 && <>{coma(neg)} inhibe</>}
        {debil && ' (débil, < 0,7)'}
      </div>
    </div>
  );
};

// «Tu criterio»: la pantalla se recalcula aquí al momento (lectura.ts, la misma cuenta que fase3_scoring/nps.py); los
// dos Excels (el de la Fase 3 y el de resultados) los recalcula el puente con fase3_scoring. Una nueva ejecución vuelve
// al automático.

const efectoTexto = (c: number) => (c > 0 ? 'Empuja hacia activada' : c < 0 ? 'Empuja hacia inhibida' : 'No cuenta');

const fuenteTexto = (g: GeneContribution, d?: DetalleGen) => {
  if (g.Origen === 'GO') return 'Gene Ontology';
  if (g.Origen === 'Experto') return 'Criterio experto';
  if (g.Origen === 'Ig') return 'Inmunoglobulina';
  const n = d?.articulos.length || 0;
  return n ? `${n} artículo${n > 1 ? 's' : ''}` : '—';
};

const PASOS = [
  { step: 1, title: 'Fase 1 · Ingesta GO & PubMed', desc: 'Subárbol GO, triaje y descarga de abstracts' },
  { step: 2, title: 'Fase 2 · Inferencia LLM', desc: 'Gemini, con gpt-oss solo de respaldo; citas verificadas' },
  { step: 3, title: 'Fase 3 · Scoring NPS', desc: 'Signo de cada gen y Net Pathway Score' },
];

const tarjeta: React.CSSProperties = { backgroundColor: 'var(--c-020617)', border: '1px solid var(--c-1e293b)', borderRadius: '12px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '6px' };
// Las tres tarjetas de fase tienen los mismos tres niveles, con el mismo estilo en todas:
// título, líneas del resultado y notas aparte (en gris)
const tituloTarjeta: React.CSSProperties = { fontSize: '13px', fontWeight: 'bold', color: 'var(--c-5eead4)' };
const lineaTarjeta: React.CSSProperties = { fontSize: '13px', color: 'var(--c-cbd5e1)', lineHeight: 1.5 };
const notaTarjeta: React.CSSProperties = { ...lineaTarjeta, color: 'var(--c-64748b)' };


const TITULO_LECTURA: Record<string, string> = {
  activada: 'La ruta está ACTIVADA',
  inhibida: 'La ruta está INHIBIDA',
  mixta: 'Sin dirección clara (MIXTA)',
  insuficiente: 'Evidencia insuficiente',
};

const ChipGen = ({ g, onClick }: { g: GeneContribution; onClick: () => void }) => {
  const pos = Number(g.W_pos || 0);
  const neg = Number(g.W_neg || 0);
  const debil = g.Origen === 'LLM' && Math.max(pos, neg) < MIN_PESO_EVIDENCIA;
  const fuente = g.Origen === 'GO' ? 'GO' : g.Origen === 'LLM' ? 'artículos' : g.Origen === 'Ig' ? 'Ig' : g.Origen === 'Experto' ? 'experto' : '';
  return (
    <button
      onClick={onClick}
      title={`${g.Gen}: ${g.Direccion === 'up' ? 'sobreexpresado' : 'infraexpresado'}, ${etiquetaSigno(g.Signo_par, g.Estado_par, SIGNO_TEXTO).toLowerCase()}`}
      style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--c-334155)', backgroundColor: 'var(--c-0f172a)', color: 'var(--c-f8fafc)', fontSize: '12px', cursor: 'pointer' }}
    >
      <span style={{ color: g.Direccion === 'up' ? 'var(--c-6ee7b7)' : 'var(--c-fda4af)' }}>{g.Direccion === 'up' ? '▲' : '▼'}</span>
      <strong style={{ fontFamily: 'monospace' }}>{g.Gen}</strong>
      {fuente && (
        <span style={{ fontSize: '10px', padding: '0 5px', borderRadius: '4px', backgroundColor: g.Origen === 'GO' ? 'rgba(56, 189, 248, 0.15)' : 'var(--c-1e293b)', color: g.Origen === 'GO' ? 'var(--c-38bdf8)' : 'var(--c-94a3b8)' }}>
          {fuente}
        </span>
      )}
      {debil && <span title="Evidencia débil (peso < 0,7)" style={{ width: '7px', height: '7px', borderRadius: '50%', backgroundColor: 'var(--c-fbbf24)' }} />}
    </button>
  );
};

const Veredicto = ({ r, pares, onGen }: { r: PathwayResult; pares: GeneContribution[]; onGen: (gen: string) => void }) => {
  const estudio = useContext(EstudioContexto);
  const activan = pares.filter((g) => Number(g.Contribucion) > 0);
  const inhiben = pares.filter((g) => Number(g.Contribucion) < 0);
  const noCuentan = pares.filter((g) => Number(g.Contribucion) === 0);
  const color = colorLectura(r.Lectura);
  const aFavor = r.Lectura === 'inhibida' ? inhiben : activan;
  const directos = aFavor.filter((g) => g.Origen === 'GO').length;
  const debiles = aFavor.filter((g) => g.Origen === 'LLM' && Math.max(Number(g.W_pos || 0), Number(g.W_neg || 0)) < MIN_PESO_EVIDENCIA).length;
  const nps = r.NPS === null || r.NPS === undefined ? null : Number(r.NPS);
  const pct = (v: number) => `${((v + 1) / 2) * 100}%`;

  let solidez: string;
  if (r.Lectura === 'activada' || r.Lectura === 'inhibida') {
    const k = genesParaCambiar(aFavor.length, (r.Lectura === 'activada' ? inhiben : activan).length);
    solidez = `La sostienen ${aFavor.length} genes: ${directos} con evidencia directa de Gene Ontology y ${aFavor.length - directos} por artículos`
      + (debiles ? ` (${debiles} con evidencia débil)` : '')
      + `. ${k === 1 ? 'Basta con que cambie 1 gen' : `Tendrían que cambiar ${k} genes`} para que dejara de leerse como ${r.Lectura}.`;
  } else if (r.Lectura === 'mixta') {
    solidez = `${activan.length} genes empujan hacia activada y ${inhiben.length} hacia inhibida: el balance no llega a ±${UMBRAL_NPS}.`;
  } else {
    solidez = `Solo ${activan.length + inhiben.length} genes tienen signo: hacen falta al menos ${MIN_PARES_CON_SIGNO} y una cobertura del ${MIN_COBERTURA * 100} %.`;
  }

  const columna = (titulo: string, lista: GeneContribution[], col: string) => (
    <div style={{ flex: '1 1 220px', backgroundColor: 'var(--c-020617)', border: `1px solid color-mix(in srgb, ${col} 20%, transparent)`, borderRadius: '10px', padding: '10px' }}>
      <div style={{ fontSize: '12px', fontWeight: 'bold', color: col, marginBottom: '8px' }}>{titulo} ({lista.length})</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
        {lista.length ? lista.map((g) => <ChipGen key={g.Gen} g={g} onClick={() => onGen(g.Gen)} />) : <span style={{ fontSize: '12px', color: 'var(--c-475569)' }}>Ninguno</span>}
      </div>
    </div>
  );

  return (
    <div style={{ border: `2px solid ${color}`, borderRadius: '14px', padding: '18px', backgroundColor: `color-mix(in srgb, ${color} 5%, transparent)`, display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '16px' }}>
        <div>
          <div style={{ fontSize: '24px', fontWeight: 'bold', color }}>{TITULO_LECTURA[r.Lectura] || r.Lectura}</div>
          <div style={{ fontSize: '13px', color: 'var(--c-cbd5e1)', marginTop: '4px', maxWidth: '720px', lineHeight: 1.5 }}>{solidez}</div>
          {avisoIncompleta(r.n_pendiente) && (
            <div style={{ fontSize: '13px', fontWeight: 'bold', color: 'var(--c-fbbf24)', marginTop: '6px', maxWidth: '720px', lineHeight: 1.5 }}>
              ⚠️ {avisoIncompleta(r.n_pendiente)}
            </div>
          )}
          {r.Sensible_al_peso === 'sí' && (
            <div style={{ fontSize: '12px', color: 'var(--c-fbbf24)', marginTop: '4px' }}>
              Si cada gen pesa según cuánto cambia su expresión (log2FC), la lectura cambia: conviene revisarla.
            </div>
          )}
        </div>
        {/* Escala del NPS de −1 a +1 con las tres zonas de lectura */}
        <div style={{ width: '320px', maxWidth: '100%' }}>
          <div style={{ position: 'relative', height: '14px', borderRadius: '7px', overflow: 'hidden', display: 'flex' }}>
            <div style={{ width: pct(-UMBRAL_NPS), backgroundColor: 'rgba(248, 113, 113, 0.45)' }} />
            <div style={{ flex: 1, backgroundColor: 'rgba(251, 191, 36, 0.25)' }} />
            <div style={{ width: pct(-UMBRAL_NPS), backgroundColor: 'rgba(52, 211, 153, 0.45)' }} />
            {nps !== null && (
              <div style={{ position: 'absolute', left: `calc(${pct(nps)} - 2px)`, top: 0, bottom: 0, width: '4px', backgroundColor: 'var(--c-f8fafc)' }} />
            )}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: 'var(--c-94a3b8)', marginTop: '4px' }}>
            <span>−1 inhibida</span><span>mixta</span><span>activada +1</span>
          </div>
          <div style={{ textAlign: 'center', fontSize: '12px', color: 'var(--c-e2e8f0)', marginTop: '2px' }}>NPS {formatoNPS(nps)}</div>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
        {columna('Empujan hacia activada', activan, 'var(--c-34d399)')}
        {columna('Empujan hacia inhibida', inhiben, 'var(--c-f87171)')}
        {columna('No cuentan', noCuentan, 'var(--c-64748b)')}
      </div>
      <div style={{ fontSize: '11px', color: 'var(--c-94a3b8)' }}>
        ▲ sobreexpresado · ▼ infraexpresado en {estudio.celula} · <span style={{ color: 'var(--c-38bdf8)' }}>GO</span> evidencia directa de Gene Ontology · artículos: lo decidió el LLM leyendo PubMed ·{' '}
        <span style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', backgroundColor: 'var(--c-fbbf24)' }} /> evidencia débil. Pulsa un gen para ver su detalle.
      </div>
    </div>
  );
};

// Nota del LLM al terminar una ruta: qué proveedor dejó de responder y que respondió el respaldo. Si alguna pregunta
// se quedó sin respuesta, el puente da aviso_llm, que se enseña aparte (src/faltaLLM.ts).
const avisoLLM = (llm: Resultado['llm']): { texto: string; grave: boolean } | null => {
  const detalle = Object.entries(llm.agotados || {})
    .map(([p, m]) => `${NOMBRE_PROVEEDOR[p] || p}: ${MOTIVO_AGOTADO[m] || m}`)
    .join('; ');
  return detalle ? { texto: ` (${detalle}; respondió el respaldo).`, grave: false } : null;
};

export default function App() {
  const [backendOnline, setBackendOnline] = useState<boolean>(false);
  const [estudio, setEstudio] = useState<Estudio>(ESTUDIO_NK);
  // Versión 2 (#52): célula elegida y tabla de log2FC subida; congelados mientras VERSION_2 sea false
  const [celulaElegida, setCelulaElegida] = useState<string>('');
  const [log2fcSubido, setLog2fcSubido] = useState<{ nombre: string; valores: Record<string, number> } | null>(null);
  const [tema, setTema] = useState<'oscuro' | 'claro'>(() => {
    try {
      return localStorage.getItem('tema') === 'claro' ? 'claro' : 'oscuro';
    } catch {
      return 'oscuro';
    }
  });

  // Los colores son variables CSS (index.css): el tema solo cambia el atributo de la página
  useEffect(() => {
    document.documentElement.dataset.tema = tema;
    try {
      localStorage.setItem('tema', tema);
    } catch {
      // sin almacenamiento local (p. ej. navegación privada): el tema dura lo que la pestaña
    }
  }, [tema]);

  const [excelUp, setExcelUp] = useState<ExcelLista | null>(null);
  const [excelDown, setExcelDown] = useState<ExcelLista | null>(null);
  const [search, setSearch] = useState('');
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);

  const [isRunning, setIsRunning] = useState(false);
  const [currentStep, setCurrentStep] = useState<number>(0);
  const [descarga, setDescarga] = useState<Descarga | null>(null); // avance real de lo que tarda (Fase 1 y 2)
  const [fase1Final, setFase1Final] = useState(false); // la Fase 1 está en su última etapa larga
  const [inicioFase, setInicioFase] = useState<number>(0); // ms en que el puente informó de la fase en curso
  const faseActual = useRef<number>(0);
  const [inicioRuta, setInicioRuta] = useState<number>(0); // ms del arranque, para el contador de Progreso
  // tokens: el aviso lleva un botón que abre ⚙ → token-api
  const [feedback, setFeedback] = useState<{ type: 'info' | 'ok' | 'err'; msg: string; tokens?: boolean } | null>(null);
  const [panelTokens, setPanelTokens] = useState(false);
  const cerrarTokens = useCallback(() => setPanelTokens(false), []);
  const [panelCaducidad, setPanelCaducidad] = useState(false);
  const cerrarCaducidad = useCallback(() => setPanelCaducidad(false), []);
  const [avisoClaves, setAvisoClaves] = useState(false);
  const cerrarAvisoClaves = useCallback(() => setAvisoClaves(false), []);
  const comprobadoAlAbrir = useRef(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [criterio, setCriterio] = useState<Record<string, Criterio>>({});
  const [conCriterio, setConCriterio] = useState<ResultadoCriterio | null>(null);
  const [calculandoCriterio, setCalculandoCriterio] = useState(false);
  const [errorCriterio, setErrorCriterio] = useState<string | null>(null);
  const peticionCriterio = useRef(0);
  const inicioRef = useRef<number>(0);

  useEffect(() => {
    const check = async () => {
      try {
        const res = await fetch(`${API_URL}/salud`);
        setBackendOnline(res.ok);
      } catch {
        setBackendOnline(false);
      }
    };
    check();
    const id = setInterval(check, 5000);
    return () => clearInterval(id);
  }, []);

  // La interfaz sigue una ruta que ya está ejecutando el puente: su barra de progreso y, al acabar, su resultado
  const engancharse = useCallback((en: RutaEnMarcha, msg: string) => {
    const inicio = en.inicioMs ?? Date.now();
    inicioRef.current = inicio;
    faseActual.current = en.fase;
    setInicioFase(Date.now());
    setInicioRuta(inicio);
    setDescarga(null);
    setResultado(null);
    setCriterio({});
    setCurrentStep(en.fase);
    setIsRunning(true);
    setFeedback({ type: 'info', msg });
  }, []);

  // Al abrirse, en cuanto responde el puente: si ya hay una ruta en marcha (la ventana se recargó o el programa se
  // abrió otra vez), la interfaz se engancha a ella; y si no hay ninguna clave del LLM, avisa (src/arranque.ts)
  useEffect(() => {
    if (!backendOnline || comprobadoAlAbrir.current) return;
    comprobadoAlAbrir.current = true;
    (async () => {
      try {
        const en = rutaEnMarcha(await (await fetch(`${API_URL}/estado`)).json());
        if (en) engancharse(en, `Ejecutando ${en.goId}${en.descripcion ? ` (${en.descripcion})` : ''}: Fases 1 → 2 → 3...`);
      } catch {
        // sin respuesta: la interfaz empieza como siempre
      }
      try {
        const d = await (await fetch(`${API_URL}/claves`)).json();
        if (faltanClavesLLM(d?.proveedores)) setAvisoClaves(true);
      } catch {
        // sin respuesta: no se avisa
      }
    })();
  }, [backendOnline, engancharse]);

  // El estudio (tipo celular y tejido) lo da el puente; sin puente se queda el de CIMUS
  useEffect(() => {
    if (!backendOnline) return;
    fetch(`${API_URL}/estudio`)
      .then((res) => (res.ok ? res.json() : null))
      .then((d) => setEstudio(leerEstudio(d)))
      .catch(() => setEstudio(ESTUDIO_NK));
  }, [backendOnline]);

  // Mientras se ejecuta, se consulta al puente qué fase va por
  useEffect(() => {
    if (!isRunning) return;
    const id = setInterval(async () => {
      try {
        const d = await (await fetch(`${API_URL}/estado`)).json();
        setDescarga(d.estado === 'ejecutando' ? d.descarga ?? null : null);
        setFase1Final(d.estado === 'ejecutando' && d.fase1_final === true);
        if (d.estado === 'ejecutando') {
          if (d.fase !== faseActual.current) {
            faseActual.current = d.fase;
            setInicioFase(Date.now());
          }
          setCurrentStep(d.fase);
        } else if (d.estado === 'terminado') {
          const r: Resultado = d.resultado;
          setResultado(r);
          setAbierto(null);
          setCriterio({});
          setCurrentStep(4);
          setIsRunning(false);
          const aviso = avisoLLM(r.llm);
          if (r.aviso_llm) {
            setFeedback({ type: 'err', msg: r.aviso_llm, tokens: true });
            return;
          }
          setFeedback({
            type: aviso?.grave ? 'err' : 'ok',
            msg: `${d.GO_ID} ejecutada en ${r.tiempos.fase1 + r.tiempos.fase2 + r.tiempos.fase3} s.${aviso?.texto || ''}`,
            tokens: aviso?.grave,
          });
        } else if (d.estado === 'error') {
          setIsRunning(false);
          setCurrentStep(0);
          const aviso = avisoDeError(d);
          setFeedback({ type: 'err', msg: aviso.msg, tokens: aviso.tokens });
        }
      } catch {
        // el puente puede tardar en responder mientras trabaja: se reintenta en el siguiente ciclo
      }
    }, 1500);
    return () => clearInterval(id);
  }, [isRunning]);

  // Las rutas salen de los Excels subidos, juntadas por GO_ID
  const rutas = useMemo(() => {
    const base: Record<string, Ruta> = {};
    ([['Genes_up', excelUp], ['Genes_down', excelDown]] as const).forEach(([campo, excel]) => {
      excel?.filas.forEach((f) => {
        base[f.GO_ID] = base[f.GO_ID] || { GO_ID: f.GO_ID, Descripcion: f.Descripcion, Genes_up: '', Genes_down: '' };
        base[f.GO_ID][campo] = f.geneID;
      });
    });
    return Object.values(base).sort((a, b) => a.GO_ID.localeCompare(b.GO_ID));
  }, [excelUp, excelDown]);

  const filtradas = useMemo(() => {
    const q = search.toLowerCase();
    return rutas.filter(
      (r) =>
        r.GO_ID.toLowerCase().includes(q) ||
        r.Descripcion.toLowerCase().includes(q) ||
        `${r.Genes_up}/${r.Genes_down}`.toLowerCase().includes(q)
    );
  }, [rutas, search]);

  const rutaSel = useMemo(() => rutas.find((r) => r.GO_ID === seleccion) || null, [rutas, seleccion]);

  const rutaRes = resultado?.rutas[0];
  const paresRes = useMemo(
    () => (resultado ? resultado.pares.filter((p) => p.GO_ID === rutaRes?.GO_ID) : []),
    [resultado, rutaRes]
  );

  // Resultado con el criterio de la persona experta (si no ha cambiado nada, el automático tal cual)
  const cambios = Object.keys(criterio);
  const paresVista = useMemo(() => aplicarCriterio(paresRes, criterio), [paresRes, criterio]);
  const rutaVista = useMemo(
    () => (rutaRes && Object.keys(criterio).length ? recalcularRuta(rutaRes, paresVista) : rutaRes),
    [rutaRes, paresVista, criterio]
  );
  const automatico = useMemo(() => Object.fromEntries(paresRes.map((g) => [g.Gen, g])), [paresRes]);

  // Con cambios en «Tu criterio», el puente recalcula la Fase 3 de la ruta (sin llamar al LLM): de ahí salen el Excel
  // de la Fase 3 que se descarga y la fila del Excel de resultados. Solo vale la respuesta a la última petición.
  useEffect(() => {
    const id = ++peticionCriterio.current;
    const sinCambios = !rutaRes || Object.keys(criterio).length === 0;
    (async () => {
      setConCriterio(null);
      setErrorCriterio(null);
      setCalculandoCriterio(!sinCambios);
      if (sinCambios) return;
      try {
        const res = await fetch(`${API_URL}/criterio`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ GO_ID: rutaRes.GO_ID, criterio }),
        });
        const d = await res.json();
        if (!res.ok || !d.ok) throw new Error(d.error || 'El puente no pudo recalcular la ruta');
        if (id === peticionCriterio.current) setConCriterio(d);
      } catch (err) {
        if (id === peticionCriterio.current) setErrorCriterio(mensaje(err));
      } finally {
        if (id === peticionCriterio.current) setCalculandoCriterio(false);
      }
    })();
  }, [rutaRes, criterio]);
  const paraExcel = cambios.length ? conCriterio : resultado;

  const NOMBRE_LISTA = { up: 'rutas sobreexpresadas (upregulated)', down: 'rutas infraexpresadas (downregulated)' };

  // Excel de una de las dos listas (ID, Description, geneID). Sustituye por completo al anterior de esa lista.
  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>, lista: 'up' | 'down') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const XLSX = await loadXLSX();
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
      if (!rows.length || !('ID' in rows[0]) || !('Description' in rows[0]) || !('geneID' in rows[0])) {
        throw new Error('El Excel debe contener las columnas obligatorias: ID, Description y geneID.');
      }
      const filas = rows
        .map((r) => ({ GO_ID: String(r.ID || '').trim(), Descripcion: String(r.Description || '').trim(), geneID: String(r.geneID || '').trim() }))
        .filter((f) => f.GO_ID && f.geneID);
      const anterior = lista === 'up' ? excelUp : excelDown;
      (lista === 'up' ? setExcelUp : setExcelDown)({ nombre: file.name, filas });
      setSeleccion(null);
      setFeedback({
        type: 'ok',
        msg: `${filas.length} ${NOMBRE_LISTA[lista]} leídas de ${file.name}${anterior ? ` (sustituye a ${anterior.nombre})` : ''}. Elige una ruta y ejecútala.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: mensaje(err) });
    }
  };

  // Versión 2: tabla de log2FC para la próxima ejecución (Gen y log2FC, o la de DESeq2 tal cual)
  const handleLog2fcUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !VERSION_2) return;
    try {
      const XLSX = await loadXLSX();
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const valores = leerTablaLog2fc(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]));
      setLog2fcSubido({ nombre: file.name, valores });
      setFeedback({ type: 'ok', msg: `log2FC de ${Object.keys(valores).length} genes leído de ${file.name}.` });
    } catch (err) {
      setFeedback({ type: 'err', msg: mensaje(err) });
    }
  };

  const quitarExcel = (lista: 'up' | 'down') => {
    const excel = lista === 'up' ? excelUp : excelDown;
    (lista === 'up' ? setExcelUp : setExcelDown)(null);
    setSeleccion(null);
    if (excel) setFeedback({ type: 'info', msg: `Quitado ${excel.nombre} (${NOMBRE_LISTA[lista]}).` });
  };

  const ejecutarRuta = async () => {
    setConfirmando(false);
    if (!rutaSel) return;
    if (!backendOnline) {
      setFeedback({ type: 'err', msg: 'El motor Python local no está conectado. Ejecuta "python fase4_frontend/api_puente.py" desde codigo/.' });
      return;
    }
    try {
      const res = await fetch(`${API_URL}/ejecutar-ruta`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...rutaSel, ...extrasVersion2(VERSION_2, celulaElegida, log2fcSubido?.valores ?? null) }),
      });
      const d = await res.json();
      if (res.status === 409) {
        // ya hay una ruta en marcha (lanzada desde otra ventana): en vez del error, se sigue esa
        const en = rutaEnMarcha(await (await fetch(`${API_URL}/estado`)).json());
        if (en) {
          engancharse(en, mensajeEnganche(en));
          return;
        }
      }
      if (!res.ok || !d.ok) throw new Error(d.error || 'No se pudo lanzar la ejecución');
      inicioRef.current = Date.now();
      faseActual.current = 1;
      setInicioFase(inicioRef.current);
      setInicioRuta(inicioRef.current);
      setDescarga(null);
      setResultado(null);
      setCriterio({});
      setCurrentStep(1);
      setIsRunning(true);
      setFeedback({ type: 'info', msg: `Ejecutando ${rutaSel.GO_ID} (${rutaSel.Descripcion}): Fases 1 → 2 → 3...` });
    } catch (err) {
      setFeedback({ type: 'err', msg: mensaje(err) });
    }
  };

  const botonSubir: React.CSSProperties = { padding: '6px 12px', borderRadius: '8px', border: '1px solid var(--c-334155)', backgroundColor: 'var(--c-1e293b)', color: 'var(--c-f8fafc)', fontSize: '12px', fontWeight: 500, cursor: isRunning ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '6px', opacity: isRunning ? 0.5 : 1 };

  // Hueco de una lista: sin Excel, el botón para subirlo; con Excel, su nombre, «Cambiar» y «Quitar»
  const huecoExcel = (lista: 'up' | 'down') => {
    const excel = lista === 'up' ? excelUp : excelDown;
    const color = lista === 'up' ? 'var(--c-6ee7b7)' : 'var(--c-fda4af)';
    const entrada = (
      <input type="file" accept=".xlsx,.xls,.csv" disabled={isRunning} onChange={(e) => handleExcelUpload(e, lista)} style={{ display: 'none' }} />
    );
    return (
      <div style={{ flex: '1 1 340px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', padding: '10px 12px', borderRadius: '10px', border: `1px solid ${excel ? color : 'var(--c-334155)'}`, backgroundColor: 'var(--c-020617)' }}>
        <span style={{ fontSize: '12px', fontWeight: 'bold', color, minWidth: '230px' }}>
          {lista === 'up' ? '▲ Rutas sobreexpresadas (upregulated)' : '▼ Rutas infraexpresadas (downregulated)'}
        </span>
        {excel ? (
          <>
            <span style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '12px', color: 'var(--c-e2e8f0)', flex: 1, minWidth: 0 }} title={excel.nombre}>
              <FileSpreadsheet size={14} color={color} />
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{excel.nombre}</span>
              <span style={{ color: 'var(--c-64748b)', whiteSpace: 'nowrap' }}>· {excel.filas.length} rutas</span>
            </span>
            <label style={botonSubir} title="Subir otro Excel en lugar de este">
              {entrada}
              <UploadCloud size={14} color={color} />
              <span>Cambiar</span>
            </label>
            <button disabled={isRunning} onClick={() => quitarExcel(lista)} style={{ ...botonSubir, color: 'var(--c-fda4af)' }} title="Quitar este Excel">
              <X size={14} />
              <span>Quitar</span>
            </button>
          </>
        ) : (
          <label style={botonSubir}>
            {entrada}
            <UploadCloud size={14} color={color} />
            <span>Subir Excel</span>
          </label>
        )}
      </div>
    );
  };

  // Explicación del NPS con los números de la ruta
  const explicacionNPS = (r: PathwayResult) => {
    const conSigno = r.n_activan + r.n_inhiben;
    if (conSigno < MIN_PARES_CON_SIGNO || r.Cobertura < MIN_COBERTURA) {
      return `Solo ${conSigno} genes tienen signo (cobertura ${(r.Cobertura * 100).toFixed(0)} %): hacen falta al menos ${MIN_PARES_CON_SIGNO} y una cobertura del ${MIN_COBERTURA * 100} % para leer la ruta.`;
    }
    const regla = r.Lectura === 'activada' ? `≥ +${UMBRAL_NPS}` : r.Lectura === 'inhibida' ? `≤ −${UMBRAL_NPS}` : `entre −${UMBRAL_NPS} y +${UMBRAL_NPS}`;
    return `NPS = (${r.n_activan} − ${r.n_inhiben}) / ${conSigno} = ${formatoNPS(r.NPS)}, ${regla} → ${r.Lectura}.`;
  };

  return (
    <EstudioContexto.Provider value={estudio}>
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--c-020617)', color: 'var(--c-f8fafc)', display: 'flex', flexDirection: 'column', fontFamily: 'system-ui, -apple-system, sans-serif' }}>

      {/* HEADER */}
      <header style={{ borderBottom: '1px solid var(--c-1e293b)', backgroundColor: 'var(--c-0f172a)', padding: '14px 24px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Logo size={40} />
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '16px', fontWeight: 'bold' }}>PathwayPulse</span>
              <span style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '999px', backgroundColor: 'rgba(20, 184, 166, 0.12)', color: 'var(--c-5eead4)', border: '1px solid rgba(20, 184, 166, 0.25)' }}>
                {etiquetaEstudio(estudio)}
              </span>
              <span style={{
                fontSize: '10px',
                padding: '2px 8px',
                borderRadius: '999px',
                backgroundColor: backendOnline ? 'rgba(16, 185, 129, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                color: backendOnline ? 'var(--c-6ee7b7)' : 'var(--c-fbbf24)',
                border: `1px solid ${backendOnline ? 'var(--c-059669)' : 'var(--c-b45309)'}`
              }}>
                {backendOnline ? '● Motor Python conectado' : '○ Motor Python desconectado (ejecuta api_puente.py)'}
              </span>
            </div>
            <p style={{ margin: 0, fontSize: '12px', color: 'var(--c-94a3b8)' }}>
              Reinterpretación funcional de rutas biológicas scRNA-seq mediante Gene Ontology y LLMs verificados
            </p>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginLeft: 'auto' }}>
          <button
            onClick={() => setTema(tema === 'oscuro' ? 'claro' : 'oscuro')}
            title={tema === 'oscuro' ? 'Cambiar a fondo blanco' : 'Cambiar a fondo oscuro'}
            style={{ padding: '7px 12px', borderRadius: '8px', border: '1px solid var(--c-334155)', backgroundColor: 'var(--c-1e293b)', color: 'var(--c-f8fafc)', fontSize: '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            {tema === 'oscuro' ? <Sun size={15} /> : <Moon size={15} />}
            <span>{tema === 'oscuro' ? 'Fondo blanco' : 'Fondo oscuro'}</span>
          </button>
          <MenuAjustes onTokenApi={() => setPanelTokens(true)} onCaducidad={() => setPanelCaducidad(true)} />
        </div>
      </header>

      {panelTokens && <PanelTokens api={API_URL} onCerrar={cerrarTokens} />}
      {panelCaducidad && <PanelCaducidad api={API_URL} onCerrar={cerrarCaducidad} />}
      {avisoClaves && !panelTokens && (
        <AvisoClaves
          onCerrar={cerrarAvisoClaves}
          onAnadir={() => {
            setAvisoClaves(false);
            setPanelTokens(true);
          }}
        />
      )}

      {/* FEEDBACK */}
      {feedback && (
        <div style={{
          backgroundColor: feedback.type === 'err' ? 'rgba(225, 29, 72, 0.15)' : 'rgba(20, 184, 166, 0.12)',
          borderBottom: `1px solid ${feedback.type === 'err' ? 'var(--c-be123c)' : 'var(--c-0f766e)'}`,
          padding: '8px 24px',
          fontSize: '12px',
          color: feedback.type === 'err' ? 'var(--c-fda4af)' : 'var(--c-5eead4)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Info size={15} />
            <span>{feedback.msg}</span>
            {feedback.tokens && (
              <button onClick={() => setPanelTokens(true)} style={{ padding: '3px 10px', borderRadius: '7px', border: '1px solid currentColor', background: 'none', color: 'inherit', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold', whiteSpace: 'nowrap' }}>
                Añadir token
              </button>
            )}
          </div>
          <button onClick={() => setFeedback(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: '11px' }}>Cerrar</button>
        </div>
      )}

      <main style={{ flex: 1, padding: '24px', maxWidth: '1720px', width: '100%', margin: '0 auto', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: '24px' }}>

        {/* PASO 1: ELEGIR UNA RUTA */}
        <section style={{ backgroundColor: 'var(--c-0f172a)', border: '1px solid var(--c-1e293b)', borderRadius: '16px', padding: '20px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '16px', marginBottom: '16px' }}>
            <div>
              <h2 style={{ margin: '0 0 4px 0', fontSize: '15px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <FileSpreadsheet size={18} color="var(--c-2dd4bf)" />
                <span>Elige la ruta que quieres ejecutar</span>
              </h2>
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--c-94a3b8)' }}>
                Sube un Excel de rutas sobreexpresadas, uno de infraexpresadas o los dos (columnas ID, Description y geneID). Marca una ruta y confirma: se ejecutan seguidas las Fases 1, 2 y 3 con sus genes de las dos listas.
              </p>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
              <button
                disabled={isRunning || !rutaSel}
                onClick={() => setConfirmando(true)}
                style={{
                  padding: '8px 18px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: isRunning || !rutaSel ? 'var(--c-0f766e)' : 'var(--c-14b8a6)',
                  color: 'var(--c-020617)',
                  fontWeight: 'bold',
                  fontSize: '12px',
                  cursor: isRunning || !rutaSel ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                {isRunning ? <Girador size={16} color="var(--c-020617)" /> : <Play size={16} />}
                <span>{isRunning ? 'Ejecutando...' : rutaSel ? `Ejecutar ${rutaSel.GO_ID}` : 'Elige una ruta'}</span>
              </button>
            </div>
          </div>

          {/* UN EXCEL POR LISTA */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '16px' }}>
            {huecoExcel('up')}
            {huecoExcel('down')}
          </div>

          {/* VERSIÓN 2 (#52): célula y tabla de log2FC de la ejecución. Se ven congelados mientras VERSION_2 sea false */}
          <div
            title={VERSION_2 ? undefined : 'Preparado para la versión 2: de momento se usa el estudio configurado'}
            style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px', marginBottom: '16px', padding: '10px 12px', borderRadius: '10px', border: '1px dashed var(--c-334155)', backgroundColor: 'var(--c-020617)', opacity: VERSION_2 ? 1 : 0.6 }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', padding: '2px 8px', borderRadius: '999px', border: '1px solid var(--c-334155)', color: 'var(--c-94a3b8)' }}>
              {!VERSION_2 && <Lock size={12} />}
              Versión 2
            </span>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: 'var(--c-cbd5e1)' }}>
              Tipo celular
              <select
                disabled={!VERSION_2 || isRunning}
                value={celulaElegida || estudio.cl_celula}
                onChange={(e) => setCelulaElegida(e.target.value === estudio.cl_celula ? '' : e.target.value)}
                style={{ padding: '5px 8px', borderRadius: '8px', border: '1px solid var(--c-334155)', backgroundColor: 'var(--c-1e293b)', color: 'var(--c-f8fafc)', fontSize: '12px', cursor: VERSION_2 ? 'pointer' : 'not-allowed' }}
              >
                {(estudio.celulas_disponibles?.length ? estudio.celulas_disponibles : [{ cl_celula: estudio.cl_celula, celula: estudio.celula }]).map((c) => (
                  <option key={c.cl_celula} value={c.cl_celula}>{c.celula} ({c.cl_celula})</option>
                ))}
              </select>
            </label>
            <label style={{ ...botonSubir, cursor: VERSION_2 && !isRunning ? 'pointer' : 'not-allowed' }}>
              <input type="file" accept=".xlsx,.xls,.csv" disabled={!VERSION_2 || isRunning} onChange={handleLog2fcUpload} style={{ display: 'none' }} />
              <UploadCloud size={14} />
              <span>{log2fcSubido ? `log2FC: ${log2fcSubido.nombre}` : 'Subir tabla de log2FC'}</span>
            </label>
            {log2fcSubido && VERSION_2 && (
              <button disabled={isRunning} onClick={() => setLog2fcSubido(null)} style={{ ...botonSubir, color: 'var(--c-fda4af)' }} title="Quitar la tabla de log2FC">
                <X size={14} />
              </button>
            )}
            <span style={{ fontSize: '11px', color: 'var(--c-64748b)', flex: '1 1 260px' }}>
              {VERSION_2
                ? 'La célula y la tabla valen solo para la ruta que ejecutes. Sin tabla, se usa la del estudio.'
                : `Congelado hasta la versión 2: se usa ${estudio.celula} y la tabla de log2FC del estudio.`}
            </span>
          </div>

          {/* PROGRESO: rueda, barra con el porcentaje (estimado dentro de cada fase) y contador de tiempo; debajo, las tres fases */}
          {(isRunning || currentStep > 0) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginBottom: '16px', backgroundColor: 'var(--c-020617)', padding: '14px', borderRadius: '10px', border: '1px solid var(--c-1e293b)' }}>
            <Progreso
              fase={currentStep}
              corriendo={isRunning}
              inicio={inicioRuta}
              inicioFase={inicioFase}
              nombreFase={PASOS.find((s) => s.step === currentStep)?.title.split('· ')[1] || ''}
              totalFinal={resultado ? resultado.tiempos.fase1 + resultado.tiempos.fase2 + resultado.tiempos.fase3 : null}
              estimacion={isRunning ? lineaEstimacion(currentStep, descarga, fase1Final) : null}
            />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
              {PASOS.map((s) => {
                const done = currentStep > s.step;
                const active = currentStep === s.step;
                return (
                  <div key={s.step} style={{ display: 'flex', alignItems: 'center', gap: '10px', opacity: currentStep >= s.step ? 1 : 0.4 }}>
                    {done ? <CheckCircle2 size={18} color="var(--c-34d399)" /> : active ? <Girador size={18} /> : <div style={{ width: '18px', height: '18px', borderRadius: '50%', border: '2px solid var(--c-475569)', flexShrink: 0 }} />}
                    <div>
                      <div style={{ fontSize: '12px', fontWeight: 'bold', color: done ? 'var(--c-6ee7b7)' : active ? 'var(--c-2dd4bf)' : 'var(--c-cbd5e1)' }}>
                        {s.title}
                        {done && resultado && <span style={{ fontWeight: 'normal', color: 'var(--c-64748b)' }}> · {resultado.tiempos[`fase${s.step}` as 'fase1' | 'fase2' | 'fase3']} s</span>}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--c-64748b)' }}>{s.desc}</div>
                    </div>
                  </div>
                );
              })}
            </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '12px' }}>
            <div style={{ position: 'relative', flex: 1, maxWidth: '420px' }}>
              <Search size={14} color="var(--c-64748b)" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                type="text"
                placeholder="Filtrar por GO_ID, nombre o gen..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ width: '100%', padding: '6px 10px 6px 30px', fontSize: '12px', borderRadius: '8px', backgroundColor: 'var(--c-020617)', border: '1px solid var(--c-1e293b)', color: 'var(--c-f8fafc)', boxSizing: 'border-box' }}
              />
            </div>
            <span style={{ fontSize: '12px', color: 'var(--c-94a3b8)' }}>
              {filtradas.length} de {rutas.length} rutas{rutaSel && <> · elegida: <strong style={{ color: 'var(--c-2dd4bf)' }}>{rutaSel.GO_ID}</strong></>}
            </span>
          </div>

          <div style={{ maxHeight: '260px', overflowY: 'auto', border: '1px solid var(--c-1e293b)', borderRadius: '10px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', textAlign: 'left' }}>
              <thead style={{ backgroundColor: 'var(--c-020617)', position: 'sticky', top: 0 }}>
                <tr style={{ borderBottom: '1px solid var(--c-1e293b)', color: 'var(--c-94a3b8)' }}>
                  <th style={{ padding: '8px 10px', width: '36px' }}></th>
                  <th style={{ padding: '8px 10px' }}>GO_ID</th>
                  <th style={{ padding: '8px 10px' }}>Descripción</th>
                  <th style={{ padding: '8px 10px' }}>Genes sobreexpresados (up)</th>
                  <th style={{ padding: '8px 10px' }}>Genes infraexpresados (down)</th>
                </tr>
              </thead>
              <tbody>
                {rutas.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ padding: '14px', color: 'var(--c-64748b)', textAlign: 'center' }}>
                      Sube el Excel de rutas sobreexpresadas, el de infraexpresadas o los dos para ver aquí sus rutas.
                    </td>
                  </tr>
                )}
                {filtradas.map((r) => {
                  const sel = r.GO_ID === seleccion;
                  return (
                    <tr
                      key={r.GO_ID}
                      onClick={() => !isRunning && setSeleccion(sel ? null : r.GO_ID)}
                      style={{ borderBottom: '1px solid rgba(30, 41, 59, 0.5)', backgroundColor: sel ? 'rgba(20, 184, 166, 0.08)' : 'transparent', cursor: isRunning ? 'default' : 'pointer' }}
                    >
                      <td style={{ padding: '8px 10px', textAlign: 'center' }}>{sel ? <CheckCircle2 size={15} color="var(--c-2dd4bf)" /> : <Circle size={15} color="var(--c-475569)" />}</td>
                      <td style={{ padding: '8px 10px', fontFamily: 'monospace', fontWeight: 'bold', color: 'var(--c-2dd4bf)' }}>{r.GO_ID}</td>
                      <td style={{ padding: '8px 10px', color: 'var(--c-f1f5f9)' }}>{r.Descripcion}</td>
                      {[r.Genes_up, r.Genes_down].map((g, i) => (
                        <td key={i} className="lista-genes" style={{ padding: '8px 10px', fontFamily: 'monospace', fontSize: '12px', color: i === 0 ? 'var(--c-6ee7b7)' : 'var(--c-fda4af)', maxWidth: '300px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={g}>
                          {g ? <><strong>({genes(g).length})</strong> {g}</> : <span style={{ color: 'var(--c-475569)' }}>—</span>}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* EXCEL DE RESULTADOS: ACUMULA LAS RUTAS EJECUTADAS */}
        <ExcelResultados resultado={paraExcel} />

        {/* RESULTADO DE LA RUTA: UNA TARJETA POR FASE Y EL DESGLOSE POR GEN */}
        <section style={{ backgroundColor: 'var(--c-0f172a)', border: '1px solid var(--c-1e293b)', borderRadius: '16px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {!rutaRes || !resultado ? (
            <div style={{ color: 'var(--c-64748b)', fontSize: '13px', padding: '20px', textAlign: 'center' }}>
              {isRunning ? 'Ejecutando la ruta: el resultado aparecerá aquí al terminar la Fase 3.' : 'Aún no se ha ejecutado ninguna ruta.'}
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                <div>
                  <span style={{ fontFamily: 'monospace', fontSize: '12px', color: 'var(--c-2dd4bf)', fontWeight: 'bold' }}>{rutaRes.GO_ID}</span>
                  <h3 style={{ margin: '2px 0 0 0', fontSize: '16px', fontWeight: 'bold' }}>Resultado · {rutaRes.Ruta_Nombre}</h3>
                </div>
                <button
                  onClick={() => {
                    const excel = cambios.length && conCriterio ? conCriterio : resultado;
                    descargarBase64Excel(excel.excel_b64, excel.nombre_excel);
                  }}
                  disabled={calculandoCriterio}
                  style={{ padding: '6px 12px', fontSize: '11px', borderRadius: '6px', border: 'none', backgroundColor: 'var(--c-14b8a6)', color: 'var(--c-020617)', fontWeight: 'bold', cursor: calculandoCriterio ? 'wait' : 'pointer', opacity: calculandoCriterio ? 0.6 : 1, display: 'flex', alignItems: 'center', gap: '5px' }}
                >
                  <Download size={13} />
                  <span>
                    Descargar Excel de la Fase 3
                    {cambios.length > 0 && (calculandoCriterio ? ' (recalculando con tus cambios…)' : conCriterio ? ' (con tus cambios)' : ' (automático, sin tus cambios)')}
                  </span>
                </button>
              </div>

              {cambios.length > 0 && (
                <div style={{ border: '1px dashed var(--c-fbbf24)', borderRadius: '10px', padding: '10px 14px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px', fontSize: '13px', color: 'var(--c-cbd5e1)', lineHeight: 1.5 }}>
                  <span>
                    ✎ Has cambiado a mano {cambios.length === 1 ? '1 gen' : `${cambios.length} genes`} ({cambios.join(', ')}). Resultado automático:{' '}
                    <strong style={{ color: colorLectura(rutaRes.Lectura) }}>{rutaRes.Lectura} (NPS {formatoNPS(rutaRes.NPS)})</strong>; con tus cambios:{' '}
                    <strong style={{ color: colorLectura((rutaVista || rutaRes).Lectura) }}>{(rutaVista || rutaRes).Lectura} (NPS {formatoNPS((rutaVista || rutaRes).NPS)})</strong>.
                    {errorCriterio ? (
                      <span style={{ color: 'var(--c-fda4af)' }}> No se pudieron pasar a los Excels: {errorCriterio}.</span>
                    ) : (
                      ' Pasan al Excel de la Fase 3 y al de resultados, que guardan también el resultado automático. Una nueva ejecución vuelve al resultado automático.'
                    )}
                  </span>
                  <button onClick={() => setCriterio({})} style={{ padding: '6px 12px', fontSize: '12px', borderRadius: '6px', border: '1px solid var(--c-334155)', backgroundColor: 'var(--c-1e293b)', color: 'var(--c-f8fafc)', cursor: 'pointer' }}>
                    Deshacer mis cambios
                  </button>
                </div>
              )}

              <Veredicto
                r={rutaVista || rutaRes}
                pares={paresVista}
                onGen={(gen) => {
                  setAbierto(gen);
                  setTimeout(() => document.getElementById(`gen-${gen}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
                }}
              />

              <div style={{ fontSize: '13px', fontWeight: 'bold', color: 'var(--c-cbd5e1)' }}>Cómo se llegó a este resultado</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '12px' }}>
                <div style={tarjeta}>
                  <span style={tituloTarjeta}>Fase 1 · Qué se encontró</span>
                  <span style={lineaTarjeta}>{resultado.resumen.fase1.genes} genes en la ruta.</span>
                  <span style={lineaTarjeta}>
                    {resultado.resumen.fase1.signo_GO} con signo directo de Gene Ontology
                    {resultado.resumen.fase1.inmunoglobulinas > 0 && <>, {resultado.resumen.fase1.inmunoglobulinas} inmunoglobulina{resultado.resumen.fase1.inmunoglobulinas > 1 ? 's' : ''} (neutras)</>}.
                  </span>
                  <span style={lineaTarjeta}>
                    {resultado.resumen.fase1.articulos} artículos de PubMed para {resultado.resumen.fase1.genes_con_articulos} genes
                    {resultado.resumen.fase1.sin_articulos > 0 && <>; {resultado.resumen.fase1.sin_articulos} sin ningún artículo</>}.
                  </span>
                  <span style={notaTarjeta}>Tiempo de la fase: {resultado.tiempos.fase1} s.</span>
                </div>

                <div style={tarjeta}>
                  <span style={tituloTarjeta}>Fase 2 · Qué dicen los artículos</span>
                  <span style={lineaTarjeta}>
                    El LLM leyó {resultado.resumen.fase2.articulos_leidos} artículos: {resultado.resumen.fase2.con_signo} dicen si el gen activa o inhibe el proceso
                    {resultado.resumen.fase2.sin_conclusion > 0 && <> y {resultado.resumen.fase2.sin_conclusion} no permiten concluir</>}.
                  </span>
                  {resultado.resumen.fase2.no_mencionan_gen > 0 && (
                    <span style={lineaTarjeta}>
                      {resultado.resumen.fase2.no_mencionan_gen === 1
                        ? '1 artículo no nombraba el gen y no se le preguntó.'
                        : `${resultado.resumen.fase2.no_mencionan_gen} artículos no nombraban el gen y no se les preguntaron.`}
                    </span>
                  )}
                  <span style={notaTarjeta}>
                    {resultado.llm.llamadas} llamadas nuevas al LLM ({resultado.llm.tokens.toLocaleString('es-ES')} tokens) y {resultado.llm.reutilizadas} respuestas ya guardadas.
                  </span>
                </div>

                <div style={{ ...tarjeta, borderColor: colorLectura((rutaVista || rutaRes).Lectura) }}>
                  <span style={tituloTarjeta}>Fase 3 · Lectura de la ruta{cambios.length > 0 && ' (con tus cambios)'}</span>
                  <span style={lineaTarjeta}>
                    Lectura: <strong style={{ color: colorLectura((rutaVista || rutaRes).Lectura) }}>{(rutaVista || rutaRes).Lectura} (NPS {formatoNPS((rutaVista || rutaRes).NPS)})</strong>.
                  </span>
                  <span style={lineaTarjeta}>
                    {(rutaVista || rutaRes).n_activan} genes empujan hacia activada, {(rutaVista || rutaRes).n_inhiben} hacia inhibida y {(rutaVista || rutaRes).n_total - (rutaVista || rutaRes).n_activan - (rutaVista || rutaRes).n_inhiben} {(rutaVista || rutaRes).n_total - (rutaVista || rutaRes).n_activan - (rutaVista || rutaRes).n_inhiben === 1 ? 'no cuenta' : 'no cuentan'}.
                  </span>
                  <span style={lineaTarjeta}>{explicacionNPS((rutaVista || rutaRes))}</span>
                  <span style={notaTarjeta}>
                    Pesando cada gen por su log2FC: NPS {formatoNPS((rutaVista || rutaRes).NPS_log2FC)} ({(rutaVista || rutaRes).Lectura_log2FC || 'sin tabla'}).
                    {(rutaVista || rutaRes).Sensible_al_peso === 'sí' && <strong style={{ color: 'var(--c-fbbf24)' }}> La lectura cambia con ese peso: revisarla.</strong>}
                    {(rutaVista || rutaRes).n_pendiente > 0 && <strong style={{ color: 'var(--c-fbbf24)' }}> Falta la respuesta del LLM en {(rutaVista || rutaRes).n_pendiente} {(rutaVista || rutaRes).n_pendiente === 1 ? 'gen' : 'genes'}.</strong>}
                  </span>
                </div>
              </div>

              <div style={{ fontSize: '12px', color: 'var(--c-94a3b8)' }}>
                Un gen empuja hacia <strong>activada</strong> si activa el proceso y está sobreexpresado en {estudio.celula}, o si lo inhibe y está infraexpresado; hacia <strong>inhibida</strong> en los otros dos casos.
                El <strong>peso</strong> de cada artículo es la confianza del LLM, por 0,5 si el estudio no es en humano y otro 0,5 si no es en {celulasQuePesanEntero(estudio)}, y por 1,5 si es el artículo que cita la anotación de Gene Ontology del gen; un gen con un peso total menor que 0,7 (la raya blanca de la barra) tiene evidencia débil: un solo artículo en ratón, en otro tipo de célula o con poca confianza.
                Pulsa un gen para ver sus artículos y el cálculo. En la última columna, <strong>Tu criterio</strong>, una persona experta puede
                decir que un gen activa, inhibe o no cambia el proceso: el resultado se recalcula al momento y el cambio pasa a los Excels.
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', textAlign: 'left' }}>
                  <thead style={{ backgroundColor: 'var(--c-020617)' }}>
                    <tr style={{ borderBottom: '1px solid var(--c-1e293b)', color: 'var(--c-94a3b8)' }}>
                      <th style={{ padding: '9px', width: '20px' }}></th>
                      <th style={{ padding: '9px' }}>Gen</th>
                      <th style={{ padding: '9px' }}>En {estudio.celula}</th>
                      <th style={{ padding: '9px' }}>Qué hace en el proceso</th>
                      <th style={{ padding: '9px' }}>Efecto en la ruta</th>
                      <th style={{ padding: '9px' }}>Fuente</th>
                      <th style={{ padding: '9px' }}>Peso de la evidencia</th>
                      <th style={{ padding: '9px' }}>Por qué</th>
                      <th style={{ padding: '9px', color: 'var(--c-fbbf24)' }}>Tu criterio</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paresVista.map((g) => {
                      const d = resultado.genes[g.Gen];
                      const c = Number(g.Contribucion);
                      const abiertoGen = abierto === g.Gen;
                      return (
                        <React.Fragment key={g.Gen}>
                          <tr id={`gen-${g.Gen}`} onClick={() => setAbierto(abiertoGen ? null : g.Gen)} style={{ borderBottom: '1px solid rgba(30, 41, 59, 0.5)', cursor: 'pointer', backgroundColor: abiertoGen ? 'rgba(20, 184, 166, 0.06)' : 'transparent' }}>
                            <td style={{ padding: '9px', color: 'var(--c-64748b)' }}>{abiertoGen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
                            <td style={{ padding: '9px', fontFamily: 'monospace', fontWeight: 'bold' }}>{g.Gen}</td>
                            <td style={{ padding: '9px', color: g.Direccion === 'up' ? 'var(--c-6ee7b7)' : 'var(--c-fda4af)' }}>{g.Direccion === 'up' ? 'Sobreexpresado' : 'Infraexpresado'}</td>
                            <td style={{ padding: '9px', fontWeight: 'bold', color: g.Signo_par === '+1' ? 'var(--c-2dd4bf)' : g.Signo_par === '-1' ? 'var(--c-fb7185)' : 'var(--c-fbbf24)' }}>
                              {etiquetaSigno(g.Signo_par, g.Estado_par, SIGNO_TEXTO)}
                              {g.Estado_par === 'revisar' && <span style={{ fontWeight: 'normal', color: 'var(--c-fbbf24)' }}> (a revisar)</span>}
                              {criterio[g.Gen] && automatico[g.Gen] && (
                                <div style={{ fontWeight: 'normal', fontSize: '11px', color: 'var(--c-fbbf24)' }}>
                                  a mano; automático: {(SIGNO_TEXTO[automatico[g.Gen].Signo_par] || automatico[g.Gen].Signo_par).toLowerCase()}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '9px', fontWeight: 'bold', color: c > 0 ? 'var(--c-34d399)' : c < 0 ? 'var(--c-f87171)' : 'var(--c-64748b)' }}>{efectoTexto(c)}</td>
                            <td style={{ padding: '9px', color: 'var(--c-94a3b8)' }}>{fuenteTexto(g, d)}</td>
                            <td style={{ padding: '9px' }}><PesoEvidencia g={g} d={d} /></td>
                            <td style={{ padding: '9px', color: 'var(--c-cbd5e1)' }}>{motivos(g.Motivos).join(' ') || (g.Origen === 'LLM' ? 'Los artículos coinciden.' : '')}</td>
                            <td style={{ padding: '9px' }} onClick={(e) => e.stopPropagation()}>
                              <select
                                value={criterio[g.Gen] || ''}
                                onChange={(e) => {
                                  const v = e.target.value as Criterio | '';
                                  setCriterio((prev) => {
                                    const nuevo = { ...prev };
                                    if (v) nuevo[g.Gen] = v;
                                    else delete nuevo[g.Gen];
                                    return nuevo;
                                  });
                                }}
                                title="Cambia el signo del gen: se recalcula la ruta y pasa a los Excels"
                                style={{ padding: '4px 6px', fontSize: '12px', borderRadius: '6px', backgroundColor: 'var(--c-020617)', color: 'var(--c-f8fafc)', border: `1px solid ${criterio[g.Gen] ? 'var(--c-fbbf24)' : 'var(--c-334155)'}`, cursor: 'pointer' }}
                              >
                                <option value="">Automático</option>
                                <option value="+1">Activa el proceso</option>
                                <option value="-1">Inhibe el proceso</option>
                                <option value="neutro">No lo cambia</option>
                              </select>
                            </td>
                          </tr>
                          {abiertoGen && (
                            <tr style={{ borderBottom: '1px solid rgba(30, 41, 59, 0.5)' }}>
                              <td></td>
                              <td colSpan={8} style={{ padding: '4px 9px 14px 9px' }}>
                                {d?.GO && g.Origen === 'GO' && (
                                  <div style={{ fontSize: '12px', color: 'var(--c-cbd5e1)', marginBottom: '8px' }}>
                                    Anotación curada de Gene Ontology con evidencia experimental ({(d.GO.Evidencias || '—').split('|').map((c) => `${c}: ${EVIDENCIA_GO_TEXTO[c] || c}`).join(', ')}).
                                    El signo se acepta entero, sin pesar artículos, porque la anotación es experimental, está a 2 pasos o menos de la ruta en GO y no es de otro tipo celular ni indirecta
                                    {d.GO.PMIDs.length > 0 && <>. Artículos de la anotación</>}
                                    {d.GO.PMIDs.length > 0 && <>: {d.GO.PMIDs.map((p, i) => <React.Fragment key={p}>{i > 0 && ', '}<a href={`https://pubmed.ncbi.nlm.nih.gov/${p}/`} target="_blank" rel="noreferrer" style={{ color: 'var(--c-38bdf8)' }}>PMID {p}</a></React.Fragment>)}</>}.
                                  </div>
                                )}
                                {(d?.articulos || []).map((a) => (
                                  <div key={a.PMID} style={{ borderLeft: `3px solid ${a.Signo === '+1' ? 'var(--c-2dd4bf)' : a.Signo === '-1' ? 'var(--c-fb7185)' : 'var(--c-475569)'}`, padding: '6px 10px', marginBottom: '8px', backgroundColor: 'var(--c-020617)', borderRadius: '6px' }}>
                                    <div style={{ fontSize: '12px' }}>
                                      <a href={`https://pubmed.ncbi.nlm.nih.gov/${a.PMID}/`} target="_blank" rel="noreferrer" style={{ color: 'var(--c-38bdf8)' }}>PMID {a.PMID}</a>
                                      {a.Titulo && <span style={{ color: 'var(--c-e2e8f0)' }}> · {a.Titulo}</span>}
                                    </div>
                                    <div style={{ fontSize: '12px', color: 'var(--c-94a3b8)', marginTop: '3px' }}>
                                      <strong style={{ color: a.Signo === '+1' ? 'var(--c-2dd4bf)' : a.Signo === '-1' ? 'var(--c-fb7185)' : 'var(--c-fbbf24)' }}>{etiquetaSigno(a.Signo, a.Estado, SIGNO_TEXTO)}</strong>
                                      {motivos(a.Motivos).length > 0 && <> · {motivos(a.Motivos).join(' ')}</>}
                                    </div>
                                    {a.Tipo_evidencia && (
                                      <div style={{ fontSize: '12px', color: 'var(--c-94a3b8)', marginTop: '3px' }}>
                                        Tipo de evidencia: {TIPO_EVIDENCIA_TEXTO[a.Tipo_evidencia] || a.Tipo_evidencia}.
                                      </div>
                                    )}
                                    {a.Signo === 'UNKNOWN' && EFECTO_TEXTO[a.Efecto_LLM] && (
                                      <div style={{ fontSize: '12px', color: 'var(--c-fbbf24)', marginTop: '3px' }}>
                                        El LLM se inclinaba por que <strong>{EFECTO_TEXTO[a.Efecto_LLM]}</strong> el proceso
                                        {a.Confianza_LLM !== null && <> con una confianza del {a.Confianza_LLM} %</>}, pero para dar un signo se exige
                                        un {UMBRAL_VEREDICTO} % y que el artículo pruebe el efecto del propio gen, así que queda sin conclusión.
                                      </div>
                                    )}
                                    {a.Votos.length > 0 && (
                                      <div style={{ fontSize: '12px', color: 'var(--c-94a3b8)', marginTop: '4px' }}>
                                        {a.Se_contradice
                                          ? `Se le preguntó por ${a.Votos.length} subprocesos de la ruta y sus respuestas se contradicen, así que no inclina el gen hacia ningún lado:`
                                          : a.Votos.length > 1
                                            ? `Se le preguntó por ${a.Votos.length} subprocesos de la ruta${a.Votos.some((v) => v.Cuenta) ? ', pero el artículo cuenta una sola vez, con su respuesta de más peso' : ''}:`
                                            : 'Cuenta una vez:'}
                                        <ul style={{ margin: '2px 0 0 0', paddingLeft: '18px' }}>
                                          {a.Votos.map((v, i) => (
                                            <li key={i}>
                                              {v.Proceso}: <strong style={{ color: v.Signo === '+1' ? 'var(--c-2dd4bf)' : v.Signo === '-1' ? 'var(--c-fb7185)' : 'var(--c-fbbf24)' }}>{(SIGNO_TEXTO[v.Signo] || v.Signo).toLowerCase()}</strong>
                                              {['+1', '-1', 'neutro'].includes(v.Signo) && <>, peso {calculoPeso(v, estudio)}</>}
                                              {v.Cuenta && a.Votos.length > 1 && <strong style={{ color: 'var(--c-e2e8f0)' }}> ← es la que cuenta</strong>}
                                            </li>
                                          ))}
                                        </ul>
                                      </div>
                                    )}
                                    {a.Cita && <div style={{ fontSize: '12px', color: 'var(--c-cbd5e1)', fontStyle: 'italic', marginTop: '4px' }}>«{a.Cita}»</div>}
                                  </div>
                                ))}
                                {!d?.articulos.length && g.Origen !== 'GO' && <div style={{ fontSize: '12px', color: 'var(--c-64748b)' }}>Sin artículos que mostrar.</div>}
                                {g.Origen === 'LLM' && (
                                  <div style={{ fontSize: '12px', color: 'var(--c-cbd5e1)' }}>
                                    Peso total: {coma(Number(g.W_pos || 0))} a favor de que activa y {coma(Number(g.W_neg || 0))} a favor de que inhibe.
                                    {Math.max(Number(g.W_pos || 0), Number(g.W_neg || 0)) < MIN_PESO_EVIDENCIA && ' No llega a 0,7: la evidencia es débil, pero el signo cuenta igual en el NPS.'}
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--c-64748b)' }}>
                Ficheros de las tres fases en <code>{resultado.carpeta}</code>.
              </div>
            </>
          )}
        </section>
      </main>

      {/* CONFIRMACIÓN ANTES DE EJECUTAR */}
      {confirmando && rutaSel && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(2, 6, 23, 0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: 50 }}>
          <div style={{ backgroundColor: 'var(--c-0f172a)', border: '1px solid var(--c-334155)', borderRadius: '14px', padding: '22px', maxWidth: '520px', width: '100%' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: 'var(--c-5eead4)' }}>¿Ejecutar esta ruta?</h3>
              <button onClick={() => setConfirmando(false)} style={{ background: 'none', border: 'none', color: 'var(--c-94a3b8)', cursor: 'pointer' }}><X size={18} /></button>
            </div>
            <div style={{ fontSize: '13px', color: 'var(--c-e2e8f0)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div><span style={{ fontFamily: 'monospace', color: 'var(--c-2dd4bf)', fontWeight: 'bold' }}>{rutaSel.GO_ID}</span> · {rutaSel.Descripcion}</div>
              <div style={{ fontSize: '12px', color: 'var(--c-94a3b8)' }}>
                {genes(rutaSel.Genes_up).length} sobreexpresados · {genes(rutaSel.Genes_down).length} infraexpresados
              </div>
              <div style={{ fontSize: '12px', color: 'var(--c-94a3b8)', lineHeight: 1.5 }}>
                Se ejecutan seguidas las tres fases: ingesta (GO y abstracts de PubMed), inferencia con Gemini (gpt-oss solo si Gemini falla) y Net Pathway Score.
                Si la ruta ya se ejecutó antes, tarda unos segundos. La primera vez descarga sus artículos y tarda varios minutos, según los genes y lo rápido que responda Europe PMC (unos 10 min con 18 genes); mientras, la barra enseña cuánto falta. Las respuestas ya registradas no se vuelven a pedir al LLM.
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '18px' }}>
              <button onClick={() => setConfirmando(false)} style={{ padding: '8px 14px', fontSize: '12px', borderRadius: '8px', border: '1px solid var(--c-334155)', backgroundColor: 'var(--c-1e293b)', color: 'var(--c-cbd5e1)', cursor: 'pointer' }}>
                Cancelar
              </button>
              <button onClick={ejecutarRuta} style={{ padding: '8px 16px', fontSize: '12px', fontWeight: 'bold', borderRadius: '8px', border: 'none', backgroundColor: 'var(--c-14b8a6)', color: 'var(--c-020617)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Play size={14} />
                <span>Confirmar y ejecutar</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </EstudioContexto.Provider>
  );
}
