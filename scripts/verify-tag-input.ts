// §8.3.8.1 — checks for the pure helpers behind the shared tag input. Plain node, no DB/Electron.
import {
  escapeLikePattern,
  hasPasteSeparator,
  normaliseTagName,
  orderTagSuggestions,
  resolveTagSpelling,
  splitPastedTags,
  TAG_NAME_MAX_LENGTH
} from '../src/shared/tagInput'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

assert(normaliseTagName('  a   b \t c ') === 'a b c', 'trim + collapse whitespace')
assert(normaliseTagName('x'.repeat(60)).length === TAG_NAME_MAX_LENGTH, 'truncated to 40')
assert(normaliseTagName('   ') === '', 'blank -> empty')

assert(same(splitPastedTags('a, b, c'), ['a', 'b', 'c']), 'paste a, b, c -> three')
assert(same(splitPastedTags('a\nb\r\nc,,  ,d'), ['a', 'b', 'c', 'd']), 'newlines + empties')
assert(same(splitPastedTags('Foo, foo, FOO, bar'), ['Foo', 'bar']), 'case-insensitive dedupe keeps first spelling')
assert(hasPasteSeparator('a,b') && hasPasteSeparator('a\nb') && !hasPasteSeparator('ab'), 'separator detection')

assert(escapeLikePattern('50%_a\\b') === '50\\%\\_a\\\\b', 'LIKE wildcards and backslash escaped')

const rows = ['GAPDH', 'actin', 'beta-actin', 'Tubulin', 'my_actin', 'ACTN'].map((name, index) => ({ id: String(index), name }))
const ordered = orderTagSuggestions(rows, 'act', []).map((row) => row.name)
assert(same(ordered, ['actin', 'ACTN', 'beta-actin', 'my_actin']), `prefix first then substring: ${ordered}`)
assert(ordered[0] === 'actin', 'prefix match first')
assert(!ordered.includes('GAPDH'), 'non-matching excluded')
assert(!orderTagSuggestions(rows, 'act', ['ACTIN']).some((row) => row.name === 'actin'), 'already-on-item tags excluded case-insensitively')
assert(orderTagSuggestions(Array.from({ length: 30 }, (_, i) => ({ name: `tag${i}` })), 'tag', []).length === 10, 'capped at 10')
assert(orderTagSuggestions(rows, '   ', []).length === 0, 'blank query -> no suggestions')

assert(resolveTagSpelling('gapdh', ['GAPDH', 'actin']) === 'GAPDH', 'existing spelling wins')
assert(resolveTagSpelling('  new  tag ', ['GAPDH']) === 'new tag', 'unknown -> normalised typed text')

console.log('verify-tag-input: all checks passed')
