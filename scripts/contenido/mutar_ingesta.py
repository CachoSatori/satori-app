#!/usr/bin/env python3
"""
Mutación de la pieza 2 de SPEC-contenido-por-unidad (guardas en la ingesta): rompe cada conexión de la guarda de a una,
corre las pruebas de la pieza y exige que caiga al menos una. Restaura el archivo siempre. Uso (desde la raíz del repo):

  python3 scripts/contenido/mutar_ingesta.py

Sale con código 1 si alguna mutación sobrevive o si un texto a mutar ya no está (el archivo cambió: actualizar la lista).
"""
from __future__ import annotations
import subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
PF = 'src/modules/inventario/InvPorFactura.tsx'
PR = 'src/modules/inventario/InvProductos.tsx'
LC = 'src/modules/inventario/InvLineasCostos.tsx'
AG = 'src/modules/inventario/AvisoGuarda.tsx'
GI = 'src/shared/fe/guardaIngesta.ts'
API = 'src/shared/api/invCompras.ts'
PRUEBAS = [
    'src/shared/fe/contenidoArticulo.test.ts', 'src/shared/fe/guardaIngesta.test.ts', 'src/shared/api/invCompras.asociarIgual.test.ts',
    'src/modules/inventario/InvGuardaIngesta.render.test.tsx', 'src/modules/inventario/InvFactorDescripcion.render.test.tsx',
    'src/modules/inventario/InvPorFactura.render.test.tsx', 'src/modules/inventario/InvProductos.render.test.tsx',
    'src/modules/inventario/InvLineasCostos.render.test.tsx', 'scripts/contenido/medirIngesta.test.ts',
]

MUTACIONES: list[tuple[str, str, str, str]] = [
    ('Por factura: sin guarda', PF, "(r.pendiente ? guardaDePropuesta(r, propuestaDe(r.grupo), id => prodPorId.get(id)) : null)", 'null'),
    ('Por factura: el lote no mira la guarda', PF, "id => prodPorId.get(id)?.unidad, guardaDe(r))) aAceptar.push(it)", "id => prodPorId.get(id)?.unidad, null)) aAceptar.push(it)"),
    ('Por factura: «Aceptar esta» aunque haya aviso', PF, "{p && onAceptarEsta && !guarda?.fueraDeLote && <button", "{p && onAceptarEsta && <button"),
    ('Por factura: anota «Asociar igual» aunque falle', PF, "igual && !r.frenoEn && r.hechas > 0 ?", "igual ?"),
    ('Por factura: no anota «Asociar igual»', PF, "const reg = igual && !r.frenoEn && r.hechas > 0 ? await registrarAsociarIgual(igual.linea, igual.producto, igual.aviso) : null",
     "const reg = null as { registrado: boolean } | null"),
    ('Productos → Cambiar: sin guarda', PR, "? guardaDeLinea('a_mano', r, productos.find(x => x.id === prop.producto_id), prop.factor) : null", "? null : null"),
    ('Foto: sin guarda', LC, "? guardaDeLinea('foto',", "? null && guardaDeLinea('foto',"),
    ('Foto: «Confirmar» aunque haya aviso', LC, "{destino && !(destino === 'producto' && guarda?.fueraDeLote) && <button", "{destino && <button"),
    ('Aviso: sin segundo toque', AG, "onClick={() => setSeguro(true)}>Asociar igual</button>", "onClick={() => onAsociarIgual()}>Asociar igual</button>"),
    ('Adaptador: el lote ignora la guarda', GI, "if (g?.fueraDeLote) return 'guarda'", ''),
    ('Adaptador: a mano tomado como Por factura', GI, "p.origen === 'manual' ? 'a_mano' : 'por_factura'", "'por_factura'"),
    ('Adaptador: aviso «ambos» mal', GI, "r.contenido && r.nombre ? 'ambos' :", ''),
    ('API: no recuerda que la 219 no está', API, "asociarIgualNoExiste = true", "asociarIgualNoExiste = false"),
    ('API: dice que dejó fila con error', API, "if (!error) return { registrado: true }", "return { registrado: true }"),
]


def correr() -> bool:
    r = subprocess.run(['npx', 'vitest', 'run', *PRUEBAS], cwd=RAIZ, capture_output=True, text=True)
    return r.returncode == 0


def main() -> int:
    if not correr():
        print('Las pruebas ya fallan sin mutar: arreglar antes.')
        return 1
    vivas = 0
    for nombre, archivo, original, mutado in MUTACIONES:
        ruta = RAIZ / archivo
        texto = ruta.read_text()
        if texto.count(original) != 1:
            print(f'✗ {nombre}: el texto a mutar no está (o está más de una vez) en {archivo}')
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
