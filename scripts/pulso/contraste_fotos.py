#!/usr/bin/env python3
"""Pulso · contraste del texto blanco sobre las fotos del set (correr cada vez que cambian las fotos).

Para cada foto de src/modules/pulso/fotos/ calcula, con el MISMO encuadre del post (4:5, object-fit: cover,
object-position 50% 65%, a 390 px), la luminancia relativa (WCAG) de la zona del texto (el 45 % de arriba) con el velo
negro encima, y el velo mínimo para que el 95 % de los píxeles den contraste >= 4,5:1 con blanco (AA, texto chico).
Compara contra el velo de pulso.css (0,82). Sale con código 1 si alguna foto pide más.

Uso: python3 -I scripts/pulso/contraste_fotos.py   (necesita Pillow y numpy; no corre en el gate)
"""
import glob
import os
import sys

import numpy as np
from PIL import Image

VELO = 0.82            # el de .pulso-velo en pulso.css
ZONA = 0.45            # alto de la zona del texto (desde arriba)
W, H, POS_Y = 390, 487.5, 0.65
L_MAX = 1.05 / 4.5 - 0.05   # luminancia de fondo máxima para 4,5:1 con blanco


def lineal(c):
    c = c / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def main() -> int:
    raiz = os.path.join(os.path.dirname(__file__), '..', '..', 'src', 'modules', 'pulso', 'fotos')
    peor = 0.0
    for f in sorted(glob.glob(os.path.join(raiz, '*.jp*g'))):
        im = np.asarray(Image.open(f).convert('RGB')).astype(float)
        h, w, _ = im.shape
        s = max(W / w, H / h)
        off = POS_Y * (h * s - H)
        y0, y1 = off / s, (off + H) / s
        zona = lineal(im[int(y0):int(y0 + ZONA * (y1 - y0))])

        def p95(a):
            z = (1 - a) * zona
            return np.percentile(0.2126 * z[..., 0] + 0.7152 * z[..., 1] + 0.0722 * z[..., 2], 95)

        necesario = next(a for a in np.arange(0, 1.001, 0.01) if p95(a) <= L_MAX)
        peor = max(peor, necesario)
        con_velo = (1.05) / (p95(VELO) + 0.05)
        print(f'{os.path.basename(f):32s} velo mínimo {necesario:.2f} · contraste con {VELO}: {con_velo:.1f}:1')
    print(f'\nPeor foto: velo {peor:.2f} · en pulso.css: {VELO}')
    return 0 if peor <= VELO else 1


if __name__ == '__main__':
    sys.exit(main())
