// Respuesta GRABADA FICTICIA de GET https://api.hacienda.go.cr/fe/ae?identificacion=<cédula> (contrato de las pruebas).
// ⚠️ Los nombres de campos siguen la forma pública conocida de /fe/ae, pero NO se confirmaron con una llamada real: el
// proxy de la sesión que escribió esto no deja salir a api.hacienda.go.cr. Confirmarlos en staging antes de prender
// HACIENDA_ACTIVO (pendiente del PR 2). Nombre, cédula y actividades son inventados.

export const CED_FICTICIA = '3101000099'
export const NOMBRE_FICTICIO = 'DISTRIBUIDORA FICTICIA DEL PACIFICO SOCIEDAD ANONIMA'

export const RESPUESTA_OK = {
  nombre: NOMBRE_FICTICIO,
  tipoIdentificacion: '02',
  regimen: { codigo: 1, descripcion: 'Régimen General' },
  situacion: { moroso: 'NO', omiso: 'NO', estado: 'Inscrito', administracionTributaria: 'Ficticia' },
  actividades: [
    { estado: 'A', tipo: 'P', codigo: '000001', descripcion: 'ACTIVIDAD FICTICIA PRINCIPAL' },
    { estado: 'A', tipo: 'S', codigo: '000002', descripcion: 'ACTIVIDAD FICTICIA SECUNDARIA' },
  ],
}

export const RESPUESTA_NO_INSCRITO = {
  ...RESPUESTA_OK,
  situacion: { moroso: 'NO', omiso: 'NO', estado: 'No inscrito', administracionTributaria: 'Ficticia' },
}
