#!/usr/bin/env python3
"""
Mutación de la medición base (PR 1 de la ola 1, pieza 6 de SPEC-contenido-por-unidad): rompe cada contador de
`medirBase` (y el lector del JSON compacto) de a uno, corre `medirIngesta.test.ts` y exige que caiga al menos un caso.
Restaura el archivo siempre. Uso (desde la raíz del repo):

  python3 scripts/contenido/mutar_base.py

Sale con código 1 si alguna mutación sobrevive o si un texto a mutar ya no está (el archivo cambió: actualizar la lista).
"""
from __future__ import annotations
import subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MI = 'scripts/contenido/medirIngesta.ts'
PRUEBA = 'scripts/contenido/medirIngesta.test.ts'

# (contador, texto original, texto mutado) — todos en medirIngesta.ts
MUTACIONES: list[tuple[str, str, str]] = [
    ('(a) regla de producto', 'if (rp) b.reglas.conReglaProducto += w', 'if (rc) b.reglas.conReglaProducto += w'),
    ('(a) regla de cuenta', 'const rc = conCuenta.has(', 'const rc = false && conCuenta.has('),
    ('(a) %', 'b.reglas.pct = pct(b.reglas.conRegla, b.reglas.lineas)', 'b.reglas.pct = pct(b.reglas.conReglaProducto, b.reglas.lineas)'),
    ('(b) sin regla mira las dos', 'if (!rp && !rc) {', 'if (!rp) {'),
    ('(b) completas', 'if (propuestaCompleta(p)) b.lote.completas += w', "if (p.tipo !== 'nada') b.lote.completas += w"),
    ('(b) entran en el lote', 'if (entraEnLote(l, i)) b.lote.entran += w', 'if (propuestaCompleta(p)) b.lote.entran += w'),
    ('(c) no_aplica aparte', "b.articulos.noAplica += 1\n    else if (!p.unidad_base)", "b.articulos.noAplica += 1\n    if (!p.unidad_base)"),
    ('(c) sin unidad base', 'else if (!p.unidad_base) b.articulos.sinUnidadBase += 1', 'else if (true) b.articulos.sinUnidadBase += 1'),
    ('(d) líquida en g', "p.unidad_base === 'g') b.baseRara.liquidaEnG += 1", "p.unidad_base === 'ml') b.baseRara.liquidaEnG += 1"),
    ('(d) alimento en ml', "if (p.categoria === 'alimentos' && p.unidad_base === 'ml')", "if (p.unidad_base === 'ml')"),
    ('(e) «onzas» también es oz', 'const RE_OZ = /(^|[^a-z])(oz|onz|onzas?)(?![a-z])/', 'const RE_OZ = /(^|[^a-z])(oz)(?![a-z])/'),
    ('(e) «1 GL» con espacio', r"const RE_GL = /\d+(?:[.,]\d+)?\s*gl(?![a-z])/", r"const RE_GL = /\d+gl(?![a-z])/"),
    ('(e) da contenido', "return c.factorPropuesto !== null && c.base !== 'ud'", 'return true'),
    ('(f) solo unidad de empaque', "if (UC_EMPAQUE.has(normalizar(l.unidad_comercial) ?? '') && (p.tipo", 'if ((p.tipo'),
    ('(f) factor 1 en la propuesta', 'p.factor === 1) b.empaqueFactor1.propuestas += w', 'p.factor !== null) b.empaqueFactor1.propuestas += w'),
    ('(f) factor 1 en la regla', 'if (UC_EMPAQUE.has(r.unidad) && r.factor === 1)', 'if (UC_EMPAQUE.has(r.unidad))'),
    ('(g) pares', 'mismoNombre.pares += (c * (c - 1)) / 2', 'mismoNombre.pares += c - 1'),
    ('(g) con nombreNuevo()', 'const n = normalizar(nombreNuevo(p.nombre))', 'const n = normalizar(p.nombre)'),
    ('(h) alias de caja', "const conAliasCaja = (u: string) => (ALIAS_CAJA.has(u.replace(/\\.$/, '')) ? 'caja' : u)", 'const conAliasCaja = (u: string) => u'),
    ('(h) más de una unidad', 'if (us.size < 2) continue', 'if (us.size < 1) continue'),
    ('(h) quedan en una', 'if (unidas === 1) b.codigos.quedanEnUna += 1', 'if (unidas <= 2) b.codigos.quedanEnUna += 1'),
    ('(h) unidades de las reglas', '    anotarUnidad(r.location_id, r.proveedor, r.codigo_comercial, r.unidad)\n', ''),
    ('lector: contenido_origen', 'contenido_origen: txt(f[9])', 'contenido_origen: txt(f[7])'),
    ('lector: unidad_base', "unidad_base: (txt(f[7]) as ProductoIngesta['unidad_base']) ?? null", 'unidad_base: null'),
    ('lector: Servicios', "cuentaServicios: c.servicios ? 'servicios' : null", 'cuentaServicios: null'),
]


def correr() -> bool:
    r = subprocess.run(['npx', 'vitest', 'run', PRUEBA], cwd=RAIZ, capture_output=True, text=True)
    return r.returncode == 0


def main() -> int:
    if not correr():
        print('Las pruebas ya fallan sin mutar: arreglar antes.')
        return 1
    ruta = RAIZ / MI
    texto = ruta.read_text()
    vivas = 0
    for nombre, original, mutado in MUTACIONES:
        if texto.count(original) != 1:
            print(f'✗ {nombre}: el texto a mutar no está (o está más de una vez) en {MI}')
            vivas += 1
            continue
        try:
            ruta.write_text(texto.replace(original, mutado))
            murio = not correr()
        finally:
            ruta.write_text(texto)
        print(f"{'✓' if murio else '✗ SOBREVIVE'} {nombre}")
        vivas += 0 if murio else 1
    print(f'{len(MUTACIONES) - vivas} de {len(MUTACIONES)} mutaciones caen')
    return 1 if vivas else 0


if __name__ == '__main__':
    sys.exit(main())
