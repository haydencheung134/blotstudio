// Prompt 276 (spec Rev 328 MOT-1..MOT-3) - the motion rules, read from the renderer's CSS and inline styles. Plain node.
//   - MOT-1: tokens.css holds the motion tokens with the amendment's values (one set for every theme), Reduced caps them at 120 ms, Off sets every one to 0;
//   - MOT-2: every transition / animation duration and delay is a motion token or 0; no `transition: all`; layout properties (width, height, top, left, right,
//     bottom, margin, padding, max- / min- sizes) are transitioned only on the allow-list, each with a `MOT-2 allow-list` comment; nothing above 200 ms except
//     highlight fades, loading indicators and carets (their own tokens, animations only); no transition on a directly manipulated thing (handles, drags, sliders,
//     the histogram, zoom / pan, the canvas image); the pane divider drag turns the collapse tween off; no transitions during a theme switch;
//   - MOT-3: no `prefers-reduced-motion` media query is left (the setting's data-motion decides; Follow Windows maps the OS onto it); every transform transition
//     or transform keyframe animation is switched off for Reduced and Off (spinners excepted); the `motion` setting, its default and labels; inline styles in
//     .tsx / .ts carry no transition and only the confetti's animation, which Reduced / Off never draws.
//   npm run verify -- --lane 276 --only verify-motion-rules
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { DEFAULT_SETTINGS, normalizeAnimationSpeed, normalizeMotionSetting, SPEED_CHOICE_LABELS, speedChoice, withSpeedChoice } from '../src/shared/appSettingsTypes'

const failures: string[] = []
function check(cond: unknown, label: string): void {
  if (!cond) failures.push(label)
}

const ROOT = join('src', 'renderer', 'src')
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}
const files = walk(ROOT)
const cssFiles = files.filter((f) => f.endsWith('.css'))
const codeFiles = files.filter((f) => /\.(tsx?|jsx?)$/.test(f))
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

