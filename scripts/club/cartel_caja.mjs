#!/usr/bin/env node
// Papeles de la caja del Club, con la línea de los SOP de Satori (dueño, 22-dic): Cormorant y DM Sans, filete de oro, papel blanco.
//   · guia-rapida-caja: dos hojas A4 (la 1 alcanza para el día a día; la 2 es canje, alta y olvidos). Sale de la guía 6.13.
//   · cartel-caja-tarjeta-vieja: una hoja A4 con el QR ÚNICO de caja.
//
//   node scripts/club/cartel_caja.mjs     (escribe los dos .html; después, para cada uno:)
//   google-chrome --headless --no-pdf-header-footer --print-to-pdf=docs/club-satori/piloto/<nombre>.pdf docs/club-satori/piloto/<nombre>.html
//
// El QR es un texto FIJO (el mismo en todos los locales; `QR_CAJA_TARJETA_VIEJA` de src/modules/club/qrFormato.ts; la
// prueba qrFormato.test.ts comprueba que no se separen y que el HTML guardado lleve ese QR). La pantalla «Escanear» lo
// reconoce y abre «Tarjeta vieja». No es un link y no da ningún permiso: el permiso es el usuario, su rol y
// `tarjeta_manual_activa` en el local. Es para la caja; no se le muestra al cliente. Sin dominio, sin locales, sin montos
// y sin datos personales.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(join(RAIZ, 'package.json'))
const QRCode = require('qrcode')

export const QR_CAJA_TARJETA_VIEJA = 'SATORI-CAJA:TARJETA-VIEJA'
export const OPCIONES_QR = { type: 'svg', errorCorrectionLevel: 'M', margin: 1, color: { dark: '#111111', light: '#ffffff' } }

const qr = await QRCode.toString(QR_CAJA_TARJETA_VIEJA, OPCIONES_QR)
const VERSION = 'diciembre 2026'

const b64 = (ruta) => readFileSync(join(RAIZ, ruta)).toString('base64')
const cara = (familia, paquete, peso, estilo = 'normal') => `@font-face{font-family:'${familia}';font-weight:${peso};font-style:${estilo};src:url(data:font/woff2;base64,${b64(`node_modules/@fontsource/${paquete}/files/${paquete}-latin-${peso}-${estilo}.woff2`)}) format('woff2')}`
const FUENTES = [
  cara('Cormorant Garamond', 'cormorant-garamond', 500), cara('Cormorant Garamond', 'cormorant-garamond', 600),
  cara('Cormorant Garamond', 'cormorant-garamond', 500, 'italic'),
  cara('DM Sans', 'dm-sans', 400), cara('DM Sans', 'dm-sans', 500), cara('DM Sans', 'dm-sans', 600),
].join('\n')

