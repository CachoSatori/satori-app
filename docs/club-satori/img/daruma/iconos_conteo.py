# Íconos de «Satori Conteo» (la app de conteo instalable, 14-dic): el mismo daruma del dueño, recoloreado en AMARILLO.
#   python3 -I iconos_conteo.py <daruma-original.jpg> <carpeta de salida>      (salida habitual: public/conteo/)
# Reutiliza recortar.py (solo saca el fondo blanco) y el mismo criterio de piezas que iconos_pwa.py.
# Recolor (determinista, sin azar): el cuerpo ROJO pasa a amarillo dorado (tono 46°) conservando luces y sombras;
# las letras DORADAS pasan a tinta oscura (como un daruma amarillo tradicional: si no, se perderían sobre el amarillo).
# La cara (blanca, negra) no se toca.
# Salida: icon-192.png, icon-512.png (any), icon-maskable-512.png (maskable), apple-touch-icon.png (180), favicon-32/64.png
import os, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw
TINTA = (10, 10, 10, 255)          # #0a0a0a = background_color del manifiesto de Conteo
AMARILLO_H = 46 / 360              # tono del cuerpo
src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
aqui = os.path.dirname(os.path.abspath(__file__))
tmp = os.path.join(out, '_recorte.png')
subprocess.run([sys.executable, '-I', os.path.join(aqui, 'recortar.py'), src, tmp], check=True)
d = Image.open(tmp).convert('RGBA'); os.remove(tmp)
d = d.crop(d.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox())

def rgb_a_hsv(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx, mn = rgb.max(-1), rgb.min(-1); df = mx - mn
    h = np.zeros_like(mx)
    with np.errstate(invalid='ignore', divide='ignore'):
        m = df > 1e-6
        rr = m & (mx == r); gg = m & (mx == g) & ~rr; bb = m & ~rr & ~gg
        h[rr] = ((g - b)[rr] / df[rr]) % 6
        h[gg] = (b - r)[gg] / df[gg] + 2
        h[bb] = (r - g)[bb] / df[bb] + 4
        s = np.where(mx > 0, df / np.maximum(mx, 1e-6), 0)
    return h / 6, s, mx

def hsv_a_rgb(h, s, v):
    i = np.floor(h * 6).astype(int) % 6; f = h * 6 - np.floor(h * 6)
    p, q, t = v * (1 - s), v * (1 - s * f), v * (1 - s * (1 - f))
    sel = [(v, t, p), (q, v, p), (p, v, t), (p, q, v), (t, p, v), (v, p, q)]
    out = np.zeros(h.shape + (3,))
    for k, (a, b, c) in enumerate(sel):
        m = i == k
        out[m] = np.stack([a[m], b[m], c[m]], -1)
    return out

a = np.asarray(d).astype(np.float64) / 255
rgb, alfa = a[..., :3], a[..., 3]
h, s, v = rgb_a_hsv(rgb)
hg = h * 360
# peso «rojo»: tono 330°–14° con saturación; peso «dorado»: tono 18°–50° con saturación (transición suave en el borde)
w_sat = np.clip((s - 0.22) / 0.2, 0, 1)
d_rojo = np.minimum(np.abs(hg - 360), np.abs(hg))           # distancia angular a 0°
w_rojo = np.clip((22 - d_rojo) / 8, 0, 1) * w_sat
w_oro = np.clip((16 - np.abs(hg - 34)) / 6, 0, 1) * w_sat
# rojo → amarillo: mismo relieve (v), más luz y saturación fija
amar = hsv_a_rgb(np.full_like(h, AMARILLO_H), np.full_like(s, 0.86), np.clip(v * 1.55 + 0.08, 0, 1))
# dorado → tinta oscura cálida
tinta = hsv_a_rgb(np.full_like(h, 30 / 360), np.full_like(s, 0.55), np.clip(v * 0.22, 0, 1))
nuevo = rgb * (1 - w_rojo - w_oro)[..., None] + amar * w_rojo[..., None] + tinta * w_oro[..., None]
d = Image.fromarray(np.dstack([np.clip(nuevo, 0, 1), alfa]).__mul__(255).round().astype(np.uint8), 'RGBA')

AA = Image.LANCZOS
def daruma_en(lado, alto_rel, fondo, radio_rel=0.0, margen_rel=0.0):
    S = 4 * lado
    lienzo = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    m = round(S * margen_rel)
    if fondo:
        ImageDraw.Draw(lienzo).rounded_rectangle((m, m, S - 1 - m, S - 1 - m), radius=round(S * radio_rel), fill=TINTA)
    alto = round(S * alto_rel)
    dd = d.resize((round(d.width * alto / d.height), alto), AA)
    lienzo.alpha_composite(dd, ((S - dd.width) // 2, (S - dd.height) // 2))
    return lienzo.resize((lado, lado), AA)
for n in (192, 512):
    daruma_en(n, 0.66, True, radio_rel=0.20, margen_rel=0.06).save(os.path.join(out, f'icon-{n}.png'), optimize=True)
daruma_en(512, 0.74, True).save(os.path.join(out, 'icon-maskable-512.png'), optimize=True)
daruma_en(180, 0.70, True).convert('RGB').save(os.path.join(out, 'apple-touch-icon.png'), optimize=True)
lado = max(d.size); c = Image.new('RGBA', (lado, lado), (0, 0, 0, 0)); c.alpha_composite(d, ((lado - d.width) // 2, (lado - d.height) // 2))
for n in (64, 32): c.resize((n, n), AA).save(os.path.join(out, f'favicon-{n}.png'), optimize=True)
print('daruma amarillo', d.size, 'listo en', out)
