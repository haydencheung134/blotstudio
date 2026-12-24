// §8.2.5.3 - worker-thread entry: decodes one float TIFF into the decoded-pixel cache OFF the UI thread (a 100 MB file must not freeze the app).
// Receives { src, f32Path, sidecarPath, contentHash }, replies { ok: true, sidecar } or { ok: false, code, message }.
import { parentPort, workerData } from 'node:worker_threads'
import { buildDecodedFromFormat, buildDecodedFromTiff } from './decodedBuild'
import { TiffError } from './tiffReader'

const job = workerData as { src: string; f32Path: string; sidecarPath: string; contentHash: string; formatId?: string }
try {
  const sidecar = job.formatId ? buildDecodedFromFormat(job.formatId, job.src, job.f32Path, job.sidecarPath, job.contentHash) : buildDecodedFromTiff(job.src, job.f32Path, job.sidecarPath, job.contentHash)
  parentPort?.postMessage({ ok: true, sidecar })
} catch (error) {
  parentPort?.postMessage({
    ok: false,
    code: error instanceof TiffError ? error.code : 'error',
    message: error instanceof Error ? error.message : String(error)
  })
}
