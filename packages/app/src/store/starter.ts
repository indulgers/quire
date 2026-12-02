import { newItem, newStack } from './model'

const widget =
  `<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>等高线研究 · Contour Study</title><style>
*{box-sizing:border-box}body{margin:0;background:#f2eee3;color:#473526;font:14px system-ui}main{height:100vh;min-height:140px;position:relative;overflow:hidden;background-color:#f2eee3;background-image:radial-gradient(#ab9b7f55 .7px,transparent .9px);background-size:7px 7px}
svg{position:absolute;right:-7%;top:-50%;width:82%;height:210%;color:#bc623d;transition:transform .7s}
section{position:absolute;left:6%;top:50%;transform:translateY(-50%)}small{font:9px ui-monospace,monospace;letter-spacing:2px;color:#8b684e}h1{font:italic 34px/1.1 Georgia,serif;margin:9px 0 12px}
button{font:11px system-ui;background:#fbf8ee;color:#634832;border:1px solid #cabba6;border-radius:20px;padding:5px 12px;cursor:pointer}
</style></head><body><main><svg viewBox="0 0 400 300" fill="none" stroke="currentColor" stroke-width="1.05">` +
  Array.from({ length: 36 }, (_, i) => {
    const scale = (0.13 + i * 0.039).toFixed(3)
    return (
      '<path transform="translate(212 150) scale(' +
      scale +
      ')" d="M-32 -98 C-5 -132 40 -118 62 -87 S164 -49 128 -4 S100 32 86 69 S40 100 8 82 S-59 116 -80 72 S-129 55 -116 12 S-102 -20 -89 -56 S-53 -70 -32 -98Z"/>'
    )
  }).join('') +
  `</svg><section><small>FIELD STUDY / 01</small><h1>Contour Study</h1><button onclick="document.querySelector('svg').style.transform='rotate('+(++n*37)+'deg)'">旋转地形 ↻</button></section></main><script>let n=0</script></body></html>`

export function starter() {
  const stack = newStack('创作工具箱')
  stack.pinnedAt = stack.createdAt
  const one = newItem('## 灵感采集清单\n\n- 记下一句值得保留的话\n- 找一张能说明问题的图')
  const two = newItem('https://commonmark.org/help/')
  two.title = 'Markdown 速查手册'
  const html = newItem(widget)
  const note = newItem(
    '## 折页本更新手记 · 0.1\n\n这一版可以把文字、网页和附件收进同一本手记。点击这段文字，就能直接修改。\n\n- 用 **Shift + Enter** 换行，按 **Enter** 收下新卡片\n- 选中两张卡片，把它们叠成一个主题',
  )
  return {
    stacks: [stack],
    items: [
      { ...one, stackId: stack.id },
      { ...two, stackId: stack.id, orderIndex: 1 },
      { ...note, sortAt: note.sortAt - 1000 },
      html,
    ],
  }
}