// Medidas y colores del estándar de los SOP (tinta, gris, línea, panel, oro, laca).
const CSS = `${FUENTES}
@page{size:A4;margin:0}
*{box-sizing:border-box}
html,body{margin:0;background:#fff;color:#1f2120}
body{font:400 10.5pt/1.45 'DM Sans',sans-serif;font-variant-numeric:tabular-nums lining-nums;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pagina{width:210mm;height:297mm;padding:13mm 17mm 0;position:relative;overflow:hidden;break-after:page}
.pagina:last-child{break-after:auto}
.cab{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:.75pt solid #b48e50;padding-bottom:2.2mm}
.marca{font:600 18pt/1 'Cormorant Garamond',serif;letter-spacing:.02em}
.cab-der{text-align:right;color:#6e706c;font-size:8.2pt;line-height:1.4}
h1{font:500 30pt/1.05 'Cormorant Garamond',serif;margin:5.5mm 0 1.5mm}
.bajada{color:#6e706c;margin:0 0 6mm;max-width:155mm}
h2{font:600 16pt/1.2 'Cormorant Garamond',serif;margin:0 0 1mm}
.nota{color:#6e706c;font-size:9pt;margin:0 0 1.5mm}
.sec{margin:0 0 6mm}
.dos{display:grid;grid-template-columns:1fr 1fr;gap:9mm;align-items:start}
ol,ul{list-style:none;margin:0;padding:0}
li{border-bottom:.5pt solid #e6e4de;padding:1.7mm 0;break-inside:avoid}
ol{counter-reset:n}
ol li{counter-increment:n;position:relative;padding-left:7mm}
ol li::before{content:counter(n);position:absolute;left:0;color:#8a6a33;font-weight:500}
b{font-weight:600}
table{width:100%;border-collapse:collapse;table-layout:fixed}
th{text-align:left;font-weight:500;font-size:8.5pt;color:#6e706c;padding:0 3mm 1.4mm 0;border-bottom:.75pt solid #b48e50}
td{vertical-align:top;padding:2mm 3mm 2mm 0;border-bottom:.5pt solid #e6e4de}
th:last-child,td:last-child{padding-right:0}
.panel{background:#f6f5f2;border-radius:1.5mm;padding:3.6mm 5mm 4mm;margin:0 0 6mm}
.panel p{margin:0}
.rojo h2{color:#a3392d}
.gris{color:#6e706c}
.resultado{border-left:.75pt solid #b48e50;padding:.6mm 0 .6mm 4mm;font:500 italic 14pt/1.3 'Cormorant Garamond',serif;margin:0}
.pie{position:absolute;left:17mm;right:17mm;bottom:8mm;display:flex;justify-content:space-between;color:#9a9b96;font-size:7.8pt}
.densa .sec{margin-bottom:5mm}
.densa .bajada{margin-bottom:4.5mm}
.densa li{padding-top:1.4mm;padding-bottom:1.4mm}
.densa td{padding-top:1.6mm;padding-bottom:1.6mm}
.cartel{font-size:12pt}
.cartel h1{font-size:44pt;margin-top:7mm}
.cartel .bajada{font-size:13pt;margin-bottom:8mm}
.cartel h2{font-size:19pt}
.cartel .cuerpo{display:grid;grid-template-columns:1fr 74mm;gap:10mm;align-items:start}
.cartel li{padding-top:2.3mm;padding-bottom:2.3mm}
.cartel ol li{padding-left:8mm}
.qr{border:.75pt solid #b48e50;border-radius:1.5mm;padding:5mm;text-align:center}
.qr svg{width:100%;height:auto;display:block}
.leyenda{font-size:9.5pt;color:#6e706c;margin-top:3mm;line-height:1.4}
`

const documento = (titulo, cuerpo) => `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${titulo}</title>
<!-- Generado por scripts/club/cartel_caja.mjs. No editar a mano: cambiar el script y volver a generar. Sin datos personales. -->
<style>${CSS}</style>
</head>
<body>
${cuerpo}</body>
</html>
`
const cabecera = (arriba, abajo) => `<div class="cab"><div class="marca">Satori</div><div class="cab-der">${arriba}<br>${abajo}</div></div>`
const pie = (izq, der) => `<div class="pie"><span>${izq}</span><span>${der}</span></div>`

