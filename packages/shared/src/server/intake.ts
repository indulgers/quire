import { z } from 'zod'
import { detectContentType, newItem } from '../content.js'
import { ApiError, readBytes, sha256, type Platform, type Statement } from './platform.js'

const textLimit = 512 * 1024
const fields = z.object({
  text: z.string().optional(), content: z.string().optional(), url: z.string().optional(), title: z.string().optional(),
})
export async function jsonBody(req: Request): Promise<unknown> {
  const bytes = await readBytes(req.body, textLimit)
  try { return JSON.parse(new TextDecoder().decode(bytes)) } catch { throw new ApiError(400, 'Invalid JSON') }
}

type Upload = { bytes: Uint8Array<ArrayBuffer>; filename: string | null; mime: string }

export async function readUpload(req: Request, limit: number, intake = false) {
  const contentType = req.headers.get('content-type') || 'application/octet-stream'
  const multipart = /^multipart\/form-data\b/i.test(contentType)
  const total = limit + (multipart ? 64 * 1024 : 0)
  if (Number(req.headers.get('content-length')) > total) throw new ApiError(413, 'Body too large')
  const bytes = await readBytes(req.body, total)
  const filename = req.headers.get('x-quire-filename')
  const mime = req.headers.get('x-quire-mime')
  if (!multipart) return { upload: { bytes, filename, mime: mime || contentType }, form: undefined }
  let form: FormData
  try { form = await new Response(bytes, { headers: req.headers }).formData() }
  catch { throw new ApiError(400, 'Invalid multipart body') }
  if (intake && form.getAll('file').length > 1) throw new ApiError(400, 'Send one file per request')
  const file = intake ? form.get('file') : [...form.values()].find(v => typeof v !== 'string')
  if (typeof file === 'string') throw new ApiError(400, 'Expected a file')
  if (!file) return { form, upload: undefined }
  if (file.size > limit) throw new ApiError(413, 'Blob too large')
  return { form, upload: { bytes: new Uint8Array(await file.arrayBuffer()), filename: filename || file.name,
    mime: mime || file.type || 'application/octet-stream' } }
}

export async function stageBlob(p: Platform, workspace: string, { bytes, filename, mime }: Upload) {
  const blobId = crypto.randomUUID()
  const hash = await sha256(bytes)
  const row: Statement = ['INSERT INTO blobs(id,workspace,size,mime,filename,sha256) VALUES(?,?,?,?,?,?)',
    blobId, workspace, bytes.length, mime, filename, hash]
  await p.blobs.put(blobId, bytes)
  return { row, meta: { blobId, sizeBytes: bytes.length, mimeType: mime, sha256: hash } }
}

export async function readIntake(req: Request, limit: number) {
  const json = /^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type') || '')
  const { form, upload } = json ? {} : await readUpload(req, limit, true)
  const input = fields.parse(json ? await jsonBody(req) : form ? Object.fromEntries(form) : {})
  let content = [input.text, input.content, input.url].find(value => value?.trim()) ?? ''
  let file: { name?: string; type: string; size: number } | undefined
  let binary: Upload | undefined
  if (upload) {
    const mime = upload.mime.split(';')[0].trim().toLowerCase()
    const name = upload.filename || undefined
    const html = detectContentType({ name, type: mime }) === 'h5'
    const rawText = !form && mime.startsWith('text/')
    if (html || rawText) {
      if (upload.bytes.length > textLimit) throw new ApiError(413, 'Text too large')
      content = new TextDecoder().decode(upload.bytes)
      if (html && content.trim()) binary = upload
    } else {
      if (!form && !name && !upload.bytes.length) throw new ApiError(400, 'File required')
      binary = upload
    }
    if (html || !rawText) file = { name: name ?? (html ? undefined : 'attachment'), type: mime, size: upload.bytes.length }
  }
  if (!content.trim() && !binary) throw new ApiError(400, 'Text, URL or file required')
  const item = newItem(content, file)
  if (upload?.filename && !file) item.meta.filename = upload.filename
  item.title = input.title?.trim() || req.headers.get('x-quire-title')?.trim() || upload?.filename || item.title
  if (new TextEncoder().encode(JSON.stringify(item)).length > textLimit) throw new ApiError(413, 'Item too large')
  return { item, upload: binary }
}
