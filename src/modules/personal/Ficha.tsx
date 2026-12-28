// La ficha de una persona, por secciones. Lo que el encargado no puede ver no llega de la base: esa sección no se dibuja.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { confirmarBanco, corregirBaja, darBaja, guardarBanco, guardarContrato, guardarDatos, guardarTarifa, juntar, leerFicha, marcarCasilla, pedirBaja, reactivar, resolverBaja, type Res } from '../../shared/api/personal'
import { dateCR } from '../../shared/utils'
import { Aviso, Boton, ErrorLectura, Pildora } from '../../shared/ui/estandar'
import ComparaMinimo from './ComparaMinimo'
import Formulario, { type Campo } from './Formulario'
import { cambioTxt, cuentaTxt, errorBaja, errorCuenta, errorDocumento, errorMontos, errorTelefono, faltaTxt, fechaTxt, leerMonto, NO_SE_SABE, puestoTxt, RELACION, sumarDias, tarifaTxt, TOPE_PREAVISO, trabajoHasta } from './logica'
import type { FichaOMisma, FichaPersona, Relacion } from './tipos'

type Abierta = 'contacto' | 'datos' | 'trabajo' | 'tarifa' | 'banco' | 'juntar' | 'baja' | 'pedir' | 'corregir' | 'rechazar' | 'volver'

