// Prompt 317 (spec Rev 341 HM-1, WP-1..WP-5), rebuilt by Prompt 322 (spec Rev 343 WN-1..WN-6) - the welcome page IN PREPARE, Home and the page 1 / page 2 pager in the REAL built
// app on a synthetic library (one launch; the profile's settings hold a stale `showWelcomeAtStart: false`, which must be ignored):
//     1. the start: Prepare is the open tab and, with no image selected, its canvas shows the welcome page; the Inspector (adjustments strip) is collapsed with no collapse
//        button; Home is the first control of the strip, left of the tabs, in the strip's icon-button style, and has no pressed state (an action, not a view);
//     2. the contract's texts (lead, cards, Finish card with the real Finish entries, find row, buttons), a greeting line from the user's groups, the pager (`‹` `1` `2` `›`,
//        accessible names `Page 1: Welcome` / `Page 2: Assemble`, page 1 current) and the WN-6 band thicknesses (the mock's proportions, magenta);
//     3. 1100 x 700 and 1600 x 900, Light and Dark Modern: nothing scrolls sideways or is cut off, text 12 px or larger at 4.5:1; one row of cards at 1600, Finish on its own row
//        at 1100; one primary button; WN-5: the page is centred both ways in the canvas when it fits, and starts at the top (scrolls) when it does not; the pager is bottom
//        centre above the footer. Pictures with BS322_SHOTS=<folder>;
//     4. selecting an image: the welcome page goes, the canvas and the Inspector come back in their previous state (open, then collapsed by hand and kept collapsed);
//        Home (from Prepare and from Gallery) = Prepare with the selection cleared, the welcome page back, the same greeting line (one per launch);
//     5. every button lands in its place: Open Gallery and the Finish card's button (Gallery), New figure (Assemble + the New figure form), Import images (Prepare + the open
//        dialog), Start the tutorial (the tour picker), the magnifier (the search), Open shared file (its file dialog), Connect an AI assistant (Settings > AI assistants);
//     6. the pager: `›` and `2` go to Assemble with no figure open (an open figure is closed: the landing page), the landing page carries the same pager with page 2 current and
//        is centred the same way; `1` and `‹` there do what Home does; Enter on a focused page button works;
//     7. Settings > General: `Playful greetings` only (On by default; Off = `Welcome to BlotStudio.`); no `Show the welcome page at start`, nothing of it stored;
//     8. in a tutorial Home and the pager are disabled.
// The pointer-motion loop of the illustrations has its own test (verify-pointer-motion). Needs `npm run build` first.
import { app, dialog } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'
import { THEME_TOKEN_NAMES, completeTokens, resolveTheme } from '../src/shared/themes'
import { GREETING_GROUPS, PLAIN_GREETING } from '../src/shared/welcomeGreetings'
import { FINISH_ENTRIES } from '../src/renderer/src/components/figures/finishMenu'
import { MOCK_BAND_RATIOS } from '../src/renderer/src/components/welcome/welcomeBands'
import { LICENCE_LINE, LICENCE_RIGHTS } from '../src/shared/citeStatement'
// the entries the Finish card shows (WelcomeIllustrations.tsx WELCOME_FINISH_IDS); their words must be the menu's
const WELCOME_FINISH_IDS = ['saveLibrary', 'copyImage', 'share', 'createPackage', 'exportInteractive'] as const

const phase = process.env['BS322_PHASE'] ?? ''
const lines: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  lines.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS322_SHOTS'] ?? ''

async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

