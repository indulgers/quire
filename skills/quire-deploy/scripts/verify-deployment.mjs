#!/usr/bin/env node
/**
 * End-to-end live deployment verifier for Quire.
 * Tests HTTPS health, Web UI, bootstrap auth, 6-char device pairing,
 * real-time WSS WebSocket push between 2 devices, and blob storage round-trip.
 *
 * Uses an isolated temporary workspace (`smoke-<timestamp>`) so the user's
 * default private workspace remains untouched.
 *
 * Usage:
 *   node skills/quire-deploy/scripts/verify-deployment.mjs \
 *     --url https://your-quire.example.com \
 *     --access-key-file ~/.config/quire/gcp-instance.txt
 */

import fs from 'node:fs'
import crypto from 'node:crypto'

function parseArgs(argv) {
  const args = {}
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i]
    if (k.startsWith('--')) {
      args[k.slice(2)] = argv[i + 1]
      i++
    }
  }
  return args
}

function loadAccessKey(args) {
  if (args['access-key']) return args['access-key'].trim()
  if (process.env.QUIRE_ACCESS_KEY) return process.env.QUIRE_ACCESS_KEY.trim()
  if (args['access-key-file']) {
    const raw = fs.readFileSync(args['access-key-file'], 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^ACCESS_KEY=(.+)$/)
      if (m) return m[1].trim()
    }
    const trimmed = raw.trim()
    if (trimmed && !trimmed.includes('\n')) return trimmed
  }
  return ''
}

function loadUrl(args) {
  if (args.url) return args.url.replace(/\/+$/, '')
  if (args['access-key-file']) {
    const raw = fs.readFileSync(args['access-key-file'], 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^URL=(.+)$/)
      if (m) return m[1].trim().replace(/\/+$/, '')
    }
  }
  return ''
}

async function waitForHealth(base, retries = 15, delayMs = 2000) {
  let lastErr
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`${base}/api/health`)
      if (res.ok) return await res.json()
      lastErr = new Error(`HTTP ${res.status}`)
    } catch (err) {
      lastErr = err
    }
    if (i < retries - 1) await new Promise((r) => setTimeout(r, delayMs))
  }
  throw new Error(`Health check failed after ${retries} attempts: ${lastErr?.message || lastErr}`)
}

