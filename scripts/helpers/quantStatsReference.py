# Prompt 305: INDEPENDENT reference values for verify-quant-stats (neither R nor SciPy is on this machine and installs are not allowed).
# Plain Python 3 standard library only: double-exponential (tanh-sinh) quadrature of the textbook densities, no shared code with src/shared/quantStats.ts.
#   python scripts/helpers/quantStatsReference.py
import math

def tanh_sinh(f, a, b, levels=7):
    # integral of f over [a, b]; h = 2^-levels, nodes until the weights underflow
    h = 2.0 ** -levels
    c = 0.5 * (a + b)
    r = 0.5 * (b - a)
    total = 0.0
    k = 0
    while True:
        t = k * h
        u = 0.5 * math.pi * math.sinh(t)
        x = math.tanh(u)
        w = 0.5 * math.pi * math.cosh(t) / (math.cosh(u) ** 2)
        if w < 1e-300 or abs(x) >= 1.0:
            break
        if k == 0:
            total += w * f(c)
        else:
            for s in (x, -x):
                xx = c + r * s
                if a < xx < b:
                    total += w * f(xx)
        k += 1
    return total * h * r

def phi(z):
    return math.exp(-0.5 * z * z) / math.sqrt(2 * math.pi)

def Phi(z):
    return 0.5 * math.erfc(-z / math.sqrt(2))

def t_pdf(x, df):
    return math.exp(math.lgamma((df + 1) / 2) - math.lgamma(df / 2) - 0.5 * math.log(df * math.pi) - (df + 1) / 2 * math.log1p(x * x / df))

def t_two_sided(t, df):
    t = abs(t)
    # 2 * int_t^inf, x = t + u / (1 - u)
    g = lambda u: t_pdf(t + u / (1 - u), df) / (1 - u) ** 2
    return 2 * tanh_sinh(g, 0.0, 1.0, 8)

def f_pdf(x, d1, d2):
    return math.exp(math.lgamma((d1 + d2) / 2) - math.lgamma(d1 / 2) - math.lgamma(d2 / 2) + (d1 / 2) * math.log(d1 / d2) + (d1 / 2 - 1) * math.log(x) - (d1 + d2) / 2 * math.log1p(d1 * x / d2))

def f_upper(f, d1, d2):
    g = lambda u: f_pdf(f + u / (1 - u), d1, d2) / (1 - u) ** 2
    return tanh_sinh(g, 0.0, 1.0, 8)

def range_cdf(w, k):
    # P(range of k standard normals < w) = k * int phi(z) [Phi(z) - Phi(z - w)]^(k-1) dz
    g = lambda z: phi(z) * max(0.0, Phi(z) - Phi(z - w)) ** (k - 1)
    return k * tanh_sinh(g, -12.0, 12.0 + w, 7)

def ptukey_upper(q, k, df):
    # 1 - P(studentized range < q); s = sqrt(chi2_df / df)
    lc = (df / 2) * math.log(df) - math.lgamma(df / 2) - (df / 2 - 1) * math.log(2)
    def g(s):
        if s <= 0:
            return 0.0
        dens = math.exp(lc + (df - 1) * math.log(s) - df * s * s / 2)
        return dens * (1.0 - range_cdf(q * s, k))
    pieces = [0.0, 0.5, 1.0, 1.5, 2.0, 3.0, 5.0, 10.0]
    return sum(tanh_sinh(g, pieces[i], pieces[i + 1], 6) for i in range(len(pieces) - 1))

def mean(x):
    return sum(x) / len(x)

def var(x):
    m = mean(x)
    return sum((v - m) ** 2 for v in x) / (len(x) - 1)

def welch(x, y):
    vx, vy = var(x) / len(x), var(y) / len(y)
    t = (mean(x) - mean(y)) / math.sqrt(vx + vy)
    df = (vx + vy) ** 2 / (vx ** 2 / (len(x) - 1) + vy ** 2 / (len(y) - 1))
    return t, df, t_two_sided(t, df)

def anova(groups):
    allv = [v for g in groups for v in g]
    gm = mean(allv)
    ssb = sum(len(g) * (mean(g) - gm) ** 2 for g in groups)
    ssw = sum((v - mean(g)) ** 2 for g in groups for v in g)
    d1, d2 = len(groups) - 1, len(allv) - len(groups)
    f = (ssb / d1) / (ssw / d2)
    return f, d1, d2, f_upper(f, d1, d2), ssw / d2

def tukey(groups):
    f, d1, d2, p, mse = anova(groups)
    k = len(groups)
    out = []
    for i in range(k):
        for j in range(i + 1, k):
            q = abs(mean(groups[i]) - mean(groups[j])) / math.sqrt(mse / 2 * (1 / len(groups[i]) + 1 / len(groups[j])))
            out.append((i, j, q, ptukey_upper(q, k, d2)))
    return out

if __name__ == '__main__':
    print('welch unequal n', welch([1.0, 1.2, 0.9, 1.1], [1.5, 1.7, 1.4]))
    print('welch n=2 each', welch([0.82, 1.05], [1.31, 1.62]))
    print('welch near 0.05', welch([1.0, 1.3, 0.8, 1.1, 1.25], [1.32, 1.05, 1.6, 1.45, 1.38]))
    print('welch tiny', welch([1.00, 1.01, 0.99, 1.005], [2.00, 2.01, 1.99, 2.02]))
    g3 = [[1.0, 1.1, 0.95], [1.4, 1.55, 1.35, 1.5], [0.7, 0.8]]
    print('anova 3', anova(g3)[:4])
    print('tukey 3', tukey(g3))
    g4 = [[1.0, 1.2, 0.9], [1.3, 1.5, 1.4], [0.6, 0.75, 0.7], [1.1, 1.25, 1.05]]
    print('anova 4', anova(g4)[:4])
    print('tukey 4', tukey(g4))
    for q, k, df in [(3.5, 3, 12), (2.0, 4, 20), (4.5, 5, 8), (3.877, 3, 10), (3.958, 4, 20), (5.0, 2, 3)]:
        print('ptukey upper', q, k, df, ptukey_upper(q, k, df))
    print('t upper 2.228 df10', t_two_sided(2.228, 10))
    print('F upper 3.89 2 12', f_upper(3.89, 2, 12))
