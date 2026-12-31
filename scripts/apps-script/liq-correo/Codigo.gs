/**
 * liq-correo — liquidaciones de datáfono (docs/specs/SPEC-liquidaciones-datafono.md §3.1).
 * Vive DENTRO de la cuenta de Gmail donde el banco manda las liquidaciones (una copia por cuenta), en un proyecto de Apps
 * Script aparte de fe-correo. Cada 30 min busca los correos con PDF de los remitentes del banco que todavía no tienen
 * etiqueta «liq-*» y manda SOLO el PDF a la Edge `liq-ingesta`. Nunca el asunto, el remitente, el cuerpo ni el nombre.
 *
 * Etiquetas (por MENSAJE; independientes de las «fe-*»):
 *   liq-procesada       · la Edge respondió 200: guardada, repetida, resumen del mes o «sin leer» (eso se ve en Finanzas → Datáfonos)
 *   liq-error           · 4xx, PDF de más de 500 KB o PDF que no abre: lo mira el contador
 *   liq-otro-remitente  · Gmail lo encontró pero la dirección no es exactamente una de la lista: no se manda nada
 *   (sin etiqueta)      · error de red o 5xx: vuelve en la próxima corrida (la ingesta es idempotente)
 *
 * CONFIGURACIÓN (una vez, el dueño, guiado en docs/pases/PASE-350-datafono-liquidaciones.md):
 *   Configuración del proyecto → Propiedades del script:
 *     LIQ_INGESTA_URL     https://<ref>.supabase.co/functions/v1/liq-ingesta
 *     LIQ_INGESTA_SECRET  el mismo valor que el secreto LIQ_INGESTA_SECRET de la Edge (NUNCA en este archivo)
 *     LIQ_FUENTE          rótulo de esta cuenta, en minúsculas: p. ej. santa-teresa
 *     LIQ_REMITENTES      OBLIGATORIA: direcciones completas o dominios con «@» adelante, separados por comas. Sin ella
 *                         no manda nada. Las direcciones van SOLO en la propiedad, nunca en este archivo.
 *     LIQ_DESDE           primera fecha a cargar, AAAA/MM/DD (obligatoria: la decide el dueño)
 *   Servicios → «Gmail API» (servicio avanzado; ya declarado en appsscript.json).
 *   Ejecutar `instalar` una vez y autorizar: crea las etiquetas y el disparador.
 *
 * CUOTAS: 90 min/día de disparadores POR CUENTA, compartidos con fe-correo (que usa hasta 45 s por corrida). Por eso este
 * corre cada 30 min, con tope de 45 s y 20 mensajes. Llegan unos 6 correos por día: una corrida normal dura 1–3 s.
 *
 * REPROCESAR (a mano): si el banco cambió el formato y ya se corrigió el lector, `reprocesar` le pide a la Edge que relea
 * los PDF guardados que quedaron sin leer. También sirve si un PDF no se pudo abrir por una falla pasajera. No toca el buzón.
 */

var ETIQUETAS = { ok: 'liq-procesada', error: 'liq-error', otroRemitente: 'liq-otro-remitente' };
var TOPE_MS = 45 * 1000;
var TOPE_MENSAJES = 20;
var TOPE_PDF_BYTES = 500 * 1024;   // igual que la Edge
var TOPE_PDF_POR_PEDIDO = 10;      // igual que la Edge

function config_() {
  var p = PropertiesService.getScriptProperties();
  var c = {
    url: p.getProperty('LIQ_INGESTA_URL'),
    secreto: p.getProperty('LIQ_INGESTA_SECRET'),
    fuente: p.getProperty('LIQ_FUENTE'),
    desde: p.getProperty('LIQ_DESDE'),
    remitentes: String(p.getProperty('LIQ_REMITENTES') || '').split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(function (x) { return x; }),
  };
  if (!c.url || !/^https:\/\//.test(c.url)) throw new Error('Falta LIQ_INGESTA_URL (https) en las propiedades del script');
  if (!c.secreto || c.secreto.length < 32) throw new Error('Falta LIQ_INGESTA_SECRET (32 o más caracteres) en las propiedades del script');
  if (!c.fuente || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(c.fuente)) throw new Error('LIQ_FUENTE tiene que ser minúsculas, números y guiones');
  if (!c.desde || !/^\d{4}\/\d{2}\/\d{2}$/.test(c.desde)) throw new Error('Falta LIQ_DESDE (AAAA/MM/DD)');
  if (!c.remitentes.length) throw new Error('Falta LIQ_REMITENTES: sin la lista no se manda nada');
  c.remitentes.forEach(function (x) {
    if (!/^[a-z0-9._%+-]*@[a-z0-9.-]+$/.test(x)) throw new Error('LIQ_REMITENTES: cada uno es una dirección completa o «@dominio»');
  });
  return c;
}

/** ¿La dirección del remitente es EXACTAMENTE una de la lista (o de uno de sus dominios)? La búsqueda de Gmail es aproximada. */
function remitentePermitido_(lista, de) {
  var m = /<([^>]+)>\s*$/.exec(String(de || ''));
  var dir = (m ? m[1] : String(de || '')).trim().toLowerCase();
  return lista.some(function (x) { return x.charAt(0) === '@' ? dir.slice(-x.length) === x : dir === x; });
}

/** Una vez: etiquetas + disparador (borra los viejos de `correr` para no duplicarlos). */
function instalar() {
  config_();
  idsEtiquetas_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'correr') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('correr').timeBased().everyMinutes(30).create();
  Logger.log('Listo: disparador cada 30 min. Corré «correr» una vez a mano para probar.');
}

