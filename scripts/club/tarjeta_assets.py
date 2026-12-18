# Piezas de la tarjeta del referente (IDEA A-008) sacadas del diseño APROBADO por el dueño (PDF A5, 18-dic-2026):
# logo SATORI en caja dorada, los dos koi de línea y la foto del daruma. Sin retoques: el koi pasa a un solo dorado con su
# máscara; el daruma, la foto tal cual (el borde se funde con el fondo al dibujarla).
#   python3 -I tarjeta_assets.py <diseño-A5.pdf> <carpeta de salida>
# Necesita pdfimages (poppler-utils) y Pillow.
import os, subprocess, sys, tempfile
from PIL import Image
pdf, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
tmp = tempfile.mkdtemp()
subprocess.run(['pdfimages', '-png', pdf, os.path.join(tmp, 'i')], check=True)
p = lambda n: os.path.join(tmp, f'i-{n:03d}.png')
def con_mascara(img, masc):
    i = Image.open(p(img)).convert('RGB'); i.putalpha(Image.open(p(masc)).convert('L')); return i
logo = con_mascara(0, 1)
logo.save(os.path.join(out, 'logo.png'), optimize=True)
ORO = (201, 162, 94)
for n, (img, masc) in enumerate([(2, 3), (4, 5)], start=1):
    k = Image.new('RGBA', Image.open(p(img)).size, ORO + (0,))
    k.putalpha(Image.open(p(masc)).convert('L'))
    k.save(os.path.join(out, f'koi-{n}.png'), optimize=True)
# el daruma va tal cual (la foto JPEG del diseño); el borde se funde con el fondo al dibujarlo (tarjetaReferente.ts)
subprocess.run(['pdfimages', '-j', '-f', '1', '-l', '1', pdf, os.path.join(tmp, 'j')], check=True)
jpgs = sorted(f for f in os.listdir(tmp) if f.startswith('j-') and f.endswith('.jpg'))
with open(os.path.join(tmp, jpgs[0]), 'rb') as a, open(os.path.join(out, 'daruma.jpg'), 'wb') as b: b.write(a.read())
print('ok', sorted(os.listdir(out)))
