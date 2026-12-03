import { parsePairingInput } from '@quire/shared'

export function serverAddress(input: string) {
  const u = new URL(input.trim())
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash)
    throw new Error('请输入 HTTP 或 HTTPS 服务器地址')
  return u.href.replace(/\/+$/, '')
}
export function pairingInput(value: string) {
  const parsed = parsePairingInput(value)
  if (parsed) return parsed
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol)) return null
    const code = parsePairingInput(url.searchParams.get('code') || '')
    const server = url.searchParams.get('server')
    return code && server ? { code: code.code, serverUrl: serverAddress(server) } : null
  } catch {
    return null
  }
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}
export async function api<T>(base: string, path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', 'Bearer ' + token)
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json')
  const timeout = init.signal ? undefined : new AbortController()
  const timer = timeout && setTimeout(() => timeout.abort(), 60_000)
  try {
    const res = await fetch(base + path, {
      ...init,
      headers,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: init.signal ?? timeout?.signal,
    })
    if (!res.ok) throw new HttpError(res.status, (await res.json().catch(() => ({}))).error || 'HTTP ' + res.status)
    return res.status === 204 ? (undefined as T) : await res.json()
  } finally {
    clearTimeout(timer)
  }
}
