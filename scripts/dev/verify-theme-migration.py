# Prompt 149 - proves the CSS migration is EXACT: every `var(--bs-<token>)` the migration introduced is replaced by the Light Modern value and the result must equal the pre-migration CSS.
import re, glob, os, sys, difflib
backup = sys.argv[1]
t = open('src/shared/themes.ts', encoding='utf8').read()
a = t.index('const LIGHT_MODERN'); b = t.index('\n}\n', a)
light = dict(re.findall(r"'?([a-z0-9-]+)'?:\s*'([^']+)'", t[a:b]))
def norm(s):
    s = re.sub(r'#([0-9a-fA-F]{3})\b', lambda m: '#' + ''.join(c * 2 for c in m.group(1)), s)
    s = re.sub(r'#[0-9a-fA-F]{6}\b', lambda m: m.group(0).lower(), s)
    s = re.sub(r'rgba?\(\s*([^)]*?)\s*\)', lambda m: 'rgba(' + re.sub(r'\s+', '', m.group(1)) + ')', s)
    return s
bad = 0
for f in glob.glob('src/renderer/src/**/*.css', recursive=True):
    rel = os.path.relpath(f, 'src/renderer/src')
    orig = open(os.path.join(backup, rel), encoding='utf8').read()
    new = open(f, encoding='utf8').read()
    restored = re.sub(r'var\(--bs-([a-z0-9-]+)\)', lambda m: light.get(m.group(1), m.group(0)), new)
    if norm(restored) != norm(orig):
        bad += 1
        print('DIFF', rel)
        for l in list(difflib.unified_diff(norm(orig).split('\n'), norm(restored).split('\n'), lineterm='', n=0))[:6]: print('   ', l)
print('files differing from the pre-migration look:', bad)
