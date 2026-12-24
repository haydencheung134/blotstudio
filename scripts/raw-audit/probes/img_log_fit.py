"""Probe: is the Typhoon .img a Fuji-style log encoding?  Fit log10(gel^2) = a + b*img and compare b with L/G (L = latitude from .inf line 9, G = 65535)."""
import sys, glob, os, struct, math
sys.path.insert(0, os.path.dirname(__file__))
exec(open(os.path.join(os.path.dirname(__file__), 'gel_vs_img.py')).read().split("for g in sorted")[0].split("root = sys.argv[1]")[1])
root = sys.argv[1]
for g in sorted(glob.glob(os.path.join(root, '**', '*.gel'), recursive=True)):
    img = g[:-4] + '.img'
    if not os.path.exists(img): continue
    w, h, sc, gv = gel(g); b = open(img, 'rb').read(); iv = struct.unpack('>'+'H'*(w*h), b[:w*h*2])
    L = open(g[:-4]+'.inf', 'rb').read().decode('latin-1').replace('\r', '').split('\n'); S, Lat = float(L[7]), float(L[8])
    xs, ys = [], []
    for i in range(0, w*h, 41):
        if gv[i] > 300: xs.append(iv[i]); ys.append(2*math.log10(gv[i]))
    n = len(xs); mx = sum(xs)/n; my = sum(ys)/n
    bsl = sum((x-mx)*(y-my) for x, y in zip(xs, ys)) / sum((x-mx)**2 for x in xs); a = my - bsl*mx
    rms = math.sqrt(sum((y-(a+bsl*x))**2 for x, y in zip(xs, ys))/n)
    print(os.path.basename(g)[:30].ljust(30), f'S={S:g} L={Lat:g}', f'slope={bsl:.4e} (L/65535={Lat/65535:.4e}) ratio={bsl/(Lat/65535):.4f}', f'intercept={a:.4f}', f'rms(log10)={rms:.4f}')
