// BG-3 (Prompt 268): a figure PNG with a transparent background goes on the clipboard so it pastes transparent in Word and PowerPoint and never black anywhere.
// Electron's own image write (clipboard.write({ image })) puts a "PNG" format WITH alpha and a bitmap (DIB) that shows every transparent pixel BLACK in an app that reads
// only the bitmap, and a second Electron write (writeBuffer) clears the first. So on Windows ONE write is made by Windows itself (a short PowerShell with a DataObject):
//   PNG                    the figure's bytes with alpha (Word, PowerPoint, browsers)
//   Bitmap / DIB           the figure flattened on white (an app that reads only the bitmap sees white, not black)
//   (copy as SVG, also)    UnicodeText = the SVG markup, HTML Format = an <img> of the SVG
// Elsewhere (and if that fails) Electron's own write is used: macOS keeps the alpha in its own PNG / TIFF pasteboard types; the fallback is the figure flattened on white.
// Test hook: BS_TEST_CLIPBOARD_LOG=<file> logs one JSON line (the formats and the pixels of each) and leaves the real clipboard alone.
import { clipboard, nativeImage } from 'electron'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'

export interface FigureClipboardPlan {
  formats: string[] // what is on the clipboard after the write
  pngAlpha: boolean // the PNG format keeps transparent pixels
  bitmapOpaque: boolean // the bitmap is flattened on white
}

const SCRIPT = `param($PngPath, $FlatPath, $SvgPath, $HtmlPath)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$d = New-Object System.Windows.Forms.DataObject
$png = New-Object System.IO.MemoryStream(,[System.IO.File]::ReadAllBytes($PngPath))
$d.SetData('PNG', $false, $png)
$flat = [System.Drawing.Image]::FromFile($FlatPath)
$bmp = New-Object System.Drawing.Bitmap($flat)
$flat.Dispose()
$d.SetImage($bmp)
if ($SvgPath) {
  $d.SetText([System.IO.File]::ReadAllText($SvgPath, [System.Text.Encoding]::UTF8), [System.Windows.Forms.TextDataFormat]::UnicodeText)
  $d.SetText([System.IO.File]::ReadAllText($HtmlPath, [System.Text.Encoding]::UTF8), [System.Windows.Forms.TextDataFormat]::Html)
}
[System.Windows.Forms.Clipboard]::SetDataObject($d, $true, 5, 200)
`

export function flattenOnWhite(png: Buffer): Promise<Buffer> {
  return sharp(png).flatten({ background: '#ffffff' }).png().toBuffer()
}

const runPowerShell = (args: string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', ...args], { windowsHide: true, timeout: 20000 }, (error, _out, err) =>
      error ? reject(new Error(String(err || error.message))) : resolve()
    )
  })

// svg: for `Copy as SVG` (text + HTML beside the picture)
export async function copyTransparentFigure(png: Buffer, svg?: string): Promise<FigureClipboardPlan> {
  const flat = await flattenOnWhite(png)
  const plan: FigureClipboardPlan = { formats: process.platform === 'win32' ? ['PNG', 'Bitmap', ...(svg ? ['UnicodeText', 'HTML Format'] : [])] : ['image'], pngAlpha: true, bitmapOpaque: true }
  const logFile = process.env['BS_TEST_CLIPBOARD_LOG']
  if (logFile) {
    await fs.appendFile(logFile, JSON.stringify({ ...plan, svg: svg !== undefined, flatBytes: flat.length }) + '\n')
    return plan
  }
  if (process.platform === 'win32') {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bs-clip-'))
    try {
      const files = { script: path.join(dir, 'copy.ps1'), png: path.join(dir, 'figure.png'), flat: path.join(dir, 'flat.png'), svg: path.join(dir, 'figure.svg.txt'), html: path.join(dir, 'figure.html.txt') }
      await fs.writeFile(files.script, '\ufeff' + SCRIPT, 'utf8')
      await fs.writeFile(files.png, png)
      await fs.writeFile(files.flat, flat)
      const args = [files.script, files.png, files.flat]
      if (svg !== undefined) {
        await fs.writeFile(files.svg, svg, 'utf8')
        await fs.writeFile(files.html, `<img src="data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}">`, 'utf8')
        args.push(files.svg, files.html)
      }
      await runPowerShell(args)
      return plan
    } catch {
      // fall through to Electron's own write (flattened on white: the picture is never black)
      plan.formats = ['image']
      plan.pngAlpha = false
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
    writeWithElectron(flat, svg)
    return plan
  }
  writeWithElectron(png, svg)
  return plan
}

function writeWithElectron(png: Buffer, svg?: string): void {
  const image = nativeImage.createFromBuffer(png)
  if (svg === undefined) clipboard.writeImage(image)
  else clipboard.write({ image, html: `<img src="data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}">`, text: svg })
}
