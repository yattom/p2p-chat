import { describe, expect, it } from 'vitest'
import { parseMarkdown } from '../../src/markdown/parseMarkdown.ts'

const paragraph = (...children: unknown[]) => ({ type: 'paragraph', children })

describe('文中の書式', () => {
  it('太字、斜体、取り消し線を読む', () => {
    expect(parseMarkdown('これは**太字**と*斜体*と_斜体_と~~取り消し~~だ')).toEqual([
      paragraph(
        'これは', { type: 'strong', children: ['太字'] },
        'と', { type: 'em', children: ['斜体'] },
        'と_斜体_と', { type: 'del', children: ['取り消し'] },
        'だ',
      ),
    ])
    expect(parseMarkdown('an _emphasis_ here')).toEqual([
      paragraph('an ', { type: 'em', children: ['emphasis'] }, ' here'),
    ])
  })

  it('太字の中の斜体を読む', () => {
    expect(parseMarkdown('**a *b* c**')).toEqual([
      paragraph({ type: 'strong', children: ['a ', { type: 'em', children: ['b'] }, ' c'] }),
    ])
  })

  it('インラインコードの中の記号は書式にしない', () => {
    expect(parseMarkdown('`**a**`')).toEqual([paragraph({ type: 'code', text: '**a**' })])
  })

  it('リンクと、文中の URL を読む', () => {
    expect(parseMarkdown('[地図](https://example.com/a?b=1)と https://example.com/c。')).toEqual([
      paragraph(
        { type: 'link', url: 'https://example.com/a?b=1', children: ['地図'] },
        'と ',
        { type: 'link', url: 'https://example.com/c', children: ['https://example.com/c'] },
        '。',
      ),
    ])
  })

  it('http(s) 以外はリンクにしない', () => {
    expect(parseMarkdown('[a](javascript:alert)')).toEqual([paragraph('[a](javascript:alert)')])
  })

  it('外部の画像は、画像ではなくリンクにする', () => {
    expect(parseMarkdown('![絵](https://example.com/a.png)')).toEqual([
      paragraph({ type: 'link', url: 'https://example.com/a.png', children: ['絵'] }),
    ])
  })
})

describe('行の書式', () => {
  it('見出しを読む', () => {
    expect(parseMarkdown('## 湖底の鐘\n本文')).toEqual([
      { type: 'heading', level: 2, children: ['湖底の鐘'] },
      paragraph('本文'),
    ])
  })

  it('引用を読む', () => {
    expect(parseMarkdown('> 一行目\n> 二行目\n返事')).toEqual([
      { type: 'quote', blocks: [paragraph('一行目\n二行目')] },
      paragraph('返事'),
    ])
  })

  it('コードブロックの中身はそのまま残す', () => {
    expect(parseMarkdown('```python\nif a:\n\n    # **b**\n```\n後')).toEqual([
      { type: 'codeBlock', text: 'if a:\n\n    # **b**' },
      paragraph('後'),
    ])
  })

  it('閉じていないコードブロックは最後までをコードとする', () => {
    expect(parseMarkdown('```\na')).toEqual([{ type: 'codeBlock', text: 'a' }])
  })

  it('箇条書きと入れ子を読む', () => {
    expect(parseMarkdown('持ち物:\n- 剣\n  - 長い\n- **盾**')).toEqual([
      paragraph('持ち物:'),
      {
        type: 'list', start: null, items: [
          [paragraph('剣'), { type: 'list', start: null, items: [[paragraph('長い')]] }],
          [paragraph({ type: 'strong', children: ['盾'] })],
        ],
      },
    ])
  })

  it('番号付きの箇条書きは最初の番号を保ち、間に空行があっても続く', () => {
    expect(parseMarkdown('3. 扉\n\n4. 窓\n\n終わり')).toEqual([
      { type: 'list', start: 3, items: [[paragraph('扉')], [paragraph('窓')]] },
      paragraph('終わり'),
    ])
  })
})

describe('書式のない文章', () => {
  it('改行と記号がそのまま残り、空行で段落が分かれる', () => {
    expect(parseMarkdown('2 * 3 * 4\n  snake_case_name #1 <b>\n\n次')).toEqual([
      paragraph('2 * 3 * 4\n  snake_case_name #1 <b>'),
      paragraph('次'),
    ])
  })

  it('空の文字列からは何もできない', () => {
    expect(parseMarkdown('')).toEqual([])
  })
})

it('極端に深い入れ子でも読み取りが終わる', () => {
  expect(parseMarkdown('>'.repeat(30000) + 'a')).toHaveLength(1)
  expect(parseMarkdown('- '.repeat(15000) + 'a')).toHaveLength(1)
})
