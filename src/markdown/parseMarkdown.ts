// メッセージの本文から Markdown の一部の書式を読み取る。表示は ui/markdownView.ts が行う。
export type Inline =
  | string
  | { type: 'strong' | 'em' | 'del'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; url: string; children: Inline[] }

export type Block =
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'heading'; level: number; children: Inline[] }
  | { type: 'codeBlock'; text: string }
  | { type: 'quote'; blocks: Block[] }
  // start は番号付きなら最初の番号、番号なしなら null
  | { type: 'list'; start: number | null; items: Block[][] }

// これより深い入れ子は、書式のない文章として扱う
const MAX_DEPTH = 10

const FENCE = /^\s*```/
const HEADING = /^(#{1,6}) +(.+)$/
const QUOTE = /^> ?/
const LIST_ITEM = /^( *)(?:[-*+]|(\d{1,9})[.)]) +(.*)$/

export function parseMarkdown(text: string): Block[] {
  return parseBlocks(text.split(/\r?\n/), 0)
}

function parseBlocks(lines: string[], depth: number): Block[] {
  if (depth > MAX_DEPTH) return [{ type: 'paragraph', children: [lines.join('\n')] }]
  const blocks: Block[] = []
  let i = 0
  // 条件に合う間の行を取り出して進む
  const takeWhile = (matches: (line: string) => boolean): string[] => {
    const start = i
    while (i < lines.length && matches(lines[i])) i++
    return lines.slice(start, i)
  }
  while (i < lines.length) {
    const line = lines[i]
    const heading = HEADING.exec(line)
    if (line.trim() === '') {
      i++
    } else if (FENCE.test(line)) {
      i++
      blocks.push({ type: 'codeBlock', text: takeWhile((l) => !FENCE.test(l)).join('\n') })
      i++
    } else if (heading) {
      i++
      blocks.push({ type: 'heading', level: heading[1].length, children: parseInline(heading[2], depth) })
    } else if (QUOTE.test(line)) {
      const quoted = takeWhile((l) => QUOTE.test(l)).map((l) => l.replace(QUOTE, ''))
      blocks.push({ type: 'quote', blocks: parseBlocks(quoted, depth + 1) })
    } else if (LIST_ITEM.test(line)) {
      const { list, next } = parseList(lines, i, depth)
      blocks.push(list)
      i = next
    } else {
      const paragraph = takeWhile((l) => l.trim() !== '' && ![FENCE, HEADING, QUOTE, LIST_ITEM].some((p) => p.test(l)))
      blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n'), depth) })
    }
  }
  return blocks
}

function parseList(lines: string[], first: number, depth: number): { list: Block; next: number } {
  const [, indent, number] = LIST_ITEM.exec(lines[first])!
  const nestedIndent = indent.length + 2
  const items: string[][] = []
  let i = first
  while (i < lines.length) {
    // 空行をはさんでも、続きの項目か字下げした行があれば同じ箇条書きとする
    let next = i
    while (next < lines.length && lines[next].trim() === '') next++
    if (next === lines.length) break
    const line = lines[next]
    if (items.length > 0 && line.search(/\S/) >= nestedIndent) {
      items.at(-1)!.push(...lines.slice(i, next), line.slice(nestedIndent))
    } else {
      const item = LIST_ITEM.exec(line)
      if (!item || (item[2] === undefined) !== (number === undefined)) break
      items.push([item[3]])
    }
    i = next + 1
  }
  const start = number === undefined ? null : Number(number)
  return { list: { type: 'list', start, items: items.map((item) => parseBlocks(item, depth + 1)) }, next: i }
}

const INLINE = new RegExp(
  [
    /`(?<code>[^`\n]+)`/,
    /!?\[(?<label>[^\]\n]+)\]\((?<linkUrl>https?:\/\/[^\s)]+)\)/,
    /(?<bareUrl>https?:\/\/[^\s<>"'`()（）「」、。]*[^\s<>"'`()（）「」、。.,:;!?*_~])/,
    /\*\*(?=\S)(?<strong>.+?)(?<=\S)\*\*(?!\*)/,
    /~~(?=\S)(?<del>.+?)(?<=\S)~~/,
    /\*(?=[^\s*])(?<em>.+?)(?<=\S)\*/,
    // 単語の途中の _ は書式にしない（snake_case など）
    /(?<![\p{L}\p{N}_])_(?=[^\s_])(?<emUnderscore>.+?)(?<=\S)_(?![\p{L}\p{N}_])/u,
  ]
    .map((pattern) => pattern.source)
    .join('|'),
  'gu',
)

function parseInline(text: string, depth: number): Inline[] {
  if (depth > MAX_DEPTH) return [text]
  const result: Inline[] = []
  let end = 0
  for (const match of text.matchAll(INLINE)) {
    if (match.index > end) result.push(text.slice(end, match.index))
    result.push(toInline(match.groups!, depth + 1))
    end = match.index + match[0].length
  }
  if (end < text.length) result.push(text.slice(end))
  return result
}

function toInline(found: Record<string, string | undefined>, depth: number): Inline {
  const { code, label, linkUrl, bareUrl, strong, del } = found
  if (code !== undefined) return { type: 'code', text: code }
  if (linkUrl !== undefined) return { type: 'link', url: linkUrl, children: [label!] }
  if (bareUrl !== undefined) return { type: 'link', url: bareUrl, children: [bareUrl] }
  if (strong !== undefined) return { type: 'strong', children: parseInline(strong, depth) }
  if (del !== undefined) return { type: 'del', children: parseInline(del, depth) }
  return { type: 'em', children: parseInline((found.em ?? found.emUnderscore)!, depth) }
}
