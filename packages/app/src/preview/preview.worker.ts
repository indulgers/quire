import { parsePreview } from './parse'

self.onmessage = async ({ data }: MessageEvent<{ blob: Blob; ext: string; sheet: number }>) => {
  try {
    self.postMessage({ result: await parsePreview(data.blob, data.ext, data.sheet) })
  } catch (cause) {
    self.postMessage({ error: cause instanceof Error ? cause.message : String(cause) })
  }
}