async function main() {
  const args = parseArgs(process.argv)
  const base = loadUrl(args)
  const accessKey = loadAccessKey(args)

  if (!base) {
    console.error('Usage: verify-deployment.mjs --url <https://...> [--access-key-file <path>]')
    process.exit(1)
  }

  // 1. Health check
  const health = await waitForHealth(base)
  if (!health?.ok) throw new Error(`Unexpected health payload: ${JSON.stringify(health)}`)
  console.log('[PASS] 1/7 HTTPS health:', JSON.stringify(health))

  // 2. Web UI served
  const uiRes = await fetch(`${base}/`)
  const html = await uiRes.text()
  if (!uiRes.ok || !html.includes('Quire')) {
    throw new Error(`Web UI check failed: status=${uiRes.status}`)
  }
  console.log('[PASS] 2/7 Web UI served: HTTP', uiRes.status)

  if (!health.allowPublicWorkspaces && !accessKey) {
    throw new Error('Private instance requires --access-key-file or QUIRE_ACCESS_KEY env var')
  }

  // 3. Bootstrap isolated smoke workspace
  const wsName = `smoke-${Date.now()}`
  const bootBody = {
    workspaceName: wsName,
    deviceName: 'Verify-Device-A',
    platform: 'web',
  }
  if (accessKey) bootBody.accessKey = accessKey

  const bootRes = await fetch(`${base}/api/workspaces/bootstrap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(bootBody),
  })
  if (!bootRes.ok) {
    throw new Error(`Bootstrap failed: HTTP ${bootRes.status} ${await bootRes.text()}`)
  }
  const devA = await bootRes.json()
  console.log('[PASS] 3/7 Bootstrap isolated workspace:', devA.workspaceId)

  // 4. Pair Device B via single-use 6-char code
  const pairRes = await fetch(`${base}/api/pair/create`, {
    method: 'POST',
    headers: { authorization: `Bearer ${devA.token}` },
  })
  if (!pairRes.ok) throw new Error(`Pair create failed: HTTP ${pairRes.status}`)
  const { code } = await pairRes.json()

  const claimRes = await fetch(`${base}/api/pair/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, deviceName: 'Verify-Device-B', platform: 'android' }),
  })
  if (!claimRes.ok) throw new Error(`Pair claim failed: HTTP ${claimRes.status}`)
  const devB = await claimRes.json()
  if (devA.workspaceId !== devB.workspaceId) {
    throw new Error('Paired device joined wrong workspace')
  }

  // Ensure code cannot be reused
  const replayRes = await fetch(`${base}/api/pair/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, deviceName: 'Replay', platform: 'web' }),
  })
  if (replayRes.ok) throw new Error('Pairing code was unexpectedly reusable!')
  console.log('[PASS] 4/7 Single-use QR/code pairing verified:', code)

  // 5. Real-time WebSocket connection on Device B
  const wsBase = base.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:')
  const wsUrl = `${wsBase}/ws?token=${encodeURIComponent(devB.token)}&deviceId=${encodeURIComponent(devB.deviceId)}`
  const ws = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket hello timeout (15s)')), 15000)
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.type === 'hello') {
        clearTimeout(timer)
        resolve(msg)
      }
    })
    ws.addEventListener('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
  })
  console.log('[PASS] 5/7 Real-time WebSocket connected')

  // 6. Push item on Device A -> verify live delivery on Device B without refresh
  const itemId = crypto.randomUUID()
  const now = Date.now()
  const t0 = performance.now()
  const delivered = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket ops delivery timeout (15s)')), 15000)
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.type === 'ops' && Array.isArray(msg.ops) && msg.ops.some((o) => o.entity?.id === itemId)) {
        clearTimeout(timer)
        resolve(Math.round(performance.now() - t0))
      }
    })
  })

  const pushRes = await fetch(`${base}/api/sync/push`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${devA.token}`,
    },
    body: JSON.stringify({
      clientOpId: crypto.randomUUID(),
      mutations: [
        {
          op: 'upsert_item',
          baseVersion: 0,
          entity: {
            id: itemId,
            type: 'text',
            title: 'Quire Verify',
            content: 'Live WebSocket sync verification passed.',
            meta: {},
            stackId: null,
            orderIndex: 0,
            sortAt: now,
            createdAt: now,
            updatedAt: now,
            version: 0,
            deletedAt: null,
          },
        },
      ],
    }),
  })
  if (!pushRes.ok) throw new Error(`Sync push failed: HTTP ${pushRes.status} ${await pushRes.text()}`)
  const rttMs = await delivered
  ws.close()
  console.log(`[PASS] 6/7 Live cross-device WebSocket push received in ${rttMs} ms (zero refresh)`)

  // 7. Blob storage upload & download byte-for-byte check
  const payload = Buffer.from(`Quire live storage check ${now}\n`)
  const upRes = await fetch(`${base}/api/blobs`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${devA.token}`,
      'content-type': 'application/octet-stream',
      'x-quire-filename': 'verify.txt',
      'x-quire-mime': 'text/plain',
    },
    body: payload,
  })
  if (!upRes.ok) throw new Error(`Blob upload failed: HTTP ${upRes.status} ${await upRes.text()}`)
  const uploaded = await upRes.json()

  const dlRes = await fetch(`${base}/api/blobs/${uploaded.blobId}?token=${encodeURIComponent(devB.token)}`)
  if (!dlRes.ok) throw new Error(`Blob download failed: HTTP ${dlRes.status}`)
  const downloaded = Buffer.from(await dlRes.arrayBuffer())
  if (Buffer.compare(payload, downloaded) !== 0) {
    throw new Error('Blob download bytes did not match uploaded payload')
  }
  console.log(
    `[PASS] 7/7 Blob storage (${health.storage}) round-trip verified: blobId=${uploaded.blobId} (${uploaded.sizeBytes} bytes)`
  )
}

main().catch((err) => {
  console.error('[FAIL]', err?.message || err)
  process.exit(1)
})
