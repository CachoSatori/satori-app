#!/usr/bin/env python3
"""
Mutación de la pieza 1 de SPEC-contenido-por-unidad: rompe cada regla de `contenidoArticulo.ts` (y la separación de
UC_ENVASE en `contenidoDelDetalle.ts`) de a una, corre `contenidoArticulo.test.ts` y exige que caiga al menos un caso.
Restaura el archivo siempre. Uso (desde la raíz del repo):

  python3 scripts/contenido/mutar_contenido.py

Sale con código 1 si alguna mutación sobrevive o si un texto a mutar ya no está (el archivo cambió: actualizar la lista).
"""
from __future__ import annotations
import subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
ART = 'src/shared/fe/contenidoArticulo.ts'
DET = 'src/shared/fe/contenidoDelDetalle.ts'
PRUEBA = 'src/shared/fe/contenidoArticulo.test.ts'

# (nombre de la regla, archivo, texto original, texto mutado)
MUTACIONES: list[tuple[str, str, str, str]] = [
    ('tolerancia 1 %', ART, 'Math.max(a, b) * TOLERANCIA_PRESENTACION', 'Math.max(a, b) * 0.5'),
    ('cociente = una pieza', ART, 'if (!paquete && !dentro(porStock, c.porUnidad))', 'if (false)'),
    ('empaque no es contenido (ud/botella)', ART, "if (!paquete) return nada(`${c.lectura} es el empaque", "if (false) return nada(`${c.lectura} es el empaque"),
    ('empaque ÷ factor (paquete)', ART, "return { base: 'ud', contenido: redondearBase(c.factorPropuesto / factor)", "return { base: 'ud', contenido: redondearBase(c.factorPropuesto)"),
    ('onza líquida en bebidas', ART, 'if (esOnza(c) && BEBIDAS.has(articulo.categoria))', 'if (false)'),
    ('CABYS no alimentario no lee', ART, 'const s = noAlimento', 'const s = false'),
    ('unidad comercial como texto (R-I4)', ART, "    if (c.factorPropuesto !== null) agregar('unidad_comercial', c)", '    if (false) agregar(\'unidad_comercial\', c)'),
    ('barra de la unidad comercial', ART, "'$1 $2')", "'$1/$2')"),
    ('ventana de 90 días', ART, 'd >= 0 && d < dias', 'd >= 0 && d <= dias'),
    ('más reciente primero', ART, '(a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1', '(a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1'),
    ('lectura del nombre', ART, 'if (delNombre) lecturas.push(delNombre)', ''),
    ('lecturas que no coinciden → baja', ART, 'if (gs.length > 1) {', 'if (false) {'),
    ('independientes: distinta llave o proveedor', ART, 'llaves.size >= 2', 'llaves.size >= 1'),
    ('independientes: detalle + unidad comercial', ART, "(det.length > 0 && fe.some(l => l.fuente === 'unidad_comercial'))", 'false'),
    ('independientes: el lector ya da alta', ART, "det.some(l => l.confianzaLector === 'alta')", 'false'),
    ('alta exige CABYS de alimento', ART, 'independientes && alimento && !empaque', 'independientes && !empaque'),
    ('el empaque nunca es alta', ART, 'independientes && alimento && !empaque', 'independientes && alimento'),
    ('la factura antes que el nombre', ART, 'const rep = fe[0] ?? g[0]', 'const rep = g[g.length - 1]'),
    ('botones de insumos', ART, 'if (esInsumo(articulo, lineas)) return [NO_VA', 'if (false) return [NO_VA'),
    ('botones habituales (D4)', ART, 'if (hab) return', 'if (false) return'),
    ('artículo de medida: base fija', ART, "if (fija) return { estado: 'medida'", "if (false) return { estado: 'medida'"),
    ('«no va en recetas» no se propone', ART, "articulo.contenido_origen === 'no_aplica'", 'false'),
    ('guarda: clase distinta', ART, 'if (a.base !== b.base) {', 'if (false) {'),
    ('guarda: artículo de medida solo clase', ART, 'if (b0.medida) return null', ''),
    ('guarda: medida con tamaño en el nombre', ART, 'if (fija) return delNombre() ?? {', 'if (fija) return {'),
    ('guarda: medida antes que la base guardada', ART, "  if (fija) return delNombre() ?? { base: fija.base, cantidad: fija.contenido, onzas: null, medida: true, delNombre: false }\n  if (a.unidad_base && a.contenido_base) return { base: a.unidad_base, cantidad: a.contenido_base, onzas: null, medida: false, delNombre: false }",
     "  if (a.unidad_base && a.contenido_base) return { base: a.unidad_base, cantidad: a.contenido_base, onzas: null, medida: false, delNombre: false }\n  if (fija) return delNombre() ?? { base: fija.base, cantidad: fija.contenido, onzas: null, medida: true, delNombre: false }"),
    ('guarda: tolerancia en cantidad', ART, 'if (dentro(a.cantidad, b.cantidad)) return null', 'if (a.cantidad === b.cantidad) return null'),
    ('guarda: onza líquida', ART, 'p.onzas !== null && otro.base === \'ml\'', 'false'),
    ('guarda: unidad comercial', ART, 'if (uc) c = contenidoDelDetalle(uc, null, null, l.cabys)', ''),
    ('guarda: factor en paquete', ART, 'const f = factor !== null && factor > 0 ? factor : 1', 'const f = 1'),
    ('guarda: contenido guardado primero', ART, 'if (a.unidad_base && a.contenido_base) return { base: a.unidad_base', 'if (false) return { base: a.unidad_base'),
    ('guarda: contra el nombre si no hay contenido', ART, "    if (c.factorPropuesto === null || c.base === 'ud') return null\n    const cantidad = a.unidad", "    if (true) return null\n    const cantidad = a.unidad"),
    ('aviso: coincideNombre manda', ART, 'if (coincideNombre(d, articulo.nombre)) return null', ''),
    ('aviso: umbral (≥ no avisa)', ART, 'if (similitud(d, articulo.nombre) >= umbral) return null', 'if (similitud(d, articulo.nombre) > umbral) return null'),
    ('aviso de nombre saca del lote', ART, 'const aviso = contenido !== null || nombre !== null', 'const aviso = contenido !== null'),
    ('guarda de contenido saca del lote', ART, 'const aviso = contenido !== null || nombre !== null', 'const aviso = nombre !== null'),
    ('punto de entrada desconocido', ART, "throw new Error(`guardaPresentacion: punto", "void (`guardaPresentacion: punto"),
    ('revisar factor: solo hacia medida', ART, 'r.factor === 1 && baseDeUnidad(articulo.unidad)', 'r.factor === 1'),
    ('revisar asociación: sin palabras en común', ART, '![...D].some(w => P.has(w))', '[...D].some(w => P.has(w))'),
    ('313: envase de una pieza ≠ multipack', DET, 'if (m > 1) return resultado({ confianza: \'baja\', porque: `la unidad comercial es un envase', 'if (false) return resultado({ confianza: \'baja\', porque: `la unidad comercial es un envase'),
    ('313: UC_ENVASE fuera de UC_EMPAQUE', DET, "'display'])", "'display', 'lata'])"),
]


def corre() -> bool:
    r = subprocess.run(['npx', 'vitest', 'run', PRUEBA], cwd=RAIZ, capture_output=True, text=True)
    return r.returncode == 0


def main() -> int:
    if not corre():
        print('la prueba no está verde sin mutar: arreglala primero')
        return 1
    caidas, total, fallas = 0, 0, []
    for nombre, archivo, orig, mut in MUTACIONES:
        p = RAIZ / archivo
        texto = p.read_text()
        total += 1
        if texto.count(orig) != 1:
            fallas.append(f'{nombre}: el texto a mutar aparece {texto.count(orig)} veces')
            continue
        try:
            p.write_text(texto.replace(orig, mut))
            verde = corre()
        finally:
            p.write_text(texto)
        if verde:
            fallas.append(f'{nombre}: SOBREVIVE')
        else:
            caidas += 1
        print(f"{'cae' if not verde else 'VIVE'} · {nombre}")
    print(f'MUTACIONES: {caidas}/{total} caen')
    for f in fallas:
        print('  ✗', f)
    return 0 if caidas == total else 1


if __name__ == '__main__':
    sys.exit(main())
