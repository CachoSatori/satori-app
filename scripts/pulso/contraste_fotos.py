#!/usr/bin/env python3
"""Pulso · contraste del texto blanco sobre las fotos del set (correr cada vez que cambian las fotos o el velo).

Para cada foto de src/modules/pulso/fotos/ toma el MISMO encuadre del post (4:5, object-fit: cover, object-position
50% 65%, a 390 px) y la zona del texto (el 34 % de arriba, donde va la tarjeta). La parte en franjas horizontales y, en
cada una, aplica el velo de pulso.css a esa altura y mide el percentil 95 de luminancia (WCAG). Informa:
  · «sin sombra»: el peor contraste de las franjas con blanco, solo con el velo;
  · «con sombra (estimado)»: lo mismo suponiendo que el halo de text-shadow oscurece ~70 % alrededor de la letra.
    Es una ESTIMACIÓN (la sombra no es un fondo parejo): sirve para comparar fotos, no reemplaza mirar la captura.
AA (texto chico) = 4,5:1. Sale con código 1 si alguna foto queda bajo 4,5:1 aun con la sombra estimada.

Uso: python3 -I scripts/pulso/contraste_fotos.py   (necesita Pillow y numpy; no corre en el gate)
"""
import glob
import os
import sys

import numpy as np
from PIL import Image

# El velo de .pulso-velo en pulso.css: (alpha, fracción del alto).
VELO = [(0.60, 0.00), (0.55, 0.32), (0.0, 0.42)]
HALO = 0.70            # oscurecimiento estimado del halo de text-shadow alrededor de la letra
ZONA = 0.34
W, H, POS_Y = 390, 487.5, 0.65
FRANJAS = 12


def lineal(c):
    c = c / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def alfa(y):
    return float(np.interp(y, [s[1] for s in VELO], [s[0] for s in VELO]))


def main() -> int:
    raiz = os.path.join(os.path.dirname(__file__), '..', '..', 'src', 'modules', 'pulso', 'fotos')
    malas = []
    for f in sorted(glob.glob(os.path.join(raiz, '*.jp*g'))):
        im = np.asarray(Image.open(f).convert('RGB')).astype(float)
        h, w, _ = im.shape
        s = max(W / w, H / h)
        off = POS_Y * (h * s - H)
        y0, y1 = off / s, (off + H) / s
        L = lineal(im[int(y0):int(y0 + ZONA * (y1 - y0))])
        Y = 0.2126 * L[..., 0] + 0.7152 * L[..., 1] + 0.0722 * L[..., 2]
        paso = max(1, Y.shape[0] // FRANJAS)
        sin, con = 99.0, 99.0
        for b in range(0, Y.shape[0], paso):
            franja = Y[b:b + paso]
            a = alfa((b + franja.shape[0] / 2) / (y1 - y0))
            p95 = np.percentile((1 - a) * franja, 95)
            sin = min(sin, 1.05 / (p95 + 0.05))
            con = min(con, 1.05 / ((1 - HALO) * p95 + 0.05))
        marca = '' if con >= 4.5 else '  ← BAJO AA aun con sombra'
        if con < 4.5:
            malas.append(os.path.basename(f))
        print(f'{os.path.basename(f):32s} sin sombra {sin:4.1f}:1 · con sombra (estimado) {con:4.1f}:1{marca}')
    print(f'\nBajo 4,5:1 con sombra estimada: {", ".join(malas) or "ninguna"}')
    return 1 if malas else 0


if __name__ == '__main__':
    sys.exit(main())
