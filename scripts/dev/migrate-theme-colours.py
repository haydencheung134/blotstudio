# Prompt 149 - one-off dev tool: replaces exact hard-coded chrome colours in the renderer CSS with the theme tokens whose Light Modern value is EXACTLY that colour, so the default look is
# unchanged. Property-aware (background / color / border / outline / fill / stroke); leaves everything it cannot map and reports it. Run from the repo root: python scripts/dev/migrate-theme-colours.py
import re, glob, collections, sys
EXCLUDE = ('FigureGridCanvas.css', 'ColorPicker.css', 'DisplayHistogram.css', 'tokens.css')  # figure canvases / swatches / histogram data colours are never themed (TH-3)
def norm(c):
    c = c.lower()
    if re.fullmatch(r'#[0-9a-f]{3}', c): c = '#' + ''.join(ch * 2 for ch in c[1:])
    return c
BG = {'#ffffff':'bg-panel','#f3f4f6':'bg-sunken','#f5f6f8':'bg-sunken-2','#f8fafc':'bg-sunken-3','#fafafa':'bg-subtle','#e5e7eb':'bg-muted','#f1f1f1':'bg-muted-2','#dbeafe':'accent-soft','#e8f0fe':'accent-soft-2','#eff6ff':'accent-soft-3','#2563eb':'accent','#dc2626':'danger','#9ca3af':'text-disabled','#fde68a':'warning-soft','#f59e0b':'warning','rgba(37,99,235,0.16)':'selection'}
FG = {'#1a1a1a':'fg','#111827':'text-strong','#374151':'text-2','#4b5563':'text-3','#6b7280':'fg-muted','#888888':'text-faint','#9ca3af':'text-disabled','#ffffff':'on-accent','#1e3a8a':'accent-text','#dc2626':'danger','#b91c1c':'danger-text','#92400e':'warning-text','#b45309':'warning-text-2','#d97706':'warning-text-3','#2563eb':'accent','#16a34a':'success','#f59e0b':'warning','#222222':'text-g22','#333333':'text-g33','#444444':'text-g44','#555555':'text-g55','#666666':'text-g66','#777777':'text-g77','#999999':'text-g99','#aaaaaa':'text-gaa','#475569':'text-slate','#94a3b8':'text-slate-faint'}
BD = {'#2563eb':'accent','#93b4f5':'accent-border-2','#93c5fd':'accent-border','#c7ccd4':'border-strong','#f59e0b':'warning','#dc2626':'danger','#ffffff':'bg-panel'}
COLOR_RE = re.compile(r'#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)')
stats = collections.Counter(); left = collections.Counter(); perfile = {}
def repl_value(prop, val):
    table = None
    if prop in ('background', 'background-color'): table = BG
    elif prop == 'color': table = FG
    elif prop in ('fill', 'stroke'): table = FG
    elif prop.startswith('border') or prop == 'outline' or prop.startswith('outline'): table = BD
    if table is None: return val, 0, 0
    done = 0; skipped = 0
    def sub(m):
        nonlocal done, skipped
        key = norm(m.group(0)) if m.group(0).startswith('#') else re.sub(r'\s+', '', m.group(0).lower())
        tok = table.get(key)
        if tok and not (prop in ('background','background-color') and 'gradient' in val):
            done += 1
            return f'var(--bs-{tok})'
        skipped += 1
        return m.group(0)
    out = COLOR_RE.sub(sub, val)
    return out, done, skipped
for f in glob.glob('src/renderer/src/**/*.css', recursive=True):
    if f.endswith(EXCLUDE): continue
    s = open(f, encoding='utf8').read()
    n_done = n_left = 0
    def decl(m):
        global n_done, n_left
        prop, val = m.group(1), m.group(2)
        if 'var(--bs-' in val and not COLOR_RE.search(val): return m.group(0)
        new, d, k = repl_value(prop.strip(), val)
        n_done += d; n_left += k
        return m.group(0).replace(val, new, 1) if d else m.group(0)
    s2 = re.sub(r'(?m)(?<![-\w])([a-z-]+)\s*:\s*([^;{}\n]+?)(?=;|\n|\})', decl, s)
    # statements lacking a trailing ; are matched by the lookahead above
    if s2 != s: open(f, 'w', encoding='utf8').write(s2)
    left_here = len(COLOR_RE.findall(re.sub(r'/\*.*?\*/', '', s2, flags=re.S)))
    perfile[f] = (n_done, left_here)
tot_done = sum(v[0] for v in perfile.values()); tot_left = sum(v[1] for v in perfile.values())
print('migrated', tot_done, 'colours; remaining hard-coded (incl. shadows, gradients, long tail):', tot_left)
for f, (d, l) in sorted(perfile.items(), key=lambda kv: -kv[1][1])[:20]: print(f'{l:4d} left, {d:4d} migrated  {f}')
