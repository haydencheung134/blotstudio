// Wave 296 P304 (LG), wave 320 P321 (LG3): build/icon.ico has the nine sizes (16-32 from the small mark, 40+ from the full mark), each decodes and has transparent corners, build/icon.png is 512 x 512, the window icon is wired and the pages carry the small mark.
import fs from 'node:fs'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import path from 'node:path'
import sharp from 'sharp'

const root = process.cwd()
const fails: string[] = []
const check = (ok: boolean, what: string): void => {
  if (!ok) fails.push(what)
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`)
}

async function main(): Promise<void> {
  const ico = fs.readFileSync(path.join(root, 'build', 'icon.ico'))
  check(ico.readUInt16LE(0) === 0 && ico.readUInt16LE(2) === 1, 'ico header')
  const count = ico.readUInt16LE(4)
  const got: number[] = []
  for (let i = 0; i < count; i++) {
    const o = 6 + 16 * i
    const size = ico[o] === 0 ? 256 : ico[o]
    const len = ico.readUInt32LE(o + 8)
    const off = ico.readUInt32LE(o + 12)
    const meta = await sharp(ico.subarray(off, off + len)).metadata()
    check(meta.width === size && meta.height === size, `ico entry ${size} decodes at ${size} x ${size}`)
    got.push(size)
  }
  check(got.join(',') === '16,20,24,32,40,48,64,128,256', `ico sizes ${got.join(',')}`)
  const png = await sharp(path.join(root, 'build', 'icon.png')).metadata()
  check(png.width === 512 && png.height === 512, 'icon.png is 512 x 512')
  for (const f of ['build/icon.svg', 'build/icon-16.svg', 'docs/images/logo.svg', 'docs/images/wordmark.svg', 'docs/images/wordmark-dark.svg']) check(fs.existsSync(path.join(root, f)), `${f} exists`)
  const small = fs.readFileSync(path.join(root, 'build', 'icon-16.svg'), 'utf8')
  check(small.includes('#B88AF2') && small.includes('#6FB0F7') && !/<image|<defs/.test(small) && (small.match(/<rect/g) ?? []).length === 8, 'icon-16 is the small mark (logo-small-A: three cards, one or two thick bands each)')
  const full = fs.readFileSync(path.join(root, 'build', 'icon.svg'), 'utf8')
  check(/<image/.test(full) && full.includes('viewBox="0 0 230 230"') && !full.includes('1E3A8A'), 'icon.svg is the full mark (logo.svg drawing on a square canvas, no navy tile)')
  check(fs.readFileSync(path.join(root, 'docs/images/logo.svg'), 'utf8') === full, 'docs/images/logo.svg is the full mark')
  const alphaAt = async (buf: Buffer): Promise<number> => (await sharp(buf).ensureAlpha().raw().toBuffer())[3]
  const entry = (i: number): Buffer => ico.subarray(ico.readUInt32LE(6 + 16 * i + 12), ico.readUInt32LE(6 + 16 * i + 12) + ico.readUInt32LE(6 + 16 * i + 8))
  check((await alphaAt(entry(0))) === 0 && (await alphaAt(entry(4))) === 0 && (await alphaAt(entry(8))) === 0, 'corners are transparent at 16, 40 and 256 px (no tile)')
  check((await alphaAt(fs.readFileSync(path.join(root, 'build', 'icon.png')))) === 0, 'icon.png corner is transparent')
  const idx = fs.readFileSync(path.join(root, 'src/main/index.ts'), 'utf8')
  check(/icon\.png\?asset/.test(idx) && /icon: windowIconPath/.test(idx), 'main window uses the icon asset')
  const outMain = path.join(root, 'out', 'main', 'chunks')
  if (fs.existsSync(outMain)) check(fs.readdirSync(outMain).some((n) => /^icon-.*\.png$/.test(n)), 'built output holds the window icon file')
  else console.log('SKIP: out/main absent (not built)')
  for (const f of ['src/main/passport/BlotStudio passport verifier.html', 'src/main/openblot/viewer/viewer.html']) {
    check(/<svg class="logo"[^>]*aria-hidden="true"/.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f} has the inline mark`)
  }
  if (fails.length) {
    console.log(`verify-app-icon: ${fails.length} FAILED`)
    process.exit(1)
  }
  console.log('verify-app-icon: all passed')
}
void main()