export default function Ficha({ id, local, onAbrir, onVolver }: { id: string; local: string; onAbrir: (ficha: string) => void; onVolver: () => void }) {
  const [f, setF] = useState<FichaPersona | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [abierta, setAbierta] = useState<Abierta | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const enVuelo = useRef(false)
  const leer = useCallback(async () => { const r = await leerFicha(id, local); if (r.ok) { setF(r.dato); setError(null) } else setError(r.error) }, [id, local])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura al entrar
  useEffect(() => { void leer() }, [leer])
  if (!f) return error ? <><ErrorLectura titulo="No se pudo abrir la ficha." onReintentar={() => void leer()}>{error}</ErrorLectura><Boton variante="texto" onClick={onVolver}>Volver al equipo</Boton></> : <p className="est-nota" role="status">Abriendo la ficha…</p>

  const todo = f.acceso === 'todo', c = f.contratos[0], activa = c.salida === null
  const poner = (x: FichaOMisma) => { setF(x as FichaPersona); setAbierta(null); setError(null) }
  /** Un botón que guarda sin hoja (casillas, confirmar la cuenta). Si no entró, se vuelve a leer: alguien pudo haberla cambiado. */
  const hacer = async (pedir: () => Promise<Res<FichaPersona>>) => { if (enVuelo.current) return; enVuelo.current = true; setOcupado(true); const r = await pedir(); enVuelo.current = false; setOcupado(false); if (r.ok) poner(r.dato); else { if (!r.red) await leer(); setError(r.error) } }
  /** Con «otra persona la cambió», detrás de la hoja queda lo nuevo. */
  const oLeer = async <T,>(p: Promise<Res<T>>) => { const r = await p; if (!r.ok && r.detalle === 'cambio') await leer(); return r }
  const comun = { onCerrar: () => setAbierta(null), onListo: poner, onAbrir }
  const pedida = f.baja?.estado === 'pedida' ? f.baja : null, firme = f.baja?.estado === 'programada' ? f.baja : null, rechazada = f.baja?.estado === 'rechazada' ? f.baja : null
  const vencida = !!firme && firme.salida < f.hoy, viva = pedida ?? firme
  // En la propia ficha solo se pide la baja y se retira ese pedido; lo demás lo hace otra persona (`_per_sobre_si` en la base). Acá no se ofrece
  const puede = !f.es_mia
  const camposBaja: Campo[] = [{ k: 'salida', txt: 'Último día que trabaja', tipo: 'date', min: c.ingreso, max: sumarDias(f.hoy, TOPE_PREAVISO), nota: 'Puede ser más adelante, si avisó con tiempo.' }, { k: 'motivo', txt: 'Motivo', largo: 300 }]
  const dormidas = f.empleados.some(e => e.activo) ? f.empleados.filter(e => !e.activo) : []
  const rige = f.tarifas.find(t => t.rige && !t.puesto), otras = f.tarifas.filter(t => t !== rige)
  const confirmada = f.banco?.find(b => b.estado === 'confirmada'), espera = f.banco?.find(b => b.estado === 'por_confirmar')
  const rel = c.relacion ? RELACION[c.relacion] : null
  const casilla = (que: 'documento' | 'seguro' | 'caja', txt: string, fecha: string | null | undefined, puede = true) => (
    <Casilla key={que} txt={txt} fecha={fecha ?? null} hoy={f.hoy} ocupado={ocupado || !puede} onMarcar={x => void hacer(() => marcarCasilla(f.id, local, que, x))} />
  )

  return (
    <div className="per-ficha">
      <div className="per-quien">
        <h2 className="est-titulo-bloque">{f.nombre}</h2>
        {!activa && <Pildora estado="neutro">De baja</Pildora>}{viva && <Pildora estado="pendiente">{pedida ? 'Baja pedida' : 'Baja confirmada'}</Pildora>}
        <p className="est-nota">{[...new Set(f.empleados.filter(e => e.activo || e.principal).map(e => puestoTxt(e.rol)))].join(' y ')}{f.puestos.length > 0 && ` · En Horarios cubre: ${f.puestos.map(p => p.nombre).join(', ')}`}</p>
      </div>
      {error && <Aviso tipo="error" titulo={error} />}
      {pedida && <Aviso tipo="atencion" titulo={pedida.mia || pedida.por ? `${pedida.mia ? 'Pediste' : `${pedida.por} pidió`} la baja, con último día el ${fechaTxt(pedida.salida)}.` : `Hay una baja pedida, con último día el ${fechaTxt(pedida.salida)}.`}>
        {pedida.motivo && `«${pedida.motivo}». `}{f.es_mia ? 'La confirma otra persona. ' : 'Falta que la confirme el dueño o el contador. '}Mientras tanto sigue activa en todo.
        {(todo || pedida.mia) && <span className="hor-fila-botones">
          {todo && puede && <Boton disabled={ocupado} onClick={() => void hacer(() => resolverBaja(f.id, local, pedida.id, 'confirmar', null))}>Confirmar la baja</Boton>}
          {puede && <Boton variante="texto" disabled={ocupado} onClick={() => setAbierta('corregir')}>{todo ? 'Confirmar con otra fecha' : 'Corregir'}</Boton>}
          {todo && puede && <Boton variante="texto" disabled={ocupado} onClick={() => setAbierta('rechazar')}>Rechazar</Boton>}
          {pedida.mia && <Boton variante="texto" disabled={ocupado} onClick={() => void hacer(() => resolverBaja(f.id, local, pedida.id, 'retirar', null))}>Retirar el pedido</Boton>}
        </span>}
      </Aviso>}
      {firme && <Aviso tipo="atencion" titulo={vencida ? `Trabajó hasta ${trabajoHasta(firme.salida, f.hoy)}. Falta cerrar la baja.` : `Baja confirmada, trabaja hasta el ${fechaTxt(firme.salida)}.`}>
        {firme.motivo && `«${firme.motivo}». `}{firme.confirmada_por && `La confirmó ${firme.confirmada_por}${firme.por && firme.por !== firme.confirmada_por ? `, la pidió ${firme.por}` : ''}. `}{vencida ? puede ? 'Hasta que la cierres sigue activa en Propinas, Horarios y Conteo.' : 'La cierra otra persona.' : 'Hasta ese día, inclusive, sigue activa en todo.'}
        {puede && (todo || vencida) && <span className="hor-fila-botones">
          {(vencida || firme.salida === f.hoy) && <Boton disabled={ocupado} onClick={() => void hacer(() => resolverBaja(f.id, local, firme.id, 'cerrar', null))}>{vencida ? 'Dar de baja' : 'Ya terminó: dar de baja'}</Boton>}
          {todo && puede && <Boton variante="texto" disabled={ocupado} onClick={() => setAbierta('corregir')}>Corregir</Boton>}
          {todo && puede && <Boton variante="texto" disabled={ocupado} onClick={() => void hacer(() => resolverBaja(f.id, local, firme.id, 'retirar', null))}>Anular la baja</Boton>}
        </span>}
      </Aviso>}
      {rechazada && <Aviso titulo={`${rechazada.resuelta_por ?? 'El dueño'} no confirmó la baja que ${rechazada.mia ? 'pediste' : `pidió ${rechazada.por ?? 'el encargado'}`}.`}>«{rechazada.respuesta}»</Aviso>}
      {!activa && f.acceso_app === 'no_se' && <Aviso titulo={NO_SE_SABE} />}
      {!activa && f.acceso_app === 'si' && <Aviso tipo="atencion" titulo="Todavía puede entrar a la app.">Su cuenta sigue activa. Se corta en Admin → Usuarios.</Aviso>}
      {f.faltan.includes('reactivada') && <Aviso tipo="atencion" titulo="En Empleados figura activa, pero acá está de baja.">{f.es_mia ? 'Es tu ficha: la reactiva otra persona.' : 'Si volvió a trabajar, tocá «Volvió a trabajar».'} Si no, hay que desactivarla en Admin → Empleados.</Aviso>}
      {activa && dormidas.length > 0 && <Aviso titulo={`${dormidas.map(e => `${e.nombre} (${puestoTxt(e.rol)})`).join(', ')} sigue inactiva en Empleados.`}>Es otra fila de la misma persona. Si también trabaja en ese puesto, hay que activarla en Admin → Empleados.</Aviso>}
      {activa && f.faltan.length > 0 && <Aviso tipo="atencion" titulo="Por completar:">{faltaTxt(f.faltan)}.</Aviso>}

      <Seccion titulo="Contacto" accion={<Boton variante="texto" onClick={() => setAbierta('contacto')}>Cambiar</Boton>}>
        <Dato txt="Teléfono">{f.telefono}</Dato>
        <Dato txt="Emergencia">{[f.emergencia_nombre, f.emergencia_telefono].filter(Boolean).join(' · ') || null}</Dato>
      </Seccion>

      {todo && <Seccion titulo="Datos personales" accion={<Boton variante="texto" onClick={() => setAbierta('datos')}>Cambiar</Boton>}>
        <Dato txt="Nombre completo">{f.nombre_completo}</Dato>
        <Dato txt="Documento">{f.documento && <>{f.documento}{f.documento_vence && <small data-mal={f.documento_vence < f.hoy || undefined}>{f.documento_vence < f.hoy ? 'Venció' : 'Vence'} el {fechaTxt(f.documento_vence)}</small>}</>}</Dato>
        <Dato txt="Nacimiento">{f.nacimiento && fechaTxt(f.nacimiento)}</Dato>
        {casilla('documento', 'Vi el documento', f.documento_visto_en, !!f.documento)}
      </Seccion>}

      <Seccion titulo="Trabajo" accion={todo && activa && <Boton variante="texto" onClick={() => setAbierta('trabajo')}>Cambiar</Boton>}>
        <Dato txt="Entró">{fechaTxt(c.ingreso)}</Dato>
        {!activa && <Dato txt="Se fue">{fechaTxt(c.salida)}{c.salida_motivo && <small>{c.salida_motivo}</small>}</Dato>}
        {todo && <Dato txt="Relación">{rel && <>{rel.txt}<small>{rel.implica}</small></>}</Dato>}
        {todo && activa && c.relacion === 'planilla' && <>{casilla('seguro', 'Aviso al seguro hecho', c.aviso_seguro_en)}{casilla('caja', 'Aviso a la Caja hecho', c.aviso_caja_en)}</>}
        {f.contratos.length > 1 && <details><summary>Períodos anteriores ({f.contratos.length - 1})</summary><ul className="per-hist">{f.contratos.slice(1).map(x => <li key={x.ingreso}>Del {fechaTxt(x.ingreso)} al {fechaTxt(x.salida)}{x.salida_motivo && <small>{x.salida_motivo}</small>}</li>)}</ul></details>}
      </Seccion>

      <Seccion titulo="Tarifa" accion={todo && activa && <Boton variante="texto" onClick={() => setAbierta('tarifa')}>{f.tarifas.length ? 'Cambiar' : 'Cargar'}</Boton>}>
        {rige ? <p className="per-tarifa"><b>{tarifaTxt(rige)}</b><small>Desde el {fechaTxt(rige.desde)}</small></p>
          : f.tarifas.length === 0 && <p className="per-vacio">{todo ? 'Sin cargar' : 'La define el dueño.'}</p>}
        {otras.length > 0 && <ul className="per-hist">{otras.filter(t => t.desde > f.hoy || t.rige).map(t => <li key={t.n}>{tarifaTxt(t)}{t.puesto && ` en ${t.puesto}`}<small>{t.desde > f.hoy ? 'Va a regir' : 'Rige'} desde el {fechaTxt(t.desde)}</small></li>)}</ul>}
        {rige && activa && <ComparaMinimo minimo={f.minimo} porHora={rige.por_hora} fijo={rige.fijo} />}
        {otras.some(t => t.desde <= f.hoy && !t.rige) && <details><summary>Tarifas anteriores</summary><ul className="per-hist">{otras.filter(t => t.desde <= f.hoy && !t.rige).map(t => <li key={t.n}>{tarifaTxt(t)}{t.puesto && ` en ${t.puesto}`}<small>Desde el {fechaTxt(t.desde)}{t.por && `. La cargó ${t.por}`}</small></li>)}</ul></details>}
      </Seccion>

      {todo && <Seccion titulo="Cuenta para pagarle" accion={<Boton variante="texto" onClick={() => setAbierta('banco')}>{f.banco?.length ? 'Cambiar' : 'Cargar'}</Boton>}>
        {!confirmada && !espera && <p className="per-vacio">Sin cargar</p>}
        {confirmada && <DatosCuenta c={confirmada} />}
        {espera && <Aviso tipo="atencion" titulo={confirmada ? 'Cuenta nueva por confirmar' : 'Por confirmar'}>
          <DatosCuenta c={espera} />
          <small className="est-nota">La cargó {espera.por ?? 'alguien'} el {fechaTxt(dateCR(espera.en))}.{confirmada && ' Hasta que se confirme, vale la anterior.'}</small>
          {(f.es_mia || espera.la_cargue) && <p>{f.es_mia ? 'Es tu cuenta: la tiene que confirmar otra persona.' : 'La cargaste vos: la tiene que confirmar otra persona, el dueño o el contador.'}</p>}
          <span className="hor-fila-botones">{!f.es_mia && !espera.la_cargue && <Boton disabled={ocupado} onClick={() => void hacer(() => confirmarBanco(f.id, local, espera.id, true))}>La revisé: confirmar</Boton>}<Boton variante="texto" disabled={ocupado} onClick={() => void hacer(() => confirmarBanco(f.id, local, espera.id, false))}>No vale</Boton></span>
        </Aviso>}
      </Seccion>}

      {todo && f.empleados.length + (f.sumables?.length ?? 0) > 1 && <Seccion titulo="Una sola ficha" accion={(f.sumables?.length ?? 0) > 0 && <Boton variante="texto" onClick={() => setAbierta('juntar')}>Juntar otra</Boton>}>
        {f.empleados.length > 1 ? <ul className="per-hist">{f.empleados.map(e => <li key={e.id}>{e.nombre} · {puestoTxt(e.rol)}{!e.activo && ' (inactiva)'}</li>)}</ul> : <p className="est-nota">Si esta persona figura dos veces en Empleados, juntala acá.</p>}
      </Seccion>}

      {(f.cambios?.length ?? 0) > 0 && <details className="per-seccion"><summary>Historial</summary><ul className="hor-historial">{f.cambios!.map((x, i) => <li key={i}><strong>{cambioTxt(x)}</strong>{x.motivo && <span>«{x.motivo}»</span>}<small>{x.por} · {fechaTxt(dateCR(x.en))}</small></li>)}</ul></details>}

      <div className="per-pie">
        {activa && !todo && !viva && !f.es_mia && <Boton variante="peligro" detalle="La confirma el dueño o el contador. Mientras tanto sigue activa." onClick={() => setAbierta('pedir')}>Pedir la baja</Boton>}
        {activa && todo && !viva && f.es_mia && <Boton variante="peligro" detalle="La confirma otra persona. Mientras tanto seguís activo." onClick={() => setAbierta('pedir')}>Pedir mi baja</Boton>}
        {activa ? todo && !viva && puede && <Boton variante="peligro" detalle="La ficha no se borra: queda de baja y se puede reactivar." onClick={() => setAbierta('baja')}>Dar de baja</Boton>
          : f.es_mia ? <p className="est-nota">Es tu ficha: la reactiva otra persona.</p> : <Boton variante="primario" onClick={() => setAbierta('volver')}>Volvió a trabajar</Boton>}
      </div>

      {abierta === 'contacto' && <Formulario<FichaOMisma> {...comun} titulo="Contacto" boton="Guardar" inicial={{ telefono: f.telefono ?? '', emergencia_nombre: f.emergencia_nombre ?? '', emergencia_telefono: f.emergencia_telefono ?? '' }}
        campos={[{ k: 'telefono', txt: 'Teléfono', tipo: 'tel', largo: 25 }, { k: 'emergencia_nombre', txt: 'En una emergencia, llamar a', largo: 80 }, { k: 'emergencia_telefono', txt: 'Teléfono de esa persona', tipo: 'tel', largo: 25 }]}
        revisar={v => errorTelefono(v.telefono) ?? errorTelefono(v.emergencia_telefono) ?? (v.emergencia_nombre.trim().length === 1 ? 'Escribí el nombre del contacto de emergencia.' : null)}
        onGuardar={(v, otra) => oLeer(guardarDatos(f.id, local, f.version, v, otra))} />}
      {abierta === 'datos' && <Formulario<FichaOMisma> {...comun} titulo="Datos personales" boton="Guardar" inicial={{ nombre_completo: f.nombre_completo ?? '', documento: f.documento ?? '', documento_vence: f.documento_vence ?? '', nacimiento: f.nacimiento ?? '' }}
        campos={[{ k: 'nombre_completo', txt: 'Nombre completo, como en el documento' }, { k: 'documento', txt: 'Cédula, DIMEX o pasaporte', largo: 40 }, { k: 'documento_vence', txt: 'Vence', tipo: 'date' }, { k: 'nacimiento', txt: 'Fecha de nacimiento', tipo: 'date', max: f.hoy }]}
        revisar={v => (v.nombre_completo.trim() && v.nombre_completo.trim().length < 3 ? 'Escribí el nombre completo.' : errorDocumento(v.documento))}
        onGuardar={(v, otra) => oLeer(guardarDatos(f.id, local, f.version, v, otra))} />}
      {abierta === 'trabajo' && <Formulario<FichaPersona> {...comun} titulo="Trabajo" boton="Guardar" inicial={{ ingreso: c.ingreso, relacion: c.relacion ?? '', motivo: '' }}
        campos={[{ k: 'ingreso', txt: 'Trabaja desde', tipo: 'date' }, { k: 'relacion', txt: 'Tipo de relación', opciones: [...(c.relacion ? [] : [{ v: '', txt: 'Sin definir' }]), ...(Object.keys(RELACION) as Relacion[]).map(r => ({ v: r, txt: RELACION[r].txt }))] },
          { k: 'motivo', txt: c.relacion ? 'Por qué cambia' : 'Por qué cambia la fecha (si la cambiás)', largo: 300 }]}
        extra={v => v.relacion && <p className="est-nota">{RELACION[v.relacion as Relacion].implica}</p>}
        revisar={v => (!v.ingreso ? 'Elegí desde cuándo trabaja.' : (v.ingreso !== c.ingreso || (c.relacion && v.relacion !== c.relacion)) && v.motivo.trim().length < 3 ? 'Escribí por qué cambia.' : null)}
        onGuardar={v => oLeer(guardarContrato(f.id, local, f.version, v.ingreso, (v.relacion || null) as Relacion | null, v.motivo.trim() || null))} />}
      {abierta === 'tarifa' && <Formulario<FichaPersona> {...comun} titulo={f.tarifas.length ? 'Tarifa nueva' : 'Cargar la tarifa'} boton="Guardar"
        nota={f.tarifas.length ? 'La anterior queda guardada y sigue valiendo hasta el día antes.' : `Es la primera: rige desde que entró, el ${fechaTxt(c.ingreso)}.`}
        inicial={{ hora: rige?.por_hora != null ? String(rige.por_hora).replace('.', ',') : '', fijo: rige?.fijo != null ? String(rige.fijo).replace('.', ',') : '', desde: f.tarifas.length ? '' : c.ingreso, puesto: '' }}
        campos={[{ k: 'hora', txt: 'Paga por hora, en colones', tipo: 'plata' }, { k: 'fijo', txt: 'Fijo por quincena, en colones', tipo: 'plata', nota: 'Dejá vacío lo que no va.' },
          ...(f.tarifas.length ? [{ k: 'desde', txt: 'Rige desde', tipo: 'date' as const, min: c.ingreso }] : []),
          ...(f.tarifas.some(t => !t.puesto) && f.puestos.length > 1 ? [{ k: 'puesto', txt: 'Vale para', opciones: [{ v: '', txt: 'Todos sus puestos' }, ...f.puestos.map(p => ({ v: p.id, txt: `Solo ${p.nombre}` }))] }] : [])]}
        extra={v => { const h = leerMonto(v.hora), x = leerMonto(v.fijo); return (h || x) && <ComparaMinimo alCargar minimo={f.minimo} porHora={h || null} fijo={x || null} /> }}
        revisar={v => { const h = leerMonto(v.hora), x = leerMonto(v.fijo); return h === null && x === null ? 'Escribí cuánto se le paga.' : errorMontos(h, x) ? errorMontos(h, x) : !v.desde ? 'Elegí desde cuándo rige.' : null }}
        onGuardar={v => oLeer(guardarTarifa(f.id, local, f.version, leerMonto(v.hora), leerMonto(v.fijo), v.desde, v.puesto || null))} />}
      {abierta === 'banco' && <Formulario<FichaPersona> {...comun} titulo="Cuenta para pagarle" boton="Guardar" nota="Queda por confirmar. La confirma otra persona, el dueño o el contador: no quien la cargó." inicial={{ banco: '', cuenta: '', titular: '' }}
        campos={[{ k: 'banco', txt: 'Banco', largo: 60 }, { k: 'cuenta', txt: 'Cuenta IBAN', largo: 45 }, { k: 'titular', txt: 'Titular, tal cual figura en el banco' }]}
        revisar={v => (v.banco.trim().length < 2 ? 'Escribí el banco.' : errorCuenta(v.cuenta) ?? (v.titular.trim().length < 3 ? 'Escribí el titular.' : null))}
        onGuardar={v => guardarBanco(f.id, local, v.banco, v.cuenta, v.titular)} />}
      {abierta === 'juntar' && <Formulario<FichaPersona> {...comun} titulo="Es la misma persona" boton="Juntar" nota="Las dos filas de Empleados siguen existiendo; la ficha, la tarifa y la cuenta pasan a ser una sola. Si había una cuenta confirmada, se vuelve a confirmar. No se puede separar desde la app." inicial={{ otra: '' }}
        campos={[{ k: 'otra', txt: `${f.nombre} es también`, opciones: [{ v: '', txt: 'Elegí a quién' }, ...(f.sumables ?? []).map(e => ({ v: e.id, txt: `${e.nombre} · ${puestoTxt(e.rol)}${e.activo ? '' : ' (inactiva)'}${e.otro_local ? ' (otro local)' : ''}` }))] }]}
        revisar={v => (v.otra ? null : 'Elegí a quién.')} onGuardar={v => juntar(f.id, local, v.otra)} />}
      {abierta === 'baja' && <Formulario<FichaPersona> {...comun} peligro titulo={`Dar de baja a ${f.nombre}`} boton="Dar de baja" nota="Hasta el último día, inclusive, sigue activa en Propinas, Horarios y Conteo. Si tiene cuenta para entrar a la app, cortala aparte en Admin → Usuarios." inicial={{ salida: f.hoy, motivo: '' }}
        campos={camposBaja} revisar={v => errorBaja(v.salida, v.motivo, c.ingreso, f.hoy)} onGuardar={v => oLeer(darBaja(f.id, local, v.salida, v.motivo.trim()))} />}
      {abierta === 'pedir' && <Formulario<FichaPersona> {...comun} titulo={f.es_mia ? 'Pedir mi baja' : `Pedir la baja de ${f.nombre}`} boton="Pedir la baja" nota="La confirma otra persona, el dueño o el contador. Hasta el último día, inclusive, sigue activa en Propinas, Horarios y Conteo." inicial={{ salida: f.hoy, motivo: '' }}
        campos={camposBaja} revisar={v => errorBaja(v.salida, v.motivo, c.ingreso, f.hoy)} onGuardar={v => oLeer(pedirBaja(f.id, local, v.salida, v.motivo.trim()))} />}
      {abierta === 'corregir' && viva && <Formulario<FichaPersona> {...comun} titulo={todo && pedida ? 'Confirmar con otra fecha' : 'Corregir la baja'} boton={todo && pedida ? 'Confirmar' : 'Guardar'} nota="Queda en el historial quién la corrigió." inicial={{ salida: viva.salida, motivo: viva.motivo ?? '' }}
        campos={camposBaja} revisar={v => errorBaja(v.salida, v.motivo, c.ingreso, f.hoy)} onGuardar={v => oLeer(corregirBaja(f.id, local, viva.id, v.salida, v.motivo.trim()))} />}
      {abierta === 'rechazar' && pedida && <Formulario<FichaPersona> {...comun} titulo="Rechazar la baja" boton="Rechazar" nota="Sigue activa. Quien la pidió va a leer el porqué." inicial={{ porque: '' }}
        campos={[{ k: 'porque', txt: 'Por qué no', largo: 300 }]} revisar={v => (v.porque.trim().length < 3 ? 'Escribí por qué no.' : null)} onGuardar={v => oLeer(resolverBaja(f.id, local, pedida.id, 'rechazar', v.porque.trim()))} />}
      {abierta === 'volver' && <Formulario<FichaPersona> {...comun} titulo={`${f.nombre} volvió`} boton="Reactivar" nota="Es la misma ficha. La relación, los avisos y la tarifa se vuelven a revisar." inicial={{ ingreso: f.hoy }}
        campos={[{ k: 'ingreso', txt: 'Trabaja de nuevo desde', tipo: 'date' }]} revisar={v => (v.ingreso ? null : 'Elegí desde cuándo.')} onGuardar={v => reactivar(f.id, local, v.ingreso)} />}
    </div>
  )
}

