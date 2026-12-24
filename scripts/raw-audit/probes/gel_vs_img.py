"""Probe: relate Typhoon .gel (MD sqrt) to the paired headerless .img. Run: python -I gel_vs_img.py <folder-with-pairs>"""
import sys, glob, os, struct, math
root = sys.argv[1]
def gel(p):
    b = open(p, 'rb').read(); e = '<' if b[:2] == b'II' else '>'
    o = struct.unpack(e+'I', b[4:8])[0]; n = struct.unpack(e+'H', b[o:o+2])[0]; t = {}
    for i in range(n):
        tag, typ, cnt = struct.unpack(e+'HHI', b[o+2+i*12:o+10+i*12]); v = b[o+10+i*12:o+14+i*12]
        if typ == 3 and cnt == 1: t[tag] = struct.unpack(e+'H', v[:2])[0]
        elif typ == 4 and cnt == 1: t[tag] = struct.unpack(e+'I', v)[0]
        elif typ == 5: vo = struct.unpack(e+'I', v)[0]; t[tag] = struct.unpack(e+'II', b[vo:vo+8])
        else: t[tag] = (typ, cnt, struct.unpack(e+'I', v)[0])
    w, h = t[256], t[257]; so = t[273]
    if isinstance(so, tuple):  # multiple strips
        cnt, off = so[1], so[2]; offs = struct.unpack(e+'I'*cnt, b[off:off+4*cnt]) if cnt > 1 else [off]
    else: offs = [so]
    rps = t[278]; assert t[259] == 1
    data = b''.join(b[o_:o_+w*min(rps, h-i*rps)*2] for i, o_ in enumerate(offs))
    return w, h, t.get(33446), struct.unpack(e+'H'*(w*h), data[:w*h*2])
for g in sorted(glob.glob(os.path.join(root, '**', '*.gel'), recursive=True)):
    img = g[:-4] + '.img'
    if not os.path.exists(img): continue
    w, h, sc, gv = gel(g)
    b = open(img, 'rb').read(); iv = struct.unpack('>'+'H'*(w*h), b[:w*h*2])
    # candidate: img = gel^2 * k  -> k via least squares on a subsample
    xs = [(gv[i]**2, iv[i]) for i in range(0, w*h, 97)]
    k = sum(x*y for x, y in xs) / sum(x*x for x, _ in xs)
    res = [abs(y - k*x) for x, y in xs]; mx = max(y for _, y in xs)
    # flipped variants
    def corr(a, b_):
        n = len(a); ma = sum(a)/n; mb = sum(b_)/n
        sa = math.sqrt(sum((x-ma)**2 for x in a)); sb = math.sqrt(sum((y-mb)**2 for y in b_))
        return sum((x-ma)*(y-mb) for x, y in zip(a, b_)) / (sa*sb)
    a = [gv[i]**2 for i in range(0, w*h, 97)]; bb = [iv[i] for i in range(0, w*h, 97)]
    print(os.path.basename(g)[:38], f'{w}x{h}', 'scale tag', sc, f'k(img=gel^2*k)={k:.6g}', f'1/k={1/k:.4g}', f'mean|res|={sum(res)/len(res):.1f}', f'maxdiff={max(res):.0f}', f'img max={mx}', f'r={corr(a,bb):.5f}')

# --- binned relation for the first pair (is img a monotonic function of gel? any flip/transposition?)
if len(sys.argv) > 2:
    g = sorted(glob.glob(os.path.join(root, '**', '*.gel'), recursive=True))[0]
    w, h, sc, gv = gel(g); b = open(g[:-4]+'.img', 'rb').read(); iv = struct.unpack('>'+'H'*(w*h), b[:w*h*2])
    import statistics
    for name, f in (('same', lambda x, y: y*w+x), ('flipY', lambda x, y: (h-1-y)*w+x), ('flipX', lambda x, y: y*w+(w-1-x)), ('rot180', lambda x, y: (h-1-y)*w+(w-1-x))):
        a = [gv[y*w+x] for y in range(0, h, 7) for x in range(0, w, 7)]; bb = [iv[f(x, y)] for y in range(0, h, 7) for x in range(0, w, 7)]
        print(name, 'r(gel,img)=%.4f' % corr(a, bb))
    bins = {}
    for i in range(0, w*h, 53): bins.setdefault(gv[i]//2000, []).append(iv[i])
    for k in sorted(bins): print('gel~%5d  n=%5d  img median=%6d  p10=%6d p90=%6d' % (k*2000+1000, len(bins[k]), statistics.median(bins[k]), sorted(bins[k])[len(bins[k])//10], sorted(bins[k])[9*len(bins[k])//10]))