const WELCOME_VISIBLE = `(() => { const e = document.querySelector('[data-testid="welcome-page"]'); return !!e && e.offsetParent !== null })()`
const LANDING_VISIBLE = `(() => { const e = document.querySelector('[data-testid="assemble-landing"]'); return !!e && e.offsetParent !== null })()`
const welcomeShown = (a: RealApp): Promise<boolean> => a.js<boolean>(WELCOME_VISIBLE)
const activeTabs = (a: RealApp): Promise<string[]> => a.js<string[]>(`[...document.querySelectorAll('.bs-topbar-tab--active')].map((e) => e.getAttribute('data-tab'))`)
const clickAction = (a: RealApp, id: string): Promise<boolean> => a.clickEl(`(b) => b.getAttribute('data-welcome-action') === ${JSON.stringify(id)}`, '[data-welcome-action]')
const inspectorWidth = (a: RealApp): Promise<number> => a.js<number>(`(() => { const p = document.querySelector('.bs-pane--inspector'); return p ? p.getBoundingClientRect().width : -1 })()`)
const inspectorButton = (a: RealApp): Promise<string | null> => a.js<string | null>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /^(Collapse|Expand) Inspector$/.test(x.getAttribute('aria-label') || '')); return b ? b.getAttribute('aria-label') : null })()`)
const selectedRows = (a: RealApp): Promise<number> => a.js<number>(`document.querySelectorAll('.bs-fstree .bs-tree-row--selected, .bs-tree-row--selected').length`)
const greetingNow = (a: RealApp): Promise<string> => a.js<string>(`(document.querySelector('[data-testid="welcome-greeting"]')?.textContent || '').trim()`)
const clickPager = (a: RealApp, scope: string, attr: string): Promise<boolean> =>
  a.js<boolean>(`(() => { const b = document.querySelector(${JSON.stringify(`${scope} .bs-page-pager ${attr}`)}); if (!b || b.disabled) return false; b.click(); return true })()`)
async function pressHome(a: RealApp): Promise<boolean> {
  await a.clickEl(`(b) => b.getAttribute('data-testid') === 'topbar-home'`, 'button')
  return a.waitFor(WELCOME_VISIBLE, 5000)
}
async function key(a: RealApp, keyCode: string): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await a.sleep(300)
}
// click the navigator's rows one by one until an image opens on the canvas (a folder or set row may come first)
async function openAnImage(a: RealApp): Promise<boolean> {
  const n = await a.js<number>(`document.querySelectorAll('.bs-tree-row[data-tree-name]').length`)
  for (let i = 0; i < n; i++) {
    await a.js(`(() => { const r = document.querySelectorAll('.bs-tree-row[data-tree-name]')[${i}]; if (r) r.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1 })) })()`)
    if (await a.waitFor(`!!document.querySelector('.bs-image-canvas')`, 2500)) return true
  }
  return false
}

// WN-5: the page box inside its scrolling canvas box: centred both ways when it fits, from the top when it does not
interface Fit { fits: boolean; top: number; bottom: number; left: number; right: number; scrollTop: number; pageH: number; boxH: number }
const FIT = (box: string, page: string): string => `(() => {
  const b = document.querySelector(${JSON.stringify(box)}); const p = document.querySelector(${JSON.stringify(page)}); if (!b || !p) return null
  const br = b.getBoundingClientRect(); const pr = p.getBoundingClientRect()
  return { fits: pr.height <= b.clientHeight + 0.5, top: pr.top - br.top, bottom: br.top + b.clientHeight - pr.bottom, left: pr.left - br.left, right: br.left + b.clientWidth - pr.right, scrollTop: b.scrollTop, pageH: pr.height, boxH: b.clientHeight }
})()`
function checkCentred(f: Fit | null, label: string): void {
  if (!f) return check(false, `${label}: the page was measured`)
  if (f.fits) check(Math.abs(f.top - f.bottom) <= 2 && Math.abs(f.left - f.right) <= 2, `${label}: WN-5 the page fits (${Math.round(f.pageH)} of ${f.boxH} px) and is centred both ways`, `gaps top ${f.top.toFixed(1)} bottom ${f.bottom.toFixed(1)} left ${f.left.toFixed(1)} right ${f.right.toFixed(1)}`)
  else check(Math.abs(f.top) <= 1 && f.scrollTop === 0 && Math.abs(f.left - f.right) <= 2, `${label}: WN-5 the page is taller than the canvas (${Math.round(f.pageH)} of ${f.boxH} px): it starts at the top and scrolls`, `top ${f.top.toFixed(1)} scroll ${f.scrollTop}`)
}

async function run(a: RealApp, dialogCalls: string[]): Promise<void> {
  lines.push(' 1. the start')
  check(await a.waitFor(WELCOME_VISIBLE, 10000), 'WN-1, WN-2: Prepare with no image selected shows the welcome page (a stored showWelcomeAtStart: false is ignored)')
  check((await activeTabs(a)).join() === 'uploadAndLabel', 'WN-1: the Prepare tab is the open tab', (await activeTabs(a)).join())
  check(await a.js<boolean>(`!!document.querySelector('.bs-pane--canvas [data-testid="welcome-page"]') && !document.querySelector('.bs-workflow-map')`), 'WN-1: the page is inside Prepare\'s canvas, in place of the old empty canvas (no workflow map)')
  check(await a.js<boolean>(`!!document.querySelector('.bs-navigator, .bs-pane--navigator') && document.querySelector('.bs-pane--navigator').getBoundingClientRect().width > 100`), 'WN-1: the library / image list stays as it is')
  check((await inspectorWidth(a)) <= 1.5 && (await inspectorButton(a)) === null, 'WN-1: the Inspector (adjustments strip) is collapsed while the page shows, with no collapse button', `${await inspectorWidth(a)} / ${await inspectorButton(a)}`)
  const strip = await a.js<{ homeRight: number; firstTabLeft: number; firstInStrip: boolean; homeLabel: string | null; homeTitle: string | null; same: boolean; pressed: string | null; sizes: string }>(`(() => {
    const home = document.querySelector('[data-testid="topbar-home"]'); const tab = document.querySelector('.bs-topbar-tab'); const bin = document.querySelector('[aria-label="Recycle Bin"]')
    const bar = document.querySelector('.bs-topbar'); const firstBtn = bar.querySelector('button')
    const h = home.getBoundingClientRect(); const b = bin.getBoundingClientRect()
    const cls = (e) => ['bs-btn', 'bs-btn--sm', 'bs-topbar-history-btn', 'bs-topbar-icon-btn'].every((c) => e.classList.contains(c))
    return { homeRight: h.right, firstTabLeft: tab.getBoundingClientRect().left, firstInStrip: firstBtn === home, homeLabel: home.getAttribute('aria-label'), homeTitle: home.getAttribute('title'), pressed: home.getAttribute('aria-pressed'),
      same: cls(home) && cls(bin) && Math.abs(h.height - b.height) < 0.5 && getComputedStyle(home).borderRadius === getComputedStyle(bin).borderRadius && !!home.querySelector('svg.bs-topbar-icon') && (home.textContent || '').trim() === '', sizes: h.width + 'x' + h.height + ' / ' + b.width + 'x' + b.height }
  })()`)
  check(strip.firstInStrip && strip.homeRight <= strip.firstTabLeft + 0.5, 'HM-1: Home is the first control of the strip, left of the tabs')
  check(strip.homeLabel === 'Home' && strip.homeTitle === 'Home', 'HM-1: aria-label and tooltip `Home`', `${strip.homeLabel} / ${strip.homeTitle}`)
  check(strip.same, 'HM-1: icon only, the same button classes, height and corners as the strip\'s Recycle Bin button', strip.sizes)
  check(strip.pressed === null, 'WN-3: Home has no pressed state (an action; the Prepare tab is the open one)', String(strip.pressed))

  lines.push(' 2. the texts, the pager and the bands')
  const t = await a.js<{ greeting: string; lead: string; cards: string[]; texts: string[]; buttons: string[]; finish: string[]; find: string; footer: string; primaries: string[] }>(`(() => {
    const q = (s) => document.querySelector(s); const all = (s) => [...document.querySelectorAll(s)]
    return { greeting: q('[data-testid="welcome-greeting"]').textContent.trim(), lead: q('.bs-wp-lead').textContent.trim(),
      cards: all('.bs-wp-card-title').map((e) => e.textContent.replace(/\\s+/g, ' ').trim()), texts: all('.bs-wp-card-text').map((e) => e.textContent.trim()),
      buttons: all('[data-welcome-action]').map((e) => (e.getAttribute('aria-label') || e.textContent).trim()), finish: all('.bs-wp-finish-list li').map((e) => e.textContent.trim()),
      find: q('.bs-wp-find h2').textContent.trim() + ' ' + q('.bs-wp-find p').textContent.trim(), footer: q('.bs-wp-footer').textContent.replace(/\\s+/g, ' ').trim(),
      primaries: all('.bs-wp .bs-btn--primary').map((e) => e.textContent.trim()) }
  })()`)
  const allLines = GREETING_GROUPS.flatMap((g) => [...g.lines])
  check(allLines.includes(t.greeting) || t.greeting === PLAIN_GREETING, 'WP-3: the title is a line of the user\'s groups', t.greeting)
  check(GREETING_GROUPS[0].lines.includes(t.greeting), 'WP-3: the first start of a profile greets with a FIRST VISIT line', t.greeting)
  check(t.lead === 'Every panel stays linked to its original scan, and the scan is never changed.', 'WP-1: the lead line word for word', t.lead)
  check(t.cards.join('|') === '1 Prepare|2 Assemble|3 Gallery|Share and publish', 'WP-2: the cards 1 Prepare, 2 Assemble, 3 Gallery and Share and publish', t.cards.join('|'))
  check(t.texts.join('|') === 'Crop scans, mark kDa sizes and quantify the bands.|Drop crops into a grid. Labels follow. Then Finish to save.|Search, compare and star every finished figure.|Copy, save, share or publish it. Let readers explore it.', 'WP-2: the one-line texts word for word', t.texts.join('|'))
  check(t.buttons.join('|') === 'Start the tutorial|Import images|New figure|Open Gallery|Open Gallery to send a figure|Search library|Open shared file|Connect an AI assistant', 'WP-1, WP-2: the buttons', t.buttons.join('|'))
  const realFinish = WELCOME_FINISH_IDS.map((id) => FINISH_ENTRIES.find((e) => e.id === id)?.label)
  check(t.finish.join('|') === realFinish.join('|') && t.finish.length === 5, 'WP-2: the Finish card lists real Finish menu entries with their words', t.finish.join('|'))
  check(t.find === 'Lost a blot? Find it fast. Press Ctrl+Shift+F or the magnifier in the top bar and type what you remember. A protein, a tag, a scribbled note: it is all searchable.', 'WP-2: the find row word for word', t.find)
  check(/^BlotStudio · Version \d+\.\d+\.\d+/.test(t.footer), 'WP-2: footer `BlotStudio · Version <version>`', t.footer)
  check(t.primaries.join('|') === 'Start the tutorial', 'WP-5: one standout (the only primary button is Start the tutorial)', t.primaries.join('|'))
  check(await a.js<boolean>(`[...document.querySelectorAll('[data-welcome-card] svg.bs-tab-icon')].map((s) => s.getAttribute('data-tab-icon')).join() === 'uploadAndLabel,myFigures,gallery'`), 'WP-2: each step card shows its tab icon (TB-2)')
  const pager = await a.js<{ texts: string[]; names: string[]; current: string[]; disabled: boolean[]; focusable: boolean }>(`(() => {
    const bs = [...document.querySelectorAll('.bs-wp .bs-page-pager button')]
    return { texts: bs.map((b) => b.textContent.trim()), names: bs.map((b) => b.getAttribute('aria-label')), current: bs.filter((b) => b.getAttribute('aria-current') === 'page').map((b) => b.getAttribute('aria-label')),
      disabled: bs.map((b) => b.disabled), focusable: bs.every((b) => b.tabIndex >= 0) }
  })()`)
  check(pager.texts.join(' ') === '‹ 1 2 ›', 'WN-4: the pager `‹` `1` `2` `›`', pager.texts.join(' '))
  check(pager.names[1] === 'Page 1: Welcome' && pager.names[2] === 'Page 2: Assemble', 'WN-4: accessible names Page 1: Welcome and Page 2: Assemble', pager.names.join(' | '))
  check(pager.current.join() === 'Page 1: Welcome', 'WN-4: page 1 is marked current', pager.current.join())
  check(pager.disabled.join() === 'true,false,false,false' && pager.focusable, 'WN-4: `‹` is off on page 1; the others are Tab-reachable buttons', pager.disabled.join())
  const bands = await a.js<Record<string, number[]>>(`(() => {
    const th = (card) => [...document.querySelectorAll('[data-welcome-card="' + card + '"] .bs-wp-fill-band[data-band-thickness]')].map((r) => Number(r.getAttribute('height')))
    return { assemble: th('myFigures'), prepare: th('uploadAndLabel'), finish: th('finish') }
  })()`)
  for (const [k, ratios] of Object.entries(MOCK_BAND_RATIOS)) {
    const got = bands[k] ?? []
    const distinct = new Set(got.map((v) => v.toFixed(1))).size
    const prop = got.length === ratios.length && got.every((v, i) => Math.abs(v / got[0] - ratios[i] / ratios[0]) < 0.06)
    check(distinct >= 3 && prop, `WN-6: the ${k} magenta bands have different thicknesses in the mock's proportions (${got.join(' / ')})`)
  }

  // Prompt 339 SF-3: the blot and everything on it are turned by one angle; the kDa numbers and the Quantify side stay upright
  const turns = await a.js<Record<string, number[]>>(`(() => {
    const svg = document.querySelector('[data-welcome-card="uploadAndLabel"] .bs-wp-ill-svg'); const root = svg.getScreenCTM()
    const angle = (e) => { const m = e.getScreenCTM(); return Math.round((Math.atan2(m.b, m.a) - Math.atan2(root.b, root.a)) * 1800 / Math.PI) / 10 }
    const of = (s) => [...svg.querySelectorAll(s)].map(angle)
    return { paper: of('.bs-wp-blot > .bs-wp-ill-paper'), ticks: of('.bs-wp-ill-tick'), bands: of('.bs-wp-fill-grey, .bs-wp-fill-band'), crop: of('.bs-wp-ill-crop, .bs-wp-ill-handle'), regions: of('.bs-wp-ill-region'), upright: of('.bs-wp-ill-num, .bs-wp-ill-label, .bs-wp-ill-peak') }
  })()`)
  for (const [part, count] of [['paper', 1], ['ticks', 6], ['bands', 8], ['crop', 5], ['regions', 4]] as const) check(turns[part].length === count && turns[part].every((d) => d === -2), `SF-3: Prepare picture, ${part} turned by -2 degrees`, JSON.stringify(turns[part]))
  check(turns.upright.length > 0 && turns.upright.every((d) => d === 0), 'SF-3: the kDa numbers and the Quantify side stay upright', JSON.stringify(turns.upright))

  lines.push(' 3. layout, light and dark, centred')
  for (const theme of ['lightModern', 'darkModern']) {
    await setTheme(a, theme)
    for (const [w, h] of [[1100, 700], [1600, 900]] as const) {
      await a.size(w, h)
      await a.sleep(500)
      const problems = await drawnTextProblems(a, '.bs-wp')
      check(problems.length === 0, `${theme} ${w} x ${h}: nothing cut off or sideways, text 12 px or larger at 4.5:1`, problems.slice(0, 6).join('; '))
      const lay = await a.js<{ sameRow: boolean; below: boolean; overflow: string[]; pagerCentred: boolean; pagerAboveFooter: boolean }>(`(() => {
        const g = document.querySelector('.bs-wp-make').getBoundingClientRect(); const f = document.querySelector('.bs-wp-finish').getBoundingClientRect(); const page = document.querySelector('.bs-wp').getBoundingClientRect()
        const overflow = [...document.querySelectorAll('.bs-wp-page *')].filter((e) => e.getBoundingClientRect().width > 0 && (e.getBoundingClientRect().right > page.right + 0.5 || e.getBoundingClientRect().left < page.left - 0.5)).map((e) => e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className).slice(0, 5)
        const pg = document.querySelector('.bs-wp .bs-page-pager').getBoundingClientRect(); const ft = document.querySelector('.bs-wp-footer').getBoundingClientRect(); const pp = document.querySelector('.bs-wp-page').getBoundingClientRect()
        return { sameRow: Math.abs(g.top - f.top) < 40 && f.left >= g.right - 1, below: f.top >= g.bottom - 1, overflow, pagerCentred: Math.abs((pg.left + pg.right) / 2 - (pp.left + pp.right) / 2) < 2, pagerAboveFooter: pg.bottom <= ft.top + 0.5 }
      })()`)
      check(lay.overflow.length === 0, `${theme} ${w} x ${h}: every part of the page is inside the canvas`, lay.overflow.join(', '))
      check(w >= 1600 ? lay.sameRow : lay.below, `${theme} ${w} x ${h}: ${w >= 1600 ? 'the cards and Finish in one row' : 'Finish on its own row below the cards'}`)
      check(lay.pagerCentred && lay.pagerAboveFooter, `${theme} ${w} x ${h}: WN-4 the pager is bottom centre, above the footer`)
      checkCentred(await a.js<Fit | null>(FIT('.bs-wp', '.bs-wp-page')), `${theme} ${w} x ${h}`)
      if (SHOTS) await a.shot(path.join(SHOTS, `welcome-${theme}-${w}x${h}.png`))
    }
    // Prompt 339 SF-5: the Gallery picture's star has the colour of the real Gallery star
    const star = await a.js<{ fill: string; real: string }>(`(() => { const probe = document.createElement('span'); probe.style.color = 'var(--bs-warning-text-3)'; document.body.appendChild(probe); const real = getComputedStyle(probe).color; probe.remove(); return { fill: getComputedStyle(document.querySelector('.bs-wp-ill-star')).fill, real } })()`)
    check(star.fill === star.real, `${theme}: SF-5 the star is filled with the Gallery star's colour`, JSON.stringify(star))
  }
  check(/\.bs-gallery-star\.is-on \{ color: var\(--bs-warning-text-3\); \}/.test(fs.readFileSync('src/renderer/src/components/gallery/GalleryView.css', 'utf8')), 'SF-5: the real Gallery star still uses that token')
  await setTheme(a, 'lightModern')
  await a.size(1280, 800)
  await a.sleep(400)

  // Prompt 330C (FR-6 repaired): the step arrows were never shown (no container bs-wpc, the card clipped them). Now each sits in the gap between two cards while the three sit in one row,
  // card 3 -> Finish only while Finish is beside the cards; none when the cards wrap. BS330C_SHOTS=<folder>: screenshots.
  lines.push(' 3b. the step arrows (P330C)')
  const SHOTS_330C = process.env['BS330C_SHOTS'] ?? ''
  for (const [w, h, name] of [[1600, 900, 'wide'], [1100, 760, 'medium'], [820, 760, 'narrow']] as const) {
    await a.size(w, h)
    await a.sleep(500)
    const st = await a.js<{ oneRow: boolean; finishBeside: boolean; arrows: { tab: string; shown: boolean; between: boolean; overlaps: boolean }[] }>(`(() => {
      const cards = [...document.querySelectorAll('.bs-wp-cards > .bs-wp-card')].concat([document.querySelector('.bs-wp-card--finish')])
      const r = cards.map((c) => c.getBoundingClientRect())
      const oneRow = Math.abs(r[0].top - r[1].top) < 2 && Math.abs(r[1].top - r[2].top) < 2
      const finishBeside = Math.abs(r[2].top - r[3].top) < 40 && r[3].left >= r[2].right
      const arrows = [0, 1, 2].map((i) => {
        const el = cards[i].querySelector('.bs-wp-arrow'); const b = el.getBoundingClientRect(); const shown = getComputedStyle(el).display !== 'none' && b.width > 0
        return { tab: cards[i].className, shown, between: b.left >= r[i].right && b.right <= r[i + 1].left && b.top >= r[i].top && b.bottom <= r[i].bottom,
          overlaps: r.some((c) => b.left < c.right && b.right > c.left && b.top < c.bottom && b.bottom > c.top) }
      })
      return { oneRow, finishBeside, arrows }
    })()`)
    const want = [st.oneRow, st.oneRow, st.oneRow && st.finishBeside]
    check(st.arrows.every((x, i) => x.shown === want[i]), `P330C ${name} ${w}: arrows shown only between cards in one row (one row ${st.oneRow}, Finish beside ${st.finishBeside})`, JSON.stringify(st.arrows.map((x) => x.shown)))
    check(st.arrows.every((x) => !x.shown || (x.between && !x.overlaps)), `P330C ${name} ${w}: every shown arrow lies in the gap between its two cards, overlapping no card`, JSON.stringify(st.arrows))
    if (name === 'wide') check(st.oneRow && st.arrows[0].shown, `P330C ${name} ${w}: at a wide canvas the arrows are shown`)
    if (SHOTS_330C) await a.shot(path.join(SHOTS_330C, `welcome-${name}-${w}.png`))
  }
  await a.size(1280, 800)
  await a.sleep(400)

  lines.push(' 4. selecting an image, Home')
  const greeting = await greetingNow(a)
  check(await openAnImage(a), 'an image opens from the navigator')
  await a.sleep(800)
  check(!(await welcomeShown(a)), 'WN-1: with an image selected the welcome page is gone')
  check((await inspectorWidth(a)) > 100 && (await inspectorButton(a)) === 'Collapse Inspector', 'WN-1: the Inspector comes back open (its previous state)', String(await inspectorWidth(a)))
  check(await pressHome(a), 'WN-3: Home brings the welcome page back')
  check((await activeTabs(a)).join() === 'uploadAndLabel' && (await selectedRows(a)) === 0, 'WN-3: Home = Prepare with the image selection cleared', `${(await activeTabs(a)).join()} / ${await selectedRows(a)} selected`)
  check((await inspectorWidth(a)) <= 1.5, 'WN-1: the Inspector is collapsed again while the page shows')
  check((await greetingNow(a)) === greeting, 'WN-2: one greeting per launch (the same line when the page reappears)', `${greeting} -> ${await greetingNow(a)}`)
  check(await openAnImage(a), 'an image opens again')
  await a.sleep(600)
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Collapse Inspector'`, 'button')
  await a.sleep(500)
  check((await inspectorWidth(a)) <= 1.5 && (await inspectorButton(a)) === 'Expand Inspector', 'the Inspector collapsed by hand')
  await pressHome(a)
  check(await openAnImage(a), 'Home, then an image again')
  await a.sleep(600)
  check((await inspectorButton(a)) === 'Expand Inspector' && (await inspectorWidth(a)) <= 1.5, 'WN-1: the hand-collapsed Inspector stays collapsed (its previous state)', String(await inspectorButton(a)))
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Expand Inspector'`, 'button')
  await a.sleep(400)
  await a.clickEl(`(b) => b.getAttribute('data-tab') === 'gallery'`, '.bs-topbar-tab')
  await a.sleep(500)
  check(await pressHome(a), 'WN-3: Home from Gallery')
  check((await activeTabs(a)).join() === 'uploadAndLabel' && (await selectedRows(a)) === 0, 'WN-3: Home from Gallery = Prepare, nothing selected, the welcome page', (await activeTabs(a)).join())

  lines.push(' 5. every button lands in its place')
  check(await clickAction(a, 'gallery'), 'Open Gallery pressed')
  check(!(await welcomeShown(a)) && (await activeTabs(a)).join() === 'gallery', 'Open Gallery: the Gallery tab', (await activeTabs(a)).join())
  check(await pressHome(a), 'Home brings the welcome page back')
  check(await clickAction(a, 'finishGallery'), 'Open Gallery to send a figure pressed')
  check((await activeTabs(a)).join() === 'gallery' && !(await welcomeShown(a)), 'Open Gallery to send a figure: the Gallery tab')
  await pressHome(a)
  check(await clickAction(a, 'newFigure'), 'New figure pressed')
  check(await a.waitFor(`(() => { const f = document.querySelector('.bs-new-panel-form'); return !!f && f.offsetParent !== null })()`, 5000) && (await activeTabs(a)).join() === 'myFigures', 'New figure: Assemble with the New figure form', (await activeTabs(a)).join())
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Cancel'`, '.bs-new-panel-form button')
  await pressHome(a)
  const before = dialogCalls.length
  check(await clickAction(a, 'import'), 'Import images pressed')
  await a.sleep(600)
  check((await activeTabs(a)).join() === 'uploadAndLabel', 'Import images: the Prepare tab', (await activeTabs(a)).join())
  check(dialogCalls.length === before + 1, 'Import images: the open dialog was asked for', String(dialogCalls.length - before))
  check(await clickAction(a, 'tutorial'), 'Start the tutorial pressed')
  check(await a.waitFor(`!!document.querySelector('[role="dialog"][aria-label="Start the tutorial?"]')`, 4000), 'Start the tutorial: the tour picker opens')
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Cancel'`, '[role="dialog"] button')
  check(await a.waitFor(`!document.querySelector('[role="dialog"][aria-label="Start the tutorial?"]')`, 3000) && (await welcomeShown(a)), 'Cancel: back on the welcome page')
  check(await clickAction(a, 'search'), 'the magnifier pressed')
  check(await a.waitFor(`!!document.querySelector('.bs-lsearch[role="dialog"]')`, 3000), 'the magnifier: the library search opens')
  await key(a, 'Escape')
  check(await a.waitFor(`!document.querySelector('.bs-lsearch[role="dialog"]')`, 3000), 'the search closes')
  const beforeShare = dialogCalls.length
  check(await clickAction(a, 'openShared'), 'Open shared file pressed')
  await a.sleep(600)
  check(dialogCalls.length === beforeShare + 1, 'Open shared file: its file dialog was asked for', String(dialogCalls.length - beforeShare))
  check(await clickAction(a, 'connectAi'), 'Connect an AI assistant pressed')
  check(await a.waitFor(`document.querySelector('.bs-settings-nav [aria-selected="true"]')?.getAttribute('data-settings-page') === 'ai'`, 4000), 'Connect an AI assistant: Settings at AI assistants')
  await key(a, 'Escape')
  await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 3000)
  check(await welcomeShown(a), 'the page is still there after Settings closes')
  await a.clickEl(`(b) => b.getAttribute('data-tab') === 'myFigures'`, '.bs-topbar-tab')
  check(!(await welcomeShown(a)) && (await activeTabs(a)).join() === 'myFigures', 'clicking another tab leaves Prepare (and its welcome page)')
  await a.clickEl(`(b) => b.getAttribute('data-tab') === 'uploadAndLabel'`, '.bs-topbar-tab')
  check(await a.waitFor(WELCOME_VISIBLE, 3000), 'the Prepare tab with nothing selected shows the welcome page again')

  lines.push(' 6. the pager')
  // open a figure in Assemble first (the landing's `Open last opened figure`), so page 2 has a figure to close
  await a.clickEl(`(b) => b.getAttribute('data-tab') === 'myFigures'`, '.bs-topbar-tab')
  const lastLink = await a.waitFor(`[...document.querySelectorAll('a, button')].some((x) => (x.textContent || '').trim() === 'Open last opened figure')`, 6000)
  if (lastLink) {
    await a.js(`(() => { const x = [...document.querySelectorAll('a, button')].find((y) => (y.textContent || '').trim() === 'Open last opened figure'); if (x) x.click() })()`)
    check(await a.waitFor(`document.querySelector('[data-tutorial="export-figure"]') !== null && !${LANDING_VISIBLE}`, 8000), 'a figure is open in Assemble')
  } else check(false, 'Assemble offers the last opened figure (seeded in the settings)')
  await pressHome(a)
  check(await clickPager(a, '.bs-wp', '[data-page-step="next"]'), '`›` pressed on the welcome page')
  check(await a.waitFor(LANDING_VISIBLE, 5000) && (await activeTabs(a)).join() === 'myFigures', 'WN-4: `›` = the Assemble tab with no figure open (the open figure was closed: the landing page)', (await activeTabs(a)).join())
  const lp = await a.js<{ names: string[]; current: string[]; disabled: boolean[] }>(`(() => { const bs = [...document.querySelectorAll('[data-testid="assemble-landing"] .bs-page-pager button')]; return { names: bs.map((b) => b.getAttribute('aria-label')), current: bs.filter((b) => b.getAttribute('aria-current') === 'page').map((b) => b.getAttribute('aria-label')), disabled: bs.map((b) => b.disabled) } })()`)
  check(lp.names.join('|') === 'Previous page|Page 1: Welcome|Page 2: Assemble|Next page' && lp.current.join() === 'Page 2: Assemble' && lp.disabled.join() === 'false,false,false,true', 'WN-4: the landing page carries the same pager, page 2 current, `›` off', JSON.stringify(lp))
  for (const [w, h] of [[1100, 700], [1600, 900]] as const) {
    await a.size(w, h)
    await a.sleep(500)
    checkCentred(await a.js<Fit | null>(FIT('[data-testid="assemble-landing"]', '.bs-al-page')), `the Assemble landing ${w} x ${h}`)
    if (SHOTS) await a.shot(path.join(SHOTS, `landing-${w}x${h}.png`))
  }
  await a.size(1280, 800)
  check(await clickPager(a, '[data-testid="assemble-landing"]', '[data-page="1"]'), '`1` pressed on the landing page')
  check(await a.waitFor(WELCOME_VISIBLE, 5000) && (await activeTabs(a)).join() === 'uploadAndLabel' && (await selectedRows(a)) === 0, 'WN-4: page 1 does what Home does (Prepare, nothing selected, the welcome page)')
  check(await clickPager(a, '.bs-wp', '[data-page="2"]'), '`2` pressed on the welcome page')
  check(await a.waitFor(LANDING_VISIBLE, 5000), 'WN-4: `2` = the Assemble landing page')
  check(await clickPager(a, '[data-testid="assemble-landing"]', '[data-page-step="previous"]'), '`‹` pressed on the landing page')
  check(await a.waitFor(WELCOME_VISIBLE, 5000) && (await activeTabs(a)).join() === 'uploadAndLabel', 'WN-4: `‹` on the landing page = the welcome page')
  await a.js(`document.querySelector('.bs-wp .bs-page-pager [data-page="2"]').focus()`)
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
  a.win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
  check(await a.waitFor(LANDING_VISIBLE, 5000), 'WN-4: Enter on the focused `2` goes to page 2')
  await pressHome(a)

  lines.push(' 7. Settings > General')
  check(await showSettingsPage(a, 'General'), 'Settings > General opens')
  const sw = await a.js<{ start: boolean; playful: boolean | null; text: string }>(`(() => { const i = document.querySelector('[data-settings-row="playful-greetings"] input'); return { start: !!document.querySelector('[data-settings-row="welcome-at-start"]'), playful: i ? i.checked : null, text: document.querySelector('.bs-settings-body').innerText } })()`)
  check(!sw.start && !/Show the welcome page at start/.test(sw.text), 'WN-2: no `Show the welcome page at start` in Settings > General')
  check(sw.playful === true, 'Playful greetings is On by default', String(sw.playful))
  // Prompt 339 SF-2: the licence line, in Settings > General and in the Cite window, and not in the text a user copies
  const licence = (scope: string): Promise<string[]> => a.js<string[]>(`[...document.querySelectorAll(${JSON.stringify(`${scope} [data-licence-line]`)})].map((e) => e.textContent.trim())`)
  check((await licence('.bs-settings-modal')).join('|') === LICENCE_LINE, 'SF-2: Settings > General states the licence once', (await licence('.bs-settings-modal')).join('|'))
  const rights = (scope: string): Promise<string> => a.js<string>(`[...document.querySelectorAll(${JSON.stringify(`${scope} [data-licence-rights]`)})].map((e) => e.textContent.trim()).join('|')`)
  check((await rights('.bs-settings-modal')) === LICENCE_RIGHTS, 'CL-3: under it, once, what the licence means', await rights('.bs-settings-modal'))
  check((await drawnTextProblems(a, '#bs-settings-general .bs-settings-lead')).length === 0, 'SF-2: the about block and the licence are not cut off')
  await key(a, 'Escape')
  await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 3000)
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Cite BlotStudio'`, 'button')
  check(await a.waitFor(`!!document.querySelector('.bs-cite-modal')`, 4000), 'the Cite window opens')
  check((await licence('.bs-cite-modal')).join('|') === LICENCE_LINE, 'SF-2: the Cite window states the licence once', (await licence('.bs-cite-modal')).join('|'))
  check((await rights('.bs-cite-modal')) === LICENCE_RIGHTS, 'CL-3: and what it means', await rights('.bs-cite-modal'))
  check(await a.js<boolean>(`!/GPL|General Public/.test(document.querySelector('.bs-cite-modal [data-cite-statement]').textContent)`), 'SF-2: the text a user copies is unchanged (no licence in it)')
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Close'`, '.bs-cite-modal button')
  await showSettingsPage(a, 'General')
  await a.clickEl(`(l) => l.getAttribute('data-settings-row') === 'playful-greetings'`, 'label')
  await key(a, 'Escape')
  await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 3000)
  check((await greetingNow(a)) === PLAIN_GREETING, 'Playful greetings Off: the title is `Welcome to BlotStudio.`')
  await showSettingsPage(a, 'General')
  await a.clickEl(`(l) => l.getAttribute('data-settings-row') === 'playful-greetings'`, 'label')
  await a.sleep(500)
  const stored = await a.js<{ playfulGreetings: boolean; welcomeGreetings?: { launches: number } }>('window.api.fileNav.readSettings()')
  check(stored.playfulGreetings === true && !('showWelcomeAtStart' in stored), 'Playful greetings back On is stored; the read settings carry no showWelcomeAtStart', JSON.stringify(Object.keys(stored).filter((k) => /welcome|playful/i.test(k))))
  check((stored.welcomeGreetings?.launches ?? 0) === 1, 'the greeting memory is in app settings (one launch so far)', JSON.stringify(stored.welcomeGreetings ?? null))
  await key(a, 'Escape')
  await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 3000)

  lines.push(' 8. in a tutorial')
  check(await clickAction(a, 'tutorial'), 'Start the tutorial pressed')
  await a.waitFor(`!!document.querySelector('[role="dialog"][aria-label="Start the tutorial?"]')`, 4000)
  check(await a.clickEl(`(b) => b.getAttribute('aria-pressed') === 'true'`, '.bs-tutorial-flow-list button'), 'the first tour row starts the tour')
  check(await a.waitFor(`window.api.library.getStatus().then((s) => !!s.tutorial)`, 60000), 'the tutorial runs')
  check(await a.waitFor(`(() => { const h = document.querySelector('[data-testid="topbar-home"]'); return !!h && h.disabled })()`, 20000), 'WN-3: Home is disabled during the tutorial, like the Library button')
  check(await a.js<boolean>(`(() => { const h = document.querySelector('[data-testid="topbar-home"]'); const l = document.querySelector('[data-tutorial="library-switch"]'); return h.getAttribute('title') === l.getAttribute('title') && h.dataset.shaded === 'true' })()`), 'Home has the Library button\'s shaded look and tooltip')
  check(await a.js<boolean>(`[...document.querySelectorAll('.bs-page-pager button')].every((b) => b.disabled)`), 'WN-4: any pager on screen is disabled in the tutorial')
}