// ---- MOT-1: the tokens
const tokensCss = readFileSync(join(ROOT, 'styles', 'tokens.css'), 'utf8')
const tokenValue = (name: string): string | undefined => new RegExp(`:root \\{[^}]*--bs-${name}:\\s*([^;]+);`).exec(stripComments(tokensCss))?.[1]?.trim()
const EXPECTED: Record<string, string> = {
  // Prompt 338 (spec Rev 354 AS-1, AS-2): a movement is its Standard time x the animation speed; what closes has its own, smaller factor
  'dur-exit': 'calc(90ms * var(--bs-speed-out))',
  'dur-fast': 'calc(120ms * var(--bs-speed-in))',
  'dur-base': 'calc(160ms * var(--bs-speed-in))',
  'dur-max': 'calc(200ms * var(--bs-speed-in))',
  'dur-fold': 'calc(200ms * var(--bs-speed-out))',
  'dur-outline': 'calc(320ms * var(--bs-speed-in))',
  // never scaled
  'dur-hover': '90ms',
  'dur-quick': '120ms',
  'dur-steady': '200ms',
  'speed-in': '1',
  'speed-out': '1',
  'ease-travel': 'cubic-bezier(0.65, 0.05, 0.36, 1)',
  'ease-enter': 'cubic-bezier(0.22, 1, 0.36, 1)',
  'ease-move': 'cubic-bezier(0.25, 1, 0.5, 1)',
  'ease-exit': 'cubic-bezier(0.4, 0, 1, 1)'
}
for (const [name, value] of Object.entries(EXPECTED)) check(tokenValue(name) === value, `MOT-1: --bs-${name} is ${value} (found ${tokenValue(name)})`)
// the only durations above 200 ms, each with its reason (animations only, never a transition)
const LONG_TOKENS = ['dur-highlight', 'dur-locate', 'dur-spin', 'dur-shimmer', 'dur-caret']
const SCALED_TOKENS = ['dur-exit', 'dur-fast', 'dur-base', 'dur-max', 'dur-fold', 'dur-outline']
const FIXED_TOKENS = ['dur-hover', 'dur-quick', 'dur-steady']
const SHORT_TOKENS = [...SCALED_TOKENS, ...FIXED_TOKENS]
// Prompt 338: the one movement over 200 ms at Standard, for its one job (AS-6 the line round an exported figure); Prompt 341 removed the crop's flight
const ONE_JOB_TOKENS: Record<string, RegExp> = { 'dur-outline': /^\.bs-export-outline rect$/ }
// TB2-5 (Prompt 320, spec Rev 343): decorative illustration / tab-icon motion (DEFAULT 420 ms), allowed ONLY on illustration and tab-icon selectors, never for a UI response
const ILLUSTRATION_TOKEN = 'dur-illustration'
const ILLUSTRATION_SELECTOR = /illustration|tab-icon/
check(tokenValue(ILLUSTRATION_TOKEN) === '420ms', `TB2-5: --bs-${ILLUSTRATION_TOKEN} is 420ms (found ${tokenValue(ILLUSTRATION_TOKEN)})`)
for (const name of LONG_TOKENS) check(tokenValue(name) !== undefined, `MOT-2: the long token --bs-${name} exists`)
const reducedBlock = /:root\[data-motion='reduced'\] \{([^}]*)\}/.exec(tokensCss)?.[1] ?? ''
// ---- AS-1, AS-2 (Prompt 338): the factors of the three speeds, Motion wins, and what is never scaled
const speedBlock = (speed: string): string => new RegExp(`:root\\[data-animation-speed='${speed}'\\] \\{([^}]*)\\}`).exec(tokensCss)?.[1] ?? ''
check(/--bs-speed-in: 3;/.test(speedBlock('relaxed')) && /--bs-speed-out: 1\.8;/.test(speedBlock('relaxed')), 'AS-1, AS-2: Relaxed is 3 times in, 1.8 times out')
check(/--bs-speed-in: 6;/.test(speedBlock('slow')) && /--bs-speed-out: 3;/.test(speedBlock('slow')), 'AS-1, AS-2: Slow is 6 times in, 3 times out')
check(/--bs-speed-in: 1;/.test(reducedBlock) && /--bs-speed-out: 1;/.test(reducedBlock) && tokensCss.lastIndexOf('data-animation-speed=') < tokensCss.indexOf(":root[data-motion='reduced'] {"), 'AS-1: Reduced sets the factors back to 1, after the speed rules, so it wins')
for (const name of SCALED_TOKENS) check(new RegExp(`@property --bs-${name} \\{\\s*syntax: '<time>';`).test(tokensCss), `AS-1: --bs-${name} is registered as a time, so a script reads milliseconds and not a calc()`)
for (const name of [...FIXED_TOKENS, ...LONG_TOKENS, ILLUSTRATION_TOKEN]) check(!/speed/.test(tokenValue(name) ?? 'speed'), `AS-2: --bs-${name} is not scaled`)
check(/--bs-dur-base:\s*var\(--bs-dur-fast\)/.test(reducedBlock) && /--bs-dur-max:\s*var\(--bs-dur-fast\)/.test(reducedBlock), 'MOT-3: Reduced caps every short duration at --bs-dur-fast (120 ms)')
const offBlock = /:root\[data-motion='off'\] \{([^}]*)\}/.exec(tokensCss)?.[1] ?? ''
for (const name of [...SHORT_TOKENS, ...LONG_TOKENS, ILLUSTRATION_TOKEN]) check(new RegExp(`--bs-${name}:\\s*0ms`).test(offBlock), `MOT-3: Off sets --bs-${name} to 0`)
check(/:root\[data-motion='off'\] \*,[^{]*\{[^}]*transition-duration: 0s !important;[^}]*animation-duration: 0s !important;/.test(tokensCss), 'MOT-3: Off has a safety net: every transition and animation duration 0')
check(/:root\[data-theme-switching\] \*,[^{]*\{[^}]*transition: none !important;/.test(tokensCss), 'MOT-2: no transitions while the theme switches (data-theme-switching)')
const themeTs = readFileSync(join(ROOT, 'state', 'theme.ts'), 'utf8')
check(/root\.dataset\.themeSwitching = ''/.test(themeTs) && /requestAnimationFrame\(\(\) => \{\s*delete root\.dataset\.themeSwitching/.test(themeTs), 'MOT-2: theme.ts sets data-theme-switching while painting and clears it on the next frame')

// ---- MOT-2: every transition / animation in the CSS
interface Rule { file: string; selector: string; body: string }
const rules: Rule[] = []
for (const file of cssFiles) {
  const css = stripComments(readFileSync(file, 'utf8'))
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) rules.push({ file: relative(ROOT, file).replace(/\\/g, '/'), selector: m[1].trim().replace(/\s+/g, ' '), body: m[2] })
}
const LAYOUT = /^(width|height|top|left|right|bottom|inset|margin(-\w+)?|padding(-\w+)?|max-width|max-height|min-width|min-height|flex-basis|grid-template-\w+)$/
// MOT-2 allow-list: the layout tweens kept, each with a code comment saying why
const ALLOW_LAYOUT: Record<string, string> = {
  '.bs-toolbar-collapsible': 'components/canvas/CropToolbar.css',
  '.bs-toolbar-collapsible--collapsed': 'components/canvas/CropToolbar.css',
  '.bs-collapsible-pane': 'components/common/CollapsibleResizablePane.css',
  '.bs-collapsible-pane--vertical': 'components/common/CollapsibleResizablePane.css',
  '.bs-tutorial-ring': 'components/tutorial/TutorialOverlay.css'
}
const DIRECT = /handle|histogram|slider|range|drag|zoom|pan\b|canvas-image|image-canvas|crop-box|marquee|resize/i
const timeTokens = (value: string): string[] => [...value.matchAll(/(?<![\w-])(\d*\.?\d+)(ms|s)\b/g)].map((m) => m[0])
const varTokens = (value: string): string[] => [...value.matchAll(/var\(--bs-([\w-]+)\)/g)].map((m) => m[1])
const transitioned: string[] = []
let declarations = 0
for (const rule of rules) {
  if (rule.selector.startsWith('@keyframes') || /^(from|to|\d+%)/.test(rule.selector)) continue
  for (const d of rule.body.matchAll(/(?:^|;|\s)(transition|transition-duration|transition-delay|transition-property|animation|animation-duration|animation-delay)\s*:\s*([^;]+)/g)) {
    const prop = d[1]
    const value = d[2].replace(/!important/, '').trim()
    const where = `${rule.file} ${rule.selector} { ${prop}: ${value} }`
    declarations++
    if (/^(transition|transition-property)$/.test(prop)) check(!/(^|,|\s)all(\s|,|$)/.test(value), `MOT-2: no \`transition: all\`: ${where}`)
    for (const t of timeTokens(value)) check(parseFloat(t) === 0, `MOT-2: a literal duration that is not 0 (${t}); use a motion token: ${where}`)
    for (const v of varTokens(value)) {
      if (!v.startsWith('dur-') && !v.startsWith('ease-')) continue
      const isLong = LONG_TOKENS.includes(v)
      if (v === ILLUSTRATION_TOKEN) {
        check(rule.selector.split(',').every((s) => ILLUSTRATION_SELECTOR.test(s)), `TB2-5: --bs-${v} is only for illustration and tab-icon selectors: ${where}`)
        continue
      }
      check(SHORT_TOKENS.includes(v) || isLong || v.startsWith('ease-'), `MOT-2: an unknown motion token --bs-${v}: ${where}`)
      const job = ONE_JOB_TOKENS[v]
      check(job === undefined || rule.selector.split(',').every((s) => job.test(s.trim())), `AS-6: --bs-${v} is only for its own movement: ${where}`)
      check(!isLong || prop.startsWith('animation'), `MOT-2: the long token --bs-${v} is for animations (highlights, loading, carets), not transitions: ${where}`)
    }
    // AS-2: a hover or press rule, and any fade of a colour on its own, never waits for the animation speed (a movement beside it may be scaled)
    if (/:hover|:active|:focus/.test(rule.selector)) check(!varTokens(value).some((v) => SCALED_TOKENS.includes(v)), `AS-2: a hover or press rule uses a scaled duration: ${where}`)
    if (prop === 'transition') for (const part of value.split(',')) if (/^\s*(color|background(-color)?|border(-\w+)*-color|fill|stroke)\b/.test(part)) check(!varTokens(part).some((v) => SCALED_TOKENS.includes(v)), `AS-2: a colour change uses a scaled duration: ${where}`)
    check(!/\bease-in\b(?!-out)/.test(value), `MOT-1: no ease-in: ${where}`)
    if (prop === 'transition' && value !== 'none') {
      transitioned.push(`${rule.file} ${rule.selector}`)
      for (const part of value.split(',')) {
        const property = part.trim().split(/\s+/)[0]
        if (LAYOUT.test(property)) {
          const sels = rule.selector.split(',').map((s) => s.trim())
          const allowed = sels.every((s) => ALLOW_LAYOUT[s] === rule.file)
          check(allowed, `MOT-2: a layout property (${property}) transitioned outside the allow-list: ${where}`)
        }
      }
      check(!DIRECT.test(rule.selector), `MOT-2: direct manipulation is never eased, but this has a transition: ${where}`)
    }
  }
}
check(declarations >= 25, `the scan found the renderer's transitions and animations (${declarations} declarations)`)
// each allow-listed file explains its exception
for (const file of new Set(Object.values(ALLOW_LAYOUT))) check(/MOT-2 allow-list/.test(readFileSync(join(ROOT, file), 'utf8')), `MOT-2: ${file} says why its layout tween is allowed (a \`MOT-2 allow-list\` comment)`)
// the pane divider drag: the collapse tween is off while resizing
const paneCss = readFileSync(join(ROOT, 'components', 'common', 'CollapsibleResizablePane.css'), 'utf8')
const paneTsx = readFileSync(join(ROOT, 'components', 'common', 'CollapsibleResizablePane.tsx'), 'utf8')
check(/\.bs-collapsible-pane--resizing \{\s*transition: none;/.test(paneCss) && /resizing (?:\|\| jump )?\? ' bs-collapsible-pane--resizing'/.test(paneTsx) && /setResizing\(true\)/.test(paneTsx) && /setResizing\(false\)/.test(paneTsx), 'MOT-2: dragging a pane divider is not eased (the --resizing class turns the tween off)')

// ---- MOT-3: Reduced / Off switch movement off; no prefers-reduced-motion media query left
for (const file of cssFiles) check(!/@media[^{]*prefers-reduced-motion/.test(readFileSync(file, 'utf8')), `MOT-3: ${relative(ROOT, file)} still has a prefers-reduced-motion query (use :root[data-motion='reduced'] / 'off')`)
const keyframes = new Map<string, string>()
for (const file of cssFiles) {
  const css = stripComments(readFileSync(file, 'utf8'))
  for (const m of css.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) keyframes.set(m[1], m[2])
}
const SPINNERS = new Set(['bs-lsearch-spin', 'bs-gallery-shimmer']) // loading indicators: they keep turning with Reduced (they report work in progress, not a change)
const JS_GATED = new Set(['bs-tutorial-confetti']) // never drawn with Reduced / Off (TutorialConfetti.tsx)
// Prompt 280: movement in keyframes is `transform` or the individual `scale` / `translate` / `rotate` properties (they add to an element's own transform)
const MOVES = /transform|(?:^|[\s;{])(?:scale|translate|rotate)\s*:/
const offFor = (file: string, selector: string, prop: 'transition' | 'animation'): boolean => {
  const inMode = (mode: string, body: RegExp): boolean =>
    rules.some((r) => r.file === file && r.selector.split(',').map((s) => s.trim()).includes(`:root[data-motion='${mode}'] ${selector}`) && body.test(r.body))
  const none = new RegExp(`${prop}:\\s*none`)
  // Reduced may also swap a moving entrance for a fade that does not move (MOT-3: colour and opacity feedback only)
  const fadeOnly = (r: Rule): boolean => {
    const name = /animation-name:\s*([\w-]+)/.exec(r.body)?.[1]
    return name !== undefined && keyframes.has(name) && !MOVES.test(keyframes.get(name) ?? '')
  }
  const reduced = inMode('reduced', none) || (prop === 'animation' && rules.some((r) => r.file === file && r.selector.split(',').map((s) => s.trim()).includes(`:root[data-motion='reduced'] ${selector}`) && fadeOnly(r)))
  return reduced && inMode('off', none)
}
for (const rule of rules) {
  if (rule.selector.startsWith(':root[data-motion') || rule.selector.startsWith('@') || /^(from|to|\d+%)/.test(rule.selector)) continue
  const transition = /(?:^|;|\s)transition\s*:\s*([^;]+)/.exec(rule.body)?.[1] ?? ''
  const animationName = /(?:^|;|\s)animation(?:-name)?\s*:\s*([\w-]+)/.exec(rule.body)?.[1] ?? ''
  for (const sel of rule.selector.split(',').map((s) => s.trim())) {
    if (/\btransform\b/.test(transition)) check(offFor(rule.file, sel, 'transition'), `MOT-3: ${rule.file} ${sel} moves (transform transition) but is not switched off for Reduced and Off`)
    const frames = keyframes.get(animationName)
    if (frames && MOVES.test(frames) && !SPINNERS.has(animationName) && !JS_GATED.has(animationName)) {
      check(offFor(rule.file, sel, 'animation'), `MOT-3: ${rule.file} ${sel} plays a moving animation (${animationName}) but it is not switched off for Reduced and Off`)
    }
  }
}
check(!/transform/.test(keyframes.get('bs-tutorial-pulse') ?? 'transform'), 'MOT-3: the finished-tour card (shown when the confetti is not) does not scale')

// ---- inline styles and scripts: no transition; the confetti's animation is the only one, and it follows the setting
for (const file of codeFiles) {
  const src = readFileSync(file, 'utf8')
  const rel = relative(ROOT, file).replace(/\\/g, '/')
  check(!/\btransition(Duration|Delay|Property)?\s*:\s*['"`{]/.test(src) && !/\.style\.transition/.test(src), `MOT-2: ${rel} sets a transition in an inline style (use the CSS and its tokens)`)
  check(!/\.animate\(\s*[[{]/.test(src), `MOT-2: ${rel} uses the Web Animations API (none is needed yet)`)
  if (/\banimation(Duration|Delay|Name)?\s*:/.test(src)) check(rel === 'components/tutorial/TutorialConfetti.tsx', `MOT-2: ${rel} sets an animation in an inline style`)
  if (rel !== 'state/motion.ts') check(!/matchMedia\(\s*'\(prefers-reduced-motion/.test(src), `MOT-3: ${rel} reads prefers-reduced-motion itself (use motionReduced() from state/motion.ts)`)
}
const confetti = readFileSync(join(ROOT, 'components', 'tutorial', 'TutorialConfetti.tsx'), 'utf8')
check(/return motionReduced\(\)/.test(confetti) && /if \(!alive \|\| reduced\) return null/.test(confetti), 'MOT-3: the confetti follows the Motion setting (none with Reduced / Off)')
check(/motionReduced\(\)/.test(readFileSync(join(ROOT, 'components', 'tutorial', 'TutorialDemoCursor.tsx'), 'utf8')), 'MOT-3: the demo cursor follows the Motion setting (it jumps with Reduced / Off)')

// ---- MOT-3: the setting
check(DEFAULT_SETTINGS.motion === 'follow', 'MOT-3: Follow Windows is the default')
check(normalizeMotionSetting('reduced') === 'reduced' && normalizeMotionSetting('off') === 'off' && normalizeMotionSetting('OFF') === 'follow' && normalizeMotionSetting(undefined) === 'follow' && normalizeMotionSetting(0) === 'follow', 'MOT-3: only exactly full / reduced / off; anything else follows Windows')
check(normalizeMotionSetting('full') === 'full' && normalizeMotionSetting('FULL') === 'follow', 'ST-6: `full` is a value of its own')
// ST-6 (Prompt 344): one choice for both stored values
check(Object.values(SPEED_CHOICE_LABELS).join('|') === 'Off|Fades only|Standard|Relaxed|Slow', 'ST-6: the labels')
const pair = (p: { motion: string; animationSpeed: string }): string => `${p.motion} ${p.animationSpeed}`
for (const motion of ['follow', 'full', 'reduced', 'off'] as const) {
  const now = { motion, animationSpeed: 'slow' as const }
  const speed = motion === 'full' ? 'full' : 'follow'
  check(speedChoice(now) === { follow: 'slow', full: 'slow', reduced: 'fades', off: 'off' }[motion], `ST-6: motion ${motion} is shown as one choice (${speedChoice(now)})`)
  check(pair(withSpeedChoice(now, 'off')) === 'off slow' && pair(withSpeedChoice(now, 'fades')) === 'reduced slow', `ST-6: Off and Fades only store the motion and keep the speed (from ${motion})`)
  check(pair(withSpeedChoice(now, 'standard')) === `${speed} standard`, `ST-6: a speed keeps the switch, and turns it on when it comes from Off or Fades only (from ${motion}: ${pair(withSpeedChoice(now, 'standard'))})`)
}
const settingsTsx = readFileSync(join(ROOT, 'components', 'settings', 'AppearanceSettings.tsx'), 'utf8')
const themeAt = settingsTsx.indexOf('aria-label="Theme"')
const speedAt = settingsTsx.indexOf('<SegmentedChoice label="Animation speed"')
check(themeAt > 0 && speedAt > themeAt && speedAt - themeAt < 2500 && /applyMovement\(next\)/.test(settingsTsx) && /void write\(next, /.test(settingsTsx), 'ST-6: Settings > Appearance has Speed right under Theme, applied at once and saved')
check(settingsTsx.indexOf('label="Follow Windows"') > speedAt, 'ST-6: Follow Windows is under Speed')
const main = readFileSync(join('src', 'main', 'settings', 'appSettings.ts'), 'utf8')
check(/motion: normalizeMotionSetting\(value\.motion\)/.test(main), 'MOT-3: the main process normalises the stored `motion`')

// the things that only brighten under the pointer: their fade out is the hover token
for (const [file, selector] of [['styles/buttons.css', '.bs-btn'], ['components/ClipboardWindow.css', '.bs-clipboard-window'], ['components/gallery/GalleryView.css', '.bs-gallery-star'], ['components/gallery/GalleryView.css', '.bs-gallery-check']]) {
  const transition = rules.filter((r) => r.file === file && r.selector === selector).map((r) => /transition:\s*([^;]+)/.exec(r.body)?.[1] ?? '').join('')
  check(varTokens(transition).includes('dur-hover') && !varTokens(transition).some((v) => SCALED_TOKENS.includes(v)), `AS-2: ${selector} fades back in --bs-dur-hover (${transition})`)
}

// ---- AS-1: the setting
check(DEFAULT_SETTINGS.animationSpeed === 'relaxed', 'AS-1: Relaxed is the default')
check(normalizeAnimationSpeed('standard') === 'standard' && normalizeAnimationSpeed('slow') === 'slow' && [undefined, null, 'SLOW', 6].every((v) => normalizeAnimationSpeed(v) === 'relaxed'), 'AS-1: only exactly standard / slow; anything else is Relaxed')
check(/animationSpeed: normalizeAnimationSpeed\(value\.animationSpeed/.test(main), 'AS-1: the main process normalises the stored `animationSpeed`')

console.log(`scanned ${cssFiles.length} CSS files (${declarations} transition / animation declarations, ${transitioned.length} rules with a transition) and ${codeFiles.length} script files`)
if (failures.length > 0) {
  for (const f of failures) console.log(`FAIL ${f}`)
  console.log(`verify-motion-rules: ${failures.length} FAILED`)
  process.exit(1)
}
console.log('verify-motion-rules: all checks passed')