const guia = documento('Guía rápida de caja · Club Satori', `<section class="pagina">
  ${cabecera('Club Satori', `SOP 6.13 · Guía rápida de caja · ${VERSION}`)}
  <h1>Guía rápida de caja</h1>
  <p class="bajada">Escaneá, elegí la mesa y aplicá en el PoS lo que dice la pantalla. La app no toca el PoS: el descuento lo ponés vos.</p>

  <div class="sec"><h2>Paso a paso</h2>
    <ol>
      <li><b>Escaneá el QR.</b> Inicio → «Club» → «Escanear». Sin cámara: escribilo en «Código a mano» y tocá «Ver».</li>
      <li><b>Elegí el pedido de la mesa.</b> Si ya se cobró: «El pedido no está» → «Factura (plan B)».</li>
      <li><b>Confirmá</b> según lo que salió (tabla de abajo).</li>
      <li><b>Aplicá en el PoS</b> lo que dice la pantalla, y nada más.</li>
    </ol>
  </div>

  <div class="sec"><h2>Qué salió y qué hacer</h2>
    <table>
      <colgroup><col style="width:25%"><col style="width:38%"><col style="width:37%"></colgroup>
      <tr><th>Sale en pantalla</th><th>En la app</th><th>En el PoS</th></tr>
      <tr><td><b>Cupón 10 %</b><br><span class="gris">turista</span></td><td>Pedido → revisá las personas (− / +) → «Confirmar».</td><td><b>Aplicá el 10 %.</b> El cupón sirve una sola vez.</td></tr>
      <tr><td><b>Socio del Local Club</b><br><span class="gris">vive en la zona</span></td><td>Pedido → «Registrar visita y ver qué aplicar».</td><td><b>Aplicá el % del recuadro «Qué aplicar»</b>, a toda la mesa del socio. Si además sale una cortesía, marcá la que dice ahí.</td></tr>
      <tr><td><b>Tarjeta vieja</b><br><span class="gris">de papel, sin QR</span></td><td>«Tarjeta vieja» → buscá al anfitrión → pedido → revisá las personas → «Confirmar».</td><td><b>Aplicá el 10 %</b>, igual que con el cupón.</td></tr>
      <tr><td><b>Canje de créditos</b><br><span class="gris">código del anfitrión</span></td><td>Elegí los créditos → pedido → «Continuar» → «Confirmar».</td><td><b>Aplicá solo el canje.</b> No se suma a descuentos ni cortesías.</td></tr>
      <tr><td><b>Anfitrión</b><br><span class="gris">su QR o su pase</span></td><td>Solo muestra su saldo.</td><td>Nada. Para canjear necesita su código.</td></tr>
    </table>
  </div>

  <div class="panel rojo"><h2>Si sale en rojo, no hay beneficio</h2>
    <p>El socio ya lo usó en esta comida, va como invitado, paga con créditos o no hay promoción. Tiene uno en el almuerzo y otro en la cena (desde las 16:00). <b>Cobrá la cuenta normal.</b></p>
  </div>

  ${pie(`Satori, guía rápida de caja del Club, ${VERSION}`, '1 de 2')}
</section>
<section class="pagina densa">
  ${cabecera('Club Satori', `SOP 6.13 · Guía rápida de caja · ${VERSION}`)}
  <h1>Otros casos</h1>
  <p class="bajada">Mensajes de la app, descuentos que quedaron sin registrar, canjes y socios nuevos.</p>

  <div class="sec"><h2>Qué dice la app</h2>
    <table>
      <colgroup><col style="width:40%"><col style="width:60%"></colgroup>
      <tr><th>Mensaje</th><th>Qué hacer</th></tr>
      <tr><td><b>«Código no reconocido»</b></td><td>Escribilo a mano. Si es un anfitrión, buscalo en «Buscar referente (plan B)».</td></tr>
      <tr><td><b>Cupón usado o vencido</b></td><td>Cobrá la cuenta normal, sin descuento.</td></tr>
      <tr><td><b>«No sabemos si quedó registrado»</b></td><td>Primero tocá «Reintentar»: no se duplica. No cierres la pantalla.</td></tr>
      <tr><td><b>«No quedó registrado»</b></td><td>No apliques el descuento todavía. Corregí las personas o el pedido y confirmá de nuevo.</td></tr>
      <tr><td><b>«Tu usuario no tiene permiso»</b></td><td>Llamá al manager.</td></tr>
    </table>
  </div>

  <div class="sec"><h2>Si te olvidaste de leer el QR</h2>
    <p class="nota">En «Caja Diaria» sale «Hay N descuentos del PoS sin registrar».</p>
    <ol>
      <li>Tocá «Ver y registrar» y después «Registrar» en la fila de esa mesa.</li>
      <li><b>15 %:</b> buscá al socio por nombre o por los últimos 4 del teléfono y tocá «Asignar».</li>
      <li><b>10 %:</b> buscá al anfitrión y tocá «Anotar». Queda anotado, pero no le suma personas.</li>
    </ol>
  </div>

  <div class="dos sec">
    <div><h2>Canje con código</h2>
      <ol>
        <li>El anfitrión toca «Usar mis créditos» y «Canjear» en su portal y te muestra un código de 6 caracteres.</li>
        <li>Escanealo o escribilo. Vale 10 minutos y una sola vez.</li>
        <li>Elegí 1, 1,5 o 2 créditos. Los que no le alcanzan salen en gris.</li>
        <li>Sin código no hay canje. Si no tiene celular, lo hace el manager.</li>
      </ol>
    </div>
    <div><h2>Socio nuevo</h2>
      <ol>
        <li><b>Ya se anotó por la web:</b> leé su QR y registrá la visita. Con eso queda activo.</li>
        <li><b>No se anotó:</b> «Nuevo socio del Local Club», con su nombre y su WhatsApp.</li>
        <li>Marcá que es local y que es mayor de 18. Contale el aviso de privacidad.</li>
        <li>«Dar de alta», leele el número y tocá «Sí, es este».</li>
      </ol>
    </div>
  </div>

  <div class="panel"><h2>Nunca</h2>
    <p>No anotes el número de cédula, DIMEX ni pasaporte. No le muestres al cliente el QR de caja. No cargues una tarjeta a otro anfitrión si el suyo no aparece.</p>
  </div>

  ${pie(`Satori, guía rápida de caja del Club, ${VERSION}`, '2 de 2')}
</section>
`)

