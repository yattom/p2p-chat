// 読み取った Markdown を画面の要素にする。文字列はすべて h() で入れるので、HTML として解釈されない。
import { parseMarkdown, type Block, type Inline } from '../markdown/parseMarkdown.ts'
import { h } from './dom.ts'

export function renderMarkdown(text: string): HTMLElement[] {
  return parseMarkdown(text).map(renderBlock)
}

function renderBlock(block: Block): HTMLElement {
  switch (block.type) {
    case 'paragraph':
      return h('p', {}, ...block.children.map(renderInline))
    case 'heading':
      // h1 と h2 は画面の見出しに使っている
      return h(`h${Math.min(block.level + 2, 6)}`, {}, ...block.children.map(renderInline))
    case 'codeBlock':
      return h('pre', {}, h('code', {}, block.text))
    case 'quote':
      return h('blockquote', {}, ...block.blocks.map(renderBlock))
    case 'list': {
      const items = block.items.map((item) => h('li', {}, ...item.map(renderBlock)))
      return block.start === null ? h('ul', {}, ...items) : h('ol', { start: block.start }, ...items)
    }
  }
}

function renderInline(inline: Inline): Node | string {
  if (typeof inline === 'string') return inline
  if (inline.type === 'code') return h('code', {}, inline.text)
  const children = inline.children.map(renderInline)
  if (inline.type === 'link') return h('a', { href: inline.url, target: '_blank', rel: 'noopener noreferrer' }, ...children)
  return h(inline.type, {}, ...children)
}
