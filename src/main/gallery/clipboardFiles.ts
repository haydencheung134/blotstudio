// §10A.5 - put SEVERAL FILES on the OS clipboard as a file list (like copying files in Explorer / Finder), so they paste into PowerPoint, Word, Slack or
// Teams as separate pictures.
//   Windows: Electron's clipboard cannot write CF_HDROP (verified: writeBuffer('CF_HDROP') puts nothing on the clipboard; the legacy 'FileNameW' holds ONE
//            file), so this runs the OS's own PowerShell `Set-Clipboard -LiteralPath` (a proper CF_HDROP list; ~0.4 s; no native module). The script is passed
//            as -EncodedCommand so no path can break quoting.
//   macOS:   NSFilenamesPboardType (a plist array of paths) via clipboard.writeBuffer - the documented route. NOT verified in this environment (Windows only).
//   Other:   refused with a clear message (never silently reduced to one image).
import { execFile } from 'node:child_process'
import { clipboard } from 'electron'

export function powershellScriptFor(paths: readonly string[]): string {
  const quoted = paths.map((p) => `'${p.replace(/'/g, "''")}'`).join(',')
  return `Set-Clipboard -LiteralPath @(${quoted})`
}

export function encodedCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function filenamesPlist(paths: readonly string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><array>${paths.map((p) => `<string>${escapeXml(p)}</string>`).join('')}</array></plist>`
}

export function copyFilesToClipboard(paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return Promise.reject(new Error('Nothing to copy'))
  if (process.platform === 'win32') {
    return new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encodedCommand(powershellScriptFor(paths))],
        { windowsHide: true, timeout: 20000 },
        (error, _stdout, stderr) => {
          if (error) reject(new Error(`Copying the files failed: ${(stderr || error.message).trim().split('\n')[0]}`))
          else resolve()
        }
      )
    })
  }
  if (process.platform === 'darwin') {
    clipboard.clear()
    clipboard.writeBuffer('NSFilenamesPboardType', Buffer.from(filenamesPlist(paths), 'utf8'))
    return Promise.resolve()
  }
  return Promise.reject(new Error('Copying several figures as files is not supported on this platform. Use Save to folder instead.'))
}