function Seccion({ titulo, accion, children }: { titulo: string; accion?: ReactNode; children: ReactNode }) {
  return <section className="per-seccion" aria-label={titulo}><header><h3>{titulo}</h3>{accion}</header>{children}</section>
}
function Dato({ txt, children }: { txt: string; children: ReactNode }) {
  return <div className="per-dato"><span className="est-etq">{txt}</span><span>{children || <i>Falta</i>}</span></div>
}
function DatosCuenta({ c }: { c: { banco: string; cuenta: string; titular: string } }) {
  return <div className="per-cuenta"><b>{cuentaTxt(c.cuenta)}</b><span>{c.banco} · {c.titular}</span></div>
}
/** Casilla con fecha: marcarla pone hoy; la fecha se corrige al lado. */
function Casilla({ txt, fecha, hoy, ocupado, onMarcar }: { txt: string; fecha: string | null; hoy: string; ocupado: boolean; onMarcar: (fecha: string | null) => void }) {
  return (
    <div className="per-casilla">
      <label><input type="checkbox" checked={fecha !== null} disabled={ocupado} onChange={e => onMarcar(e.target.checked ? hoy : null)} /> {txt}</label>
      {fecha && <input type="date" aria-label={`Fecha: ${txt}`} value={fecha} max={hoy} disabled={ocupado} onChange={e => { if (e.target.value && e.target.value <= hoy && e.target.value > '2000') onMarcar(e.target.value) }} />}
    </div>
  )
}