function idsEtiquetas_() {
  var existentes = Gmail.Users.Labels.list('me').labels || [];
  var ids = {};
  Object.keys(ETIQUETAS).forEach(function (k) {
    var e = existentes.filter(function (l) { return l.name === ETIQUETAS[k]; })[0];
    if (!e) e = Gmail.Users.Labels.create({ name: ETIQUETAS[k], labelListVisibility: 'labelShow', messageListVisibility: 'show' }, 'me');
    ids[k] = e.id;
  });
  return ids;
}

/** Código HTTP (0 = no hubo respuesta). */
function enviar_(c, cuerpo) {
  try {
    return UrlFetchApp.fetch(c.url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-liq-secret': c.secreto },
      payload: JSON.stringify(cuerpo),
      muteHttpExceptions: true,
      followRedirects: false,
    }).getResponseCode();
  } catch (e) {
    return 0;
  }
}

/** 'ok' (2xx) · 'error' (4xx de contenido) · 'reintentar' (red, 5xx, 408 o 429) · 'no_autorizado' (401). */
function clasificar_(codigo) {
  if (codigo >= 200 && codigo < 300) return 'ok';
  if (codigo === 401) return 'no_autorizado';
  if (codigo === 408 || codigo === 429) return 'reintentar';
  if (codigo >= 400 && codigo < 500) return 'error';
  return 'reintentar';
}

/** De dos resultados, el que manda. */
function peor_(a, b) {
  var orden = { ok: 0, error: 1, reintentar: 2, no_autorizado: 3 };
  return orden[a] >= orden[b] ? a : b;
}

function mandarPdfs_(c, mensaje) {
  var res = 'ok';
  var pdfs = [];
  mensaje.getAttachments({ includeInlineImages: false }).forEach(function (a) {
    var tipo = String(a.getContentType() || '').toLowerCase().split(';')[0].trim();
    if (!/\.pdf$/i.test(a.getName() || '') && tipo !== 'application/pdf') return;
    var bytes = a.copyBlob().getBytes();
    if (bytes.length > TOPE_PDF_BYTES) res = 'error';
    else pdfs.push({ b64: Utilities.base64Encode(bytes) });
  });
  if (!pdfs.length) return 'error';   // el filtro pedía un PDF y no hay ninguno que se pueda mandar: que alguien lo mire
  for (var i = 0; i < pdfs.length; i += TOPE_PDF_POR_PEDIDO) {
    res = peor_(res, clasificar_(enviar_(c, { fuente: c.fuente, lote: Utilities.getUuid(), pdfs: pdfs.slice(i, i + TOPE_PDF_POR_PEDIDO) })));
  }
  return res;
}

/** El disparador. */
function correr() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // otra corrida en curso
  var inicio = Date.now();
  try {
    var c = config_();
    if (clasificar_(enviar_(c, { fuente: c.fuente, latido: true })) === 'no_autorizado') {
      Logger.log('liq-ingesta respondió 401: revisar LIQ_INGESTA_SECRET. No se etiqueta nada.');
      return;
    }
    var ids = idsEtiquetas_();
    // El remitente va en la búsqueda: si no, los demás correos con PDF del buzón llenarían las 20 de cada corrida.
    var q = 'has:attachment filename:pdf after:' + c.desde + ' {' + c.remitentes.map(function (x) { return 'from:' + x.replace(/^@/, ''); }).join(' ') + '}' +
      Object.keys(ETIQUETAS).map(function (k) { return ' -label:' + ETIQUETAS[k]; }).join('');
    var lista = Gmail.Users.Messages.list('me', { q: q, maxResults: TOPE_MENSAJES }).messages || [];
    for (var i = 0; i < lista.length; i++) {
      if (Date.now() - inicio > TOPE_MS) break; // lo que sobra queda para la próxima
      var mensaje = GmailApp.getMessageById(lista[i].id);
      if (!remitentePermitido_(c.remitentes, mensaje.getFrom())) { etiquetar_(lista[i].id, ids.otroRemitente); continue; }
      var res = mandarPdfs_(c, mensaje);
      if (res === 'no_autorizado') { Logger.log('401: se para la corrida sin etiquetar.'); return; }
      if (res === 'ok') etiquetar_(lista[i].id, ids.ok);
      else if (res === 'error') etiquetar_(lista[i].id, ids.error);
      // reintentar: sin etiqueta, vuelve en la próxima corrida
    }
  } finally {
    lock.releaseLock();
  }
}

/** A mano, desde el editor (ver REPROCESAR arriba): hasta 10 PDF por corrida; si quedan más, correrla de nuevo. */
function reprocesar() {
  var c = config_();
  Logger.log('reprocesar: la Edge respondió ' + enviar_(c, { fuente: c.fuente, reprocesar: true }) + '. El resultado se ve en Finanzas → Datáfonos.');
}

function etiquetar_(idMensaje, idEtiqueta) {
  Gmail.Users.Messages.modify({ addLabelIds: [idEtiqueta] }, 'me', idMensaje);
}
