import { useEffect, useState } from 'react'
import type { DevicePlatform, HealthInfo, PairingPayload, WorkspaceCredentials } from '@quire/shared'
import QRCode from 'qrcode'
import { Copy, Laptop, Link2, LoaderCircle, ScanLine, Smartphone, Globe } from 'lucide-react'
import { api, pairingInput, serverAddress } from '../sync/api'
import type { SyncClient, View } from '../sync/syncClient'
import { copyText, devicePlatform, native } from '../platform/bridge'
import { Modal } from './Modal'

type Device = { deviceId: string; deviceName: string; platform: string }
const platformLabels = new Map(Object.entries({
  windows: 'Windows', linux: 'Linux', macos: 'macOS', ios: 'iOS', android: 'Android', web: 'Web',
} satisfies Record<DevicePlatform, string>))
export function ConnectModal({
  client,
  view,
  initial,
  close,
}: {
  client: SyncClient
  view: View
  initial: string
  close: () => void
}) {
  const incoming = pairingInput(initial)
  const [tab, setTab] = useState(view.credentials && !incoming ? 'pair' : 'connect')
  const [server, setServer] = useState(
    incoming?.serverUrl ??
      view.credentials?.serverUrl ??
      (!native() && /^https?:/.test(location.protocol) ? location.origin : ''),
  )
  const [code, setCode] = useState(incoming?.code ?? '')
  const [key, setKey] = useState('')
  const [name, setName] = useState(['ios', 'android'].includes(devicePlatform()) ? '我的手机' : '我的电脑')
  const [health, setHealth] = useState<HealthInfo>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pair, setPair] = useState<PairingPayload>()
  const [qr, setQr] = useState('')
  const [now, setNow] = useState(Date.now())
  const [devices, setDevices] = useState<Device[]>([])
  const [shortcut, setShortcut] = useState<WorkspaceCredentials>()
  const [copied, setCopied] = useState('')
  useEffect(() => {
    const ac = new AbortController()
    setHealth(undefined)
    const timer = setTimeout(() => {
      try {
        void api<HealthInfo>(serverAddress(server), '/api/health', { signal: ac.signal })
          .then((data) => {
            if (data.ok && !ac.signal.aborted) setHealth(data)
          })
          .catch(() => {})
      } catch {}
    }, 200)
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [server])
  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }
  const deviceList = () =>
    client.request<{ devices: Device[] }>('/api/devices').then((result) => setDevices(result.devices))
  useEffect(() => {
    if (view.credentials && tab === 'pair') void deviceList().catch((e) => setError(e.message))
  }, [view.credentials?.deviceId, view.devices, tab])
  async function generateShortcut() {
    const base = view.credentials!.serverUrl
    const { code } = await client.request<PairingPayload>('/api/pair/create', { method: 'POST' })
    const credentials = await api<WorkspaceCredentials>(base, '/api/pair/claim', {
      method: 'POST', body: JSON.stringify({ code, deviceName: 'iPhone 快捷指令', platform: 'ios' }),
    })
    setShortcut(credentials)
    setCopied('')
    await deviceList()
  }
  async function copy(value: string, label: string) {
    await copyText(value)
    setCopied(label)
  }
  async function generate() {
    const result = await client.request<PairingPayload>('/api/pair/create', { method: 'POST' })
    setQr(
      await QRCode.toDataURL(result.webLink, {
        width: 192,
        margin: 4,
        color: { dark: '#18181b', light: '#ffffff' },
      }),
    )
    setPair(result)
    setNow(Date.now())
    setCopied('')
  }
  useEffect(() => {
    if (tab !== 'pair' || !view.credentials) return
    if (!pair) void run(generate)
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [tab, view.credentials?.deviceId])
  const seconds = Math.max(0, Math.ceil(((pair?.expiresAt ?? now) - now) / 1000))
  const join = (input: { code?: string; accessKey?: string }) =>
    run(async () => {
      await client.connect(server, input, name.trim() || '我的设备')
      if (incoming) history.replaceState(null, '', location.pathname + location.hash)
      close()
    })
  return (
    <Modal title="同步与配对" close={close}>
      <div className="tabs">
        <button className={tab === 'connect' ? 'active' : ''} onClick={() => setTab('connect')}>
          <Link2 size={15} />
          连接工作区
        </button>
        {view.credentials && (
          <button className={tab === 'pair' ? 'active' : ''} onClick={() => setTab('pair')}>
            <ScanLine size={15} />
            配对新设备
          </button>
        )}
      </div>
      {tab === 'connect' ? (
        <div className="form-grid">
          <label>
            服务器地址
            <input
              type="url"
              value={server}
              onChange={(e) => setServer(e.target.value)}
              placeholder="https://quire.example.com"
            />
          </label>
          {health && (
            <small className="server-info">
              <i className="dot live" />
              {health.engine} · {health.storage} · v{health.version}
            </small>
          )}
          {view.credentials && (
            <p className="hint">
              当前工作区 <code>{view.credentials.workspaceId}</code>。连接其他工作区会在本机单独保存其内容。
            </p>
          )}
          <>
            <label>
              设备名称
              <input value={name} maxLength={128} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              配对码或链接
              <input
                autoComplete="off"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value)
                  const p = pairingInput(e.target.value)
                  if (p?.serverUrl) setServer(p.serverUrl)
                }}
                placeholder="六位配对码或配对链接"
              />
            </label>
            <button className="primary" disabled={busy || !code.trim()} onClick={() => void join({ code })}>
              加入工作区
            </button>
            <div className="divider">
              <span>创建工作区</span>
            </div>
            {health?.allowPublicWorkspaces ? (
              <button className="secondary" disabled={busy} onClick={() => void join({})}>
                创建公开体验工作区
              </button>
            ) : (
              <>
                <label>
                  Access Key
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="服务器启动时生成的密钥"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                  />
                </label>
                <button
                  className="secondary"
                  disabled={busy || !key}
                  onClick={() => void join({ accessKey: key })}
                >
                  初始化私有工作区
                </button>
              </>
            )}
          </>
          {view.credentials &&
            Object.keys(localStorage)
              .filter((k) => k.startsWith('quire-workspace:') && localStorage.getItem(k) !== client.db.name)
              .map((k) => {
                const [url, id] = JSON.parse(k.slice('quire-workspace:'.length)) as [string, string]
                return (
                  <button
                    className="secondary"
                    key={k}
                    onClick={() => {
                      localStorage.setItem('quire-active-notebook', localStorage.getItem(k)!)
                      location.reload()
                    }}
                  >
                    切换到 {new URL(url).host} · {id.slice(0, 8)}
                  </button>
                )
              })}
        </div>
      ) : (
        <div className="pair-panel">
          {pair && seconds > 0 ? (
            <>
              <img className="qr" src={qr} alt="扫码加入此工作区" />
              <strong className="pair-code">{pair.code}</strong>
              <small>
                一次有效 · {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} 后过期
              </small>
              <div className="pair-links">
                {[
                  ['网页链接', pair.webLink],
                  ['quire:// 链接', pair.deepLink],
                ].map(([label, link]) => (
                  <button
                    key={label}
                    onClick={() => void run(() => copy(link, label))}
                  >
                    <Copy size={13} />
                    {copied === label ? '已复制' : label}
                  </button>
                ))}
                <button disabled={busy} onClick={() => void run(generate)}>
                  换一组
                </button>
              </div>
            </>
          ) : (
            <button className="secondary" disabled={busy} onClick={() => void run(generate)}>
              {busy ? '生成中…' : '生成配对码'}
            </button>
          )}
          <h3>已授权设备</h3>
          {devices.map((d) => {
            const platform = d.platform.toLowerCase()
            const Icon = platform === 'ios' || platform === 'android' ? Smartphone : platform === 'web' ? Globe : Laptop
            return (
              <div className="device" key={d.deviceId}>
                <Icon size={16} aria-hidden="true" />
                <span>
                  {d.deviceName}
                  <small>{platformLabels.get(platform) ?? d.platform}</small>
                </span>
                {d.deviceId === view.credentials?.deviceId ? (
                  <small>本机</small>
                ) : (
                  <button
                    onClick={() =>
                      void run(async () => {
                        await client.request('/api/devices/' + encodeURIComponent(d.deviceId), { method: 'DELETE' })
                        if (d.deviceId === shortcut?.deviceId) setShortcut(undefined)
                        await deviceList()
                      })
                    }
                  >
                    撤销
                  </button>
                )}
              </div>
            )
          })}
          {view.credentials && (
            <details className="shortcut-intake">
              <summary>iPhone 快捷指令 / API 入库</summary>
              <code>POST {view.credentials.serverUrl}/api/intake</code>
              <div className="shortcut-actions">
                <button onClick={() => void run(() => copy(view.credentials!.serverUrl + '/api/intake', 'url'))}>
                  {copied === 'url' ? '已复制地址' : '复制地址'}
                </button>
                {shortcut ? (
                  <button onClick={() => void run(() => copy('Bearer ' + shortcut.token, 'token'))}>
                    {copied === 'token' ? '已复制令牌' : '复制 Bearer 令牌'}
                  </button>
                ) : (
                  <button disabled={busy} onClick={() => void run(generateShortcut)}>生成快捷指令专用令牌</button>
                )}
              </div>
              <ol>
                <li>新建「存到 Quire」，打开「在共享表单中显示」，接收文本、URL、图像和文件。</li>
                <li>添加「获取 URL 内容」，粘贴上方地址，方法选 POST。</li>
                <li>添加请求头 Authorization，粘贴复制的 Bearer 令牌。</li>
                <li>请求体选「表单」。文本或 URL 用文本字段 text，图像或文件用文件字段 file，值选「快捷指令输入」。两类都要时，用「如果」按输入类型选择请求。</li>
              </ol>
              <small>令牌拥有设备权限。可在上方撤销「iPhone 快捷指令」。</small>
            </details>
          )}
        </div>
      )}
      {busy && (
        <span className="busy" aria-label="处理中">
          <LoaderCircle size={14} />
        </span>
      )}
      {(error || view.error) && (
        <p role="alert" className="error">
          {error || view.error}
        </p>
      )}
    </Modal>
  )
}
