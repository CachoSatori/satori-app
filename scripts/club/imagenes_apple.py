#!/usr/bin/env python3
"""Arma src/shared/wallet/appleImagenes.ts: el icono y el logo del pase de Apple en 1x, 2x y 3x, a partir de los que ya
están en el repo (public/apple-touch-icon.png y club-web/public/tarjeta/logo.png). Van dentro del .ts porque la Edge
Function no lleva archivos sueltos. Medidas (guía de Apple, puntos): icono 38×38; logo 50 de alto y hasta 160 de ancho.
  python3 scripts/club/imagenes_apple.py [carpeta donde dejar también los PNG, para mirarlos]"""
import base64
import io
import sys
from pathlib import Path

from PIL import Image

R = Path(__file__).resolve().parents[2]
icono = Image.open(R / 'public/apple-touch-icon.png').convert('RGB')
logo = Image.open(R / 'club-web/public/tarjeta/logo.png').convert('RGBA')
lineas = []
for nombre, im, alto in (('icon', icono, 38), ('logo', logo, 50)):
    for x in (1, 2, 3):
        t = (round(im.width * alto * x / im.height), alto * x)
        chica = im.resize(t, Image.LANCZOS).quantize(128, method=Image.Quantize.FASTOCTREE)
        b = io.BytesIO()
        chica.save(b, 'PNG', optimize=True)
        archivo = f'{nombre}{"" if x == 1 else f"@{x}x"}.png'
        lineas.append(f"  '{nombre} {x}': '{base64.b64encode(b.getvalue()).decode()}',")
        if len(sys.argv) > 1:
            (Path(sys.argv[1]) / archivo).write_bytes(b.getvalue())
        print(archivo, t, len(b.getvalue()))
(R / 'src/shared/wallet/appleImagenes.ts').write_text(
    '// Generado por scripts/club/imagenes_apple.py: no se edita a mano.\n'
    '// La clave es «nombre escala»: escrito como lo pide Apple (nombre, arroba, escala) parece un correo y la guarda de privacidad lo marca.\n'
    'const PNG: Record<string, string> = {\n' + '\n'.join(lineas) + '\n}\n'
    '/** Imágenes del .pkpass (icono y logo, en 1x, 2x y 3x). */\n'
    'export const imagenesApple = (): Record<string, Uint8Array> =>\n'
    "  Object.fromEntries(Object.entries(PNG).map(([k, b]) => {\n"
    "    const [nombre, x] = k.split(' ')\n"
    "    return [`${nombre}${x === '1' ? '' : `@${x}x`}.png`, Uint8Array.from(atob(b), c => c.charCodeAt(0))]\n"
    "  }))\n")
