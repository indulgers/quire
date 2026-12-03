// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { emit } from '@tauri-apps/api/event'
import { devicePlatform } from '../src/platform/bridge'
import { attach } from '../src/platform/tauri'
import { SyncClient } from '../src/sync/syncClient'
import { Notebook } from '../src/store/db'

it('opens a launch link and imports cold and warm shares into the notebook', async () => {
  const deepLink = 'quire://connect?server=https%3A%2F%2Fexample.org&code=A7K9M2'
  const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android')
  const connected: string[] = []
  const connect = (e: WindowEventMap['quire:connect']) => { connected.push(e.detail) }
  window.addEventListener('quire:connect', connect)
  const client = new SyncClient(new Notebook(crypto.randomUUID()))
  const errors: string[] = []
  const controller = new AbortController()
  let batch = 'first'
  const received: string[] = []
  mockIPC(command => {
    if (command === 'plugin:deep-link|get_current') return [deepLink]
    if (command === 'take_pending_shares') return received.includes(batch) ? [] : [{
      id: batch, parts: batch === 'first' ? [{ kind: 'text', value: 'Cold launch note' }] :
        [{ kind: 'file', name: 'Share.html', mime: 'text/html', size: 9 }],
    }]
    if (command === 'read_share_file') return Array.from(new TextEncoder().encode('<b>Hi</b>'))
    if (command === 'acknowledge_share') { received.push(batch); return }
    throw Error(command)
  }, { shouldMockEvents: true })
  try {
    await client.start(false)
    await attach(client, () => {}, e => errors.push(e), controller.signal)
    await vi.waitFor(() => expect(received).toEqual(['first']))
    expect(connected).toEqual([deepLink])
    batch = 'second'
    await emit('quire:capture')
    await emit('quire:capture')
    await vi.waitFor(() => expect(received).toEqual(['first', 'second']))
    expect(client.get().items.map(item => [item.type, item.content]).sort()).toEqual([
      ['h5', '<b>Hi</b>'], ['text', 'Cold launch note'],
    ])
    expect(errors).toEqual([])
  } finally {
    controller.abort()
    window.removeEventListener('quire:connect', connect)
    client.stop()
    agent.mockRestore()
    clearMocks()
  }
})

it.each([
  ['Windows NT 10.0', true, 0, 'windows'],
  ['X11; Linux x86_64', true, 0, 'linux'],
  ['Macintosh; Intel Mac OS X', true, 0, 'macos'],
  ['iPhone; CPU iPhone OS 15_0 like Mac OS X', true, 5, 'ios'],
  ['Macintosh; Intel Mac OS X', true, 5, 'ios'],
  ['Linux; Android 14', false, 1, 'android'],
  ['Windows NT 10.0', false, 0, 'web'],
] as const)('identifies %s (native %s, touch points %i) as %s', (ua, native, touches, expected) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua)
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { maxTouchPoints: touches }))
  try {
    vi.stubGlobal('__TAURI_INTERNALS__', native ? {} : undefined)
    expect(devicePlatform()).toBe(expected)
  } finally {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
})
