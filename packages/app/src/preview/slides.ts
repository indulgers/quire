import { DOMParser } from '@xmldom/xmldom'
import type { ParsedPreview } from './parse'

export function slidesPreview(parts: Record<string, Uint8Array>): ParsedPreview {
  function xml(path: string) {
    if (!parts[path]) throw new Error('缺少演示文稿页面')
    const data = parts[path]
    const decoder = new TextDecoder(data[0] === 0xff ? 'utf-16le' : data[0] === 0xfe ? 'utf-16be' : 'utf-8')
    return new DOMParser().parseFromString(decoder.decode(data), 'application/xml')
  }
  const rels = Array.from(xml('ppt/_rels/presentation.xml.rels').getElementsByTagNameNS('*', 'Relationship'))
  const targets = new Map(
    rels
      .filter((rel) => rel.getAttribute('Type')?.endsWith('/slide') && rel.getAttribute('TargetMode') !== 'External')
      .map((rel) => [rel.getAttribute('Id'), rel.getAttribute('Target') || '']),
  )
  const ids = Array.from(xml('ppt/presentation.xml').getElementsByTagNameNS('*', 'sldId'))
  const slides = ids.slice(0, 200).map((slide) => {
    const id = Array.from(slide.attributes).find(
      (a) => a.localName === 'id' && a.namespaceURI?.endsWith('/relationships'),
    )?.value
    const target = targets.get(id || '')
    if (!target) throw new Error('页面引用无效')
    const path = new URL(target, 'https://office.invalid/ppt/presentation.xml').pathname.slice(1)
    return Array.from(xml(path).getElementsByTagNameNS('*', 'p'))
      .map((p) =>
        Array.from(p.getElementsByTagNameNS('*', 't'))
          .map((run) => run.textContent)
          .join(''),
      )
      .join('\n')
  })
  return { kind: 'slides', slides, limited: ids.length > slides.length }
}
