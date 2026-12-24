// Prompt 138 - a small, tolerant XML reader for instrument metadata blocks (Bio-Rad Image Lab headers). Pure Node, no dependency: elements, attributes (single or double
// quoted, in ANY order - Image Lab versions differ), text, self-closing tags, comments, CDATA, `<?...?>` / `<!DOCTYPE ...>` declarations and the five named plus numeric
// entities. It is a real tokenising parser (not a regex over the text): a malformed document (unclosed or mismatched tag, an attribute without a value, an unterminated
// construct) throws XmlError, so the caller refuses rather than guessing.
export class XmlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'XmlError'
  }
}

export interface XmlNode {
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
  text: string // the concatenated character data directly inside this element, trimmed
}

const MAX_DEPTH = 64
const MAX_NODES = 100_000

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[body] ?? match
  })
}

const NAME_START = /[A-Za-z_:]/
const NAME_CHAR = /[A-Za-z0-9_:.-]/

export function parseXml(source: string): XmlNode {
  let i = 0
  let nodes = 0
  const n = source.length
  const fail = (message: string): never => {
    throw new XmlError(`${message} (at character ${i})`)
  }
  const skipSpace = (): void => {
    while (i < n && /\s/.test(source[i])) i++
  }
  const readName = (): string => {
    const start = i
    if (i >= n || !NAME_START.test(source[i])) fail('A name was expected')
    while (i < n && NAME_CHAR.test(source[i])) i++
    return source.slice(start, i)
  }

  // returns the root element
  const stack: XmlNode[] = []
  let root: XmlNode | null = null
  const textParts = new Map<XmlNode, string[]>()
  while (i < n) {
    if (source[i] !== '<') {
      const end = source.indexOf('<', i)
      const chunk = source.slice(i, end === -1 ? n : end)
      const top = stack[stack.length - 1]
      if (top) (textParts.get(top) as string[]).push(chunk)
      else if (chunk.trim() !== '') fail('Text outside the root element')
      i = end === -1 ? n : end
      continue
    }
    if (source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4)
      if (end === -1) fail('Unterminated comment')
      i = end + 3
      continue
    }
    if (source.startsWith('<![CDATA[', i)) {
      const end = source.indexOf(']]>', i + 9)
      if (end === -1) fail('Unterminated CDATA')
      const top = stack[stack.length - 1]
      if (!top) fail('CDATA outside the root element')
      ;(textParts.get(top as XmlNode) as string[]).push(source.slice(i + 9, end))
      i = end + 3
      continue
    }
    if (source.startsWith('<?', i)) {
      const end = source.indexOf('?>', i + 2)
      if (end === -1) fail('Unterminated processing instruction')
      i = end + 2
      continue
    }
    if (source.startsWith('<!', i)) {
      const end = source.indexOf('>', i + 2)
      if (end === -1) fail('Unterminated declaration')
      i = end + 1
      continue
    }
    if (source.startsWith('</', i)) {
      i += 2
      const name = readName()
      skipSpace()
      if (source[i] !== '>') fail('A closing tag must end with >')
      i++
      const top = stack.pop()
      if (!top || top.name !== name) fail(`Mismatched closing tag </${name}>`)
      const closed = top as XmlNode
      closed.text = decodeEntities((textParts.get(closed) as string[]).join('')).trim()
      continue
    }
    // an opening tag
    i++
    const name = readName()
    const node: XmlNode = { name, attrs: {}, children: [], text: '' }
    if (++nodes > MAX_NODES) fail('The document has too many elements')
    for (;;) {
      skipSpace()
      if (i >= n) fail('Unterminated tag')
      if (source[i] === '>' || source.startsWith('/>', i)) break
      const attr = readName()
      skipSpace()
      if (source[i] !== '=') fail(`Attribute "${attr}" has no value`)
      i++
      skipSpace()
      const quote = source[i]
      if (quote !== '"' && quote !== "'") fail(`Attribute "${attr}" value must be quoted`)
      const end = source.indexOf(quote, i + 1)
      if (end === -1) fail('Unterminated attribute value')
      if (attr in node.attrs) fail(`Duplicate attribute "${attr}"`)
      node.attrs[attr] = decodeEntities(source.slice(i + 1, end))
      i = end + 1
    }
    const selfClosing = source[i] === '/'
    i += selfClosing ? 2 : 1
    const parent = stack[stack.length - 1]
    if (parent) parent.children.push(node)
    else if (root) fail('More than one root element')
    else root = node
    textParts.set(node, [])
    if (!selfClosing) {
      if (stack.length >= MAX_DEPTH) fail('The document is nested too deeply')
      stack.push(node)
    }
  }
  if (stack.length > 0) fail(`Unclosed element <${stack[stack.length - 1].name}>`)
  if (!root) fail('No root element')
  return root as XmlNode
}

// The first descendant (depth-first) with this element name, or null.
export function findElement(node: XmlNode, name: string): XmlNode | null {
  if (node.name === name) return node
  for (const child of node.children) {
    const hit = findElement(child, name)
    if (hit) return hit
  }
  return null
}
export function findPath(node: XmlNode, ...names: string[]): XmlNode | null {
  let current: XmlNode | null = node
  for (const name of names) {
    current = current?.children.find((child) => child.name === name) ?? null
    if (!current) return null
  }
  return current
}
