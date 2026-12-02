import { createRoot } from 'react-dom/client'
import { Notebook } from './store/db'
import { App } from './App'
import { SyncClient } from './sync/syncClient'
import { pairingInput } from './sync/api'
import './styles.css'

const root = createRoot(document.getElementById('root')!)
const client = new SyncClient(new Notebook(localStorage.getItem('quire-active-notebook') ?? 'quire-notebook'))
client
  .start(!pairingInput(location.href))
  .then(() => root.render(<App client={client} />))
  .catch((error) =>
    root.render(
      <main className="stream">
        <h1>无法打开本地手记</h1>
        <p>{error.message}</p>
      </main>,
    ),
  )
if (import.meta.env.PROD && 'serviceWorker' in navigator && !window.__TAURI_INTERNALS__)
  void navigator.serviceWorker.register('/sw.js').catch(() => {})