async function child(): Promise<void> {
  const root = process.env['BS322_ROOT'] ?? ''
  const out = process.env['BS322_OUT'] ?? ''
  const dialogCalls: string[] = []
  // the native file dialogs are answered `cancelled` and counted (the real dialog would wait for a person)
  ;(dialog as unknown as { showOpenDialog: (...args: unknown[]) => Promise<{ canceled: boolean; filePaths: string[] }> }).showOpenDialog = async () => {
    dialogCalls.push('open')
    return { canceled: true, filePaths: [] }
  }
  try {
    const a = await launchRealApp(root)
    await a.size(1280, 800)
    await run(a, dialogCalls)
    a.win.destroy()
  } catch (error) {
    check(false, 'the run failed', error instanceof Error ? error.stack ?? error.message : String(error))
  }
  fs.writeFileSync(out, lines.join('\n') + '\n')
  app.exit(0)
}

async function parent(): Promise<void> {
  const problem = buildProblem()
  if (problem) return check(false, `the real app can be started: ${problem}`)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-322-welcome-'))
  try {
    const fixture = await buildFixture(root)
    // a profile from before Prompt 322: `Show the welcome page at start` Off (must be ignored), and a last opened figure for the pager checks
    const settingsFile = path.join(root, 'ud-normal', 'settings.json')
    const stored = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, unknown>
    stored['showWelcomeAtStart'] = false
    stored['lastOpenedFigureId'] = { [fixture.library]: fixture.figures.review }
    fs.writeFileSync(settingsFile, JSON.stringify(stored))
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
    const out = path.join(root, 'phase-1.txt')
    const env: NodeJS.ProcessEnv = { ...process.env, BS322_PHASE: '1', BS322_ROOT: root, BS322_OUT: out }
    delete env['ELECTRON_RUN_AS_NODE']
    const run = spawnSync(process.execPath, [process.argv[1]], { env, cwd: path.resolve('.'), windowsHide: true, timeout: 260000, stdio: 'ignore' })
    if (fs.existsSync(out)) {
      const text = fs.readFileSync(out, 'utf8').trimEnd()
      lines.push(text)
      failures += text.split('\n').filter((l) => l.includes('FAIL')).length
    } else check(false, 'the launch wrote no result', `exit ${run.status}`)
  } finally {
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {
      // a lock on the temp folder: it is in the OS temp folder
    }
  }
}

app.on('window-all-closed', () => undefined)
if (phase) {
  prepareRealApp(path.join(process.env['BS322_ROOT'] ?? '', 'ud-normal'))
  void app.whenReady().then(child)
} else {
  void app.whenReady().then(async () => {
    try {
      await parent()
    } catch (error) {
      check(false, 'the run failed', error instanceof Error ? error.stack ?? error.message : String(error))
    }
    console.log(lines.join('\n'))
    console.log(failures === 0 ? 'verify-visual-welcome-page: all checks passed' : `verify-visual-welcome-page: ${failures} FAILED`)
    app.exit(failures === 0 ? 0 : 1)
  })
}
