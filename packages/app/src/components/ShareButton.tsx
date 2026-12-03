import { useState } from 'react'
import { Share2 } from 'lucide-react'
import { native, shareContent, type SharePayload } from '../platform/bridge'
import type { Actions } from './Cards'

export function ShareButton({
  payload,
  act,
  report,
  label = '分享',
  disabled,
}: {
  payload: () => SharePayload | Promise<SharePayload>
  act: Actions['act']
  report: Actions['report']
  label?: string
  disabled?: boolean
}) {
  const [ready, setReady] = useState<SharePayload>()
  const share = (data: SharePayload) =>
    shareContent(data).then((result) => {
      if (result === 'copied') report('此设备已将内容复制到剪贴板')
      if (result === 'downloaded') report('已下载原件，可将文件发送给其他应用')
      setReady(undefined)
    })
  return (
    <button
      disabled={disabled}
      onClick={() =>
        act(() => {
          if (ready) return share(ready)
          const data = payload()
          if (!(data instanceof Promise)) return share(data)
          return data.then((value) => {
            if (!native() && typeof navigator.share === 'function' && navigator.userActivation?.isActive === false) {
              setReady(value)
              report('原件已就绪，请再点一次分享')
              return
            }
            return share(value).catch((error) => {
              // Older Safari versions can lose the user gesture while IndexedDB reads a file.
              if (native() || error?.name !== 'NotAllowedError') throw error
              setReady(value)
              report('原件已就绪，请再点一次分享')
            })
          })
        })
      }
    >
      <Share2 />
      {label}
    </button>
  )
}
