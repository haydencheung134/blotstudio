"""Probe: pull ImageData out of Bio-Rad .scn/.mscn and print pixel statistics (polarity / ceiling / exposure linearity). stdlib only.
Finds each `Content-Description: ImageData|ImageHeader` part by its own header and honours its declared Content-Length (no boundary scanning of binary)."""
import sys, re, os, array

def sections(b, name):
    """yield (offset, body) for every part whose Content-Description is `name`, in file order"""
    pat = re.compile(rb'Content-Type: [^\r\n]*\r\nContent-Length: (\d+)\r\nContent-Description: ' + name + rb'\r\n[^\r]*(?:\r\n[^\r\n]+)*\r\n\r\n')
    for m in pat.finditer(b):
        n = int(m.group(1)); yield m.end(), b[m.end():m.end() + n]

def load(path):
    b = open(path, 'rb').read()
    ims = list(sections(b, b'ImageData')); hds = list(sections(b, b'ImageHeader')); out = []
    for (_, im), (_, hd) in zip(ims, hds):
        t = hd.decode('utf8', 'replace')
        w = int(re.search(r'<size_pix[^>]*width="(\d+)"', t).group(1)); h = int(re.search(r'<size_pix[^>]*height="(\d+)"', t).group(1))
        a = array.array('H'); a.frombytes(im)
        if sys.byteorder == 'big': a.byteswap()  # file is little-endian (ImageHeader/endian)
        out.append((w, h, a, t))
    return out

if __name__ == '__main__':
    for path in sys.argv[1:]:
        for k, (w, h, a, t) in enumerate(load(path)):
            s = sorted(a[::17]); n = len(s); pc = lambda q: s[min(n - 1, int(q * n))]
            ex = re.search(r'exposure_time[^>]*value="([^"]+)"', t); ze = re.search(r'zero_is="(\w+)"', t).group(1)
            print(os.path.basename(path)[-34:], f'#{k}', f'{w}x{h}', f'len_ok={len(a) == w * h}', 'min', s[0], 'p1', pc(.01), 'p50', pc(.5), 'p99', pc(.99), 'p99.9', pc(.999), 'max', s[-1], 'zero_is', ze, 'exp', ex.group(1) if ex else None, 'n@65535', sum(1 for v in a[::17] if v == 65535))
