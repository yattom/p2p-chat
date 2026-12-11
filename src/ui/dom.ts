// 画面部品を作る小さな補助。文字列は textContent で入れるので、HTML として解釈されない。
type Child = Node | string | null | undefined | false
type Props = Record<string, unknown>

export function h(tag: string, props: Props = {}, ...children: Child[]): HTMLElement {
  const element = document.createElement(tag)
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on') && typeof value === 'function') {
      element.addEventListener(name.slice(2).toLowerCase(), value as EventListener)
    } else if (name === 'className') {
      element.className = String(value)
    } else if (name in element) {
      ;(element as unknown as Record<string, unknown>)[name] = value
    } else {
      element.setAttribute(name, String(value))
    }
  }
  element.append(...children.filter((c): c is Node | string => !!c))
  return element
}

export function replaceChildren(parent: HTMLElement, ...children: Child[]): void {
  parent.replaceChildren(...children.filter((c): c is Node | string => !!c))
}

export function formatTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function pageUrlWithoutHash(): string {
  return location.href.split('#')[0]
}

export function shortKey(publicKey: string): string {
  return publicKey.slice(0, 8)
}

export type View = { dispose: () => void }
