// Wave 320 P321 (LG3): renders build/icon.png (512) and build/icon.ico (16-256, PNG entries) from build/icon.svg (full mark, 40 px and up) and build/icon-16.svg (small mark, 16-32 px).
import fs from 'node:fs'
import path from 'node:path'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import sharp from 'sharp'

const root = path.resolve(import.meta.dirname, '..')
const big = fs.readFileSync(path.join(root, 'build', 'icon.svg'))
const small = fs.readFileSync(path.join(root, 'build', 'icon-16.svg'))
const render = (svg, size) => sharp(svg, { density: Math.ceil((72 * size) / 64) * 3 }).resize(size, size).png().toBuffer()

const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const pngs = []
for (const s of sizes) pngs.push(await render(s <= 32 ? small : big, s))
fs.writeFileSync(path.join(root, 'build', 'icon.png'), await render(big, 512))

const head = Buffer.alloc(6)
head.writeUInt16LE(1, 2)
head.writeUInt16LE(sizes.length, 4)
let offset = 6 + 16 * sizes.length
const dir = sizes.map((s, i) => {
  const e = Buffer.alloc(16)
  e[0] = s === 256 ? 0 : s
  e[1] = s === 256 ? 0 : s
  e.writeUInt16LE(1, 4)
  e.writeUInt16LE(32, 6)
  e.writeUInt32LE(pngs[i].length, 8)
  e.writeUInt32LE(offset, 12)
  offset += pngs[i].length
  return e
})
fs.writeFileSync(path.join(root, 'build', 'icon.ico'), Buffer.concat([head, ...dir, ...pngs]))
process.stdout.write('wrote build/icon.png and build/icon.ico\n')
