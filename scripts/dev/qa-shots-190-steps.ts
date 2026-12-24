// Prompt 190 - the picture list: what each session of the real app does and which pictures it takes. Driver: qa-shots-190.ts. File name = number + short name.
import fs from 'node:fs'
import path from 'node:path'
import type { Driver } from './qa-shots-190'

const TITLE_BAR = { x: 0, y: 0 }

async function openImage(d: Driver, prefix: string): Promise<void> {
  await d.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith(${JSON.stringify(prefix)})); rows[0].click() })()`)
  await d.sleep(2500)
}
async function openFigure(d: Driver, prefix: string): Promise<void> {
  await d.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await d.sleep(700)
  await openImage(d, prefix)
  await d.sleep(500)
}
const byTitle = (t: string): string => `b => (b.title || b.getAttribute('aria-label') || '') === ${JSON.stringify(t)}`
const byText = (t: string): string => `b => (b.textContent || '').trim() === ${JSON.stringify(t)}`
const byStart = (t: string): string => `b => (b.textContent || '').trim().startsWith(${JSON.stringify(t)})`

async function titleBars(d: Driver, names: [string, string, string], widths: [number, number, number]): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await d.size(widths[i], 800)
    await d.shot(names[i], { x: TITLE_BAR.x, y: TITLE_BAR.y, width: widths[i], height: 70 })
  }
  await d.size(1280, 800)
}

async function lightSession(d: Driver): Promise<void> {
  // ---- 01 / 02 / 03 / 04: the workflow map
  await d.shot('01a-map-light')
  const centre = await d.js<number>(`(() => { const e = document.querySelector('[data-tutorial="crop-canvas"], .bs-image-canvas, main'); return e ? Math.round(e.getBoundingClientRect().width) : -1 })()`)
  await d.size(1100, 800)
  d.log('narrow window: canvas width', centre, 'at 1280; now', await d.js(`window.innerWidth`))
  await d.shot('02-map-narrow')
  await d.size(1280, 800)
  await d.clickEl(byText('Hide this'), 'button, a')
  await d.sleep(500)
  await d.shot('03-map-hidden')
  await d.clickEl(byTitle('Settings'))
  await d.sleep(700)
  await d.shot('04-settings-appearance')
  // put the map back with the switch (the same switch the picture shows)
  await d.js(`(() => { const l = [...document.querySelectorAll('label')].find((x) => (x.textContent || '').includes('workflow map')); const i = l && l.querySelector('input'); if (i) i.click() })()`)
  await d.sleep(500)
  await d.clickEl(byText('Close'))
  await d.sleep(400)

  // ---- 20a: the title bar crop at actual size, light
  await d.shot('20a-titlebar-light', { x: 0, y: 0, width: 1280, height: 44 })

  // ---- My Figures: the chart figure
  await openFigure(d, 'Figure 2')
  await d.clickEl(byText('Fit'))
  await d.sleep(600)
  await d.js(`[...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 20 && ['auto', 'scroll'].includes(getComputedStyle(e).overflowY) && e.getBoundingClientRect().x > 430 && e.getBoundingClientRect().x < 460).forEach((e) => { e.scrollTop = 99999 })`)
  await d.sleep(400)
  await d.shot('13-chart-figure')
  await d.mouseClick(780, 520) // the chart
  await d.sleep(600)
  await d.shot('14-details-chart')

  // ---- 15: Finish closed / open (hover opens it)
  const fin = await d.centerOf('.bs-figure-grid-finish-wrap')
  d.log('finish wrap centre', JSON.stringify(fin))
  await d.mouseClick(300, 600) // click away: nothing selected
  await d.shot('15a-finish-closed', { x: 440, y: 44, width: 580, height: 170 })
  if (fin) await d.hover(fin.x + 20, fin.y)
  await d.sleep(500)
  const open = await d.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)
  if (!open) await d.clickEl(byText('▾'), '.bs-figure-grid-finish-wrap button')
  await d.shot('15b-finish-open')

  // ---- 16: Save to library and the toast
  const saved = await d.clickEl(byStart('Save to library'), '.bs-figure-grid-export-menu button')
  d.log('Save to library clicked', saved)
  await d.waitFor(`[...document.querySelectorAll('[role=status], [class*=toast]')].some((e) => /Saved to/.test(e.textContent || ''))`, 20000)
  await d.shot('16-save-toast')
  await d.js(`(() => { const t = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === '×' && (b.parentElement?.parentElement?.textContent || '').includes('Saved to')); if (t) t.click() })()`)
  await d.sleep(500)

  // ---- 19: the crop browser in its four views (My Figures' crop browser)
  for (const [view, file] of [['Details', '19a-crops-details'], ['List', '19b-crops-list'], ['Grid', '19c-crops-grid'], ['Cards', '19d-crops-cards']] as const) {
    await d.clickEl(byText(view))
    await d.sleep(500)
    await d.shot(file)
  }
  await d.clickEl(byText('List'))

  // ---- 17 / 18: the Gallery's selection bar
  await d.clickEl(byText('Gallery'))
  await d.sleep(2000)
  await d.clickEl(byText('Select'))
  await d.sleep(500)
  await d.clickEl(`b => (b.title || '').startsWith('Select (Ctrl')`)
  await d.sleep(500)
  await d.clickEl(byText('Copy ▾'))
  await d.shot('17-gallery-copy')
  await d.clickEl(byText('Copy ▾'))
  await d.clickEl(byText('Save to folder ▾'))
  await d.shot('18-gallery-save-folder')
}

async function darkSession(d: Driver): Promise<void> {
  await d.shot('01b-map-dark')
  await d.shot('20b-titlebar-dark', { x: 0, y: 0, width: 1280, height: 44 })
  await openFigure(d, 'Figure 2')
}

async function reviewSession(d: Driver): Promise<void> {
  await openImage(d, 'Phospho')
  await d.shot('05-review-rest')
  await d.clickEl(byTitle('Red on black'))
  await d.sleep(600)
  await d.shot('06-review-exploring')
  await d.clickEl(byStart('Review package'))
  await d.shot('07-chip-popover')
  await d.key('Escape')
  await d.clickEl(byText('Restore author’s settings'))
  await d.clickEl(byStart('Restore author'))
  await d.sleep(400)
  await titleBars(d, ['08a-titlebar-1280', '08b-titlebar-1000', '08c-titlebar-900'], [1280, 1000, 900])
  await d.mouseClick(675, 422)
  await d.shot('09-greyed-crop-selected')
  await d.rightClick(675, 422)
  await d.shot('10-context-menu-crop')
  await d.key('Escape')
  await d.clickEl(byText('Quantify'))
  await d.sleep(900)
  await d.shot('11-quantify-regions')
  await d.clickEl(byText('Quantify'))
  await openFigure(d, 'Figure 3')
  await d.sleep(800)
  const fin = await d.centerOf('.bs-figure-grid-finish-wrap')
  if (fin) await d.hover(fin.x + 20, fin.y)
  await d.sleep(500)
  if (!(await d.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`))) await d.clickEl(byText('▾'), '.bs-figure-grid-finish-wrap button')
  await d.shot('12-review-figures-finish')
}