const cartel = documento('Tarjeta vieja · QR de caja · Club Satori', `<section class="pagina cartel">
  ${cabecera('Solo para la caja, no es para el cliente', `SOP 6.13 · Club Satori · ${VERSION}`)}
  <h1>Tarjeta vieja</h1>
  <p class="bajada">El cliente trae la tarjeta de papel de un anfitrión, sin QR.</p>
  <div class="cuerpo sec">
    <div><h2>Qué hacer</h2>
      <ol>
        <li><b>Escaneá este código</b> desde la app: «Club» → «Escanear». Es lo mismo que tocar «Tarjeta vieja».</li>
        <li><b>Buscá al anfitrión</b> por nombre, negocio o los últimos 4 del teléfono.</li>
        <li><b>Elegí el pedido</b> de la mesa. Si ya se cobró: «El pedido no está» y elegí la factura.</li>
        <li><b>Revisá las personas</b> y tocá «Confirmar».</li>
        <li><b>En el PoS, aplicá el 10 %.</b></li>
      </ol>
    </div>
    <div class="qr">${qr}<div class="leyenda">Se lee con «Escanear», en la app.<br>Con la cámara del teléfono no abre nada.</div></div>
  </div>
  <div class="panel rojo"><h2>Si el anfitrión no aparece</h2>
    <p>No está inscripto. No lo cargues a otro: avisale al manager.</p>
  </div>
  <div class="sec"><h2>Para tener en cuenta</h2>
    <ul>
      <li>Si trae el cupón en su teléfono, no es tarjeta vieja: escaneá su cupón.</li>
      <li>Hay un tope por anfitrión. Si se pasa, la app avisa y no se carga.</li>
      <li>Cada tarjeta la revisa después otra persona, en «Excepciones».</li>
    </ul>
  </div>
  <p class="resultado">Resultado: la app dice «Tarjeta vieja: +N personas» y el PoS tiene el 10 %.</p>
  ${pie(`Satori, cartel de caja del Club, ${VERSION}`, 'Tarjeta vieja')}
</section>
`)

for (const [nombre, html] of [['guia-rapida-caja', guia], ['cartel-caja-tarjeta-vieja', cartel]]) {
  const destino = join(RAIZ, `docs/club-satori/piloto/${nombre}.html`)
  writeFileSync(destino, html)
  console.log(`${nombre}: ${destino}`)
}