// The tutorial starts by relaunching the app into its sample library, so a tutorial session is two phases in two processes: phase 1 picks the start step in Settings > Tutorial and presses
// Start (the app relaunches itself with the same environment); phase 2 (a marker file says so) takes the pictures in the sample.
async function tutorialSession(d: Driver, session: string): Promise<void> {
  const marker = path.join(d.userData, 'qa-phase.json')
  const step = Number(session.replace('tutorial', '')) - 1
  if (!fs.existsSync(marker)) {
    fs.rmSync(path.join(d.userData, 'tutorial'), { recursive: true, force: true })
    fs.writeFileSync(marker, JSON.stringify({ phase: 'shoot', step }))
    await d.clickEl(byTitle('Settings'))
    await d.sleep(600)
    await d.js(`(() => { const sel = document.querySelector('.bs-settings-tutorial select'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(sel, '${step}'); sel.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await d.sleep(300)
    await d.clickEl(byText('Start tutorial'))
    await d.sleep(800)
    await d.clickEl(byText('Start')) // the confirm window
    await d.sleep(20000) // the app relaunches itself and this process ends
    d.log('the app did not relaunch within 20 s')
    fs.rmSync(marker, { force: true })
    return
  }
  fs.rmSync(marker, { force: true })
  await d.sleep(3500)
  if (step === 0) {
    await d.shot('21-tutorial-step1')
  } else if (step === 4) {
    // the sample library has no figure yet (earlier steps make it): make one through the app's own IPC (the call the New figure button makes), then open it as the user would
    await d.js(`window.api.figurePanels.createBlank({ parentId: null, title: 'Sample figure', numLanes: 4, notes: '', tagNames: [] })`)
    await d.sleep(600)
    await openFigure(d, 'Sample figure')
    await d.sleep(800)
    await d.shot('22a-tutorial-save-step')
    const fin = await d.centerOf('.bs-figure-grid-finish-wrap')
    d.log('finish wrap', JSON.stringify(fin))
    if (fin) await d.hover(fin.x + 20, fin.y)
    await d.sleep(500)
    if (!(await d.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`))) await d.clickEl(byText('▾'), '.bs-figure-grid-finish-wrap button')
    await d.shot('22b-tutorial-menu-open')
  } else if (step === 5) {
    // started straight at step 6 the step has not opened Settings; going Back and forward enters it the way the tour does
    await d.clickEl(byText('Back'))
    await d.sleep(800)
    await d.clickEl(byText('Skip'))
    await d.sleep(1500)
    await d.shot('23-tutorial-verify-step')
  }
}

export async function runSession(session: string, d: Driver): Promise<void> {
  if (session === 'light') return lightSession(d)
  if (session === 'dark') return darkSession(d)
  if (session === 'review') return reviewSession(d)
  if (session.startsWith('tutorial')) return tutorialSession(d, session)
  throw new Error(`unknown session ${session}`)
}
