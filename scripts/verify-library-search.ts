// §7.1.10 — checks for the pure library-search module. Plain node, no DB/Electron.
import { buildSnippet, compareRanked, escapeLike, foldForSearch, matchFields, parseQuery, sqlWordVariants, type SearchField } from '../src/shared/librarySearch'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const field = (label: string, weight: number, value: string, unitWords?: readonly string[]): SearchField => ({ label, weight, value, unitWords })

// --- query parsing -------------------------------------------------------------------------------
assert(JSON.stringify(parseQuery('  p53   treated ')) === '["p53","treated"]', 'trim + split on whitespace')
assert(parseQuery('   ').length === 0 && parseQuery('').length === 0, 'blank query has no words')

// --- multi-word AND, each word in any field ----------------------------------------------------------
const crop = [field('entry name', 3, 'p53'), field('group', 2, 'treated'), field('notes', 1, 'blot 2')]
assert(matchFields(crop, ['p53', 'treated']) !== null, '`p53 treated` finds a crop named p53 in group treated')
assert(matchFields(crop, ['p53', 'missing']) === null, 'every word must match')
assert(matchFields(crop, ['P53']) !== null, 'case-insensitive')

// --- Greek fold, both ways ------------------------------------------------------------------------------
assert(foldForSearch('α-Tubulin') === 'alpha-tubulin', 'fold')
assert(matchFields([field('name', 3, 'α-tubulin')], ['alpha', 'tub']) !== null, '`alpha tub` finds `α-tubulin`')
assert(matchFields([field('name', 3, 'alpha-tubulin')], ['α-tub']) !== null, '`α-tub` finds `alpha-tubulin`')
assert(sqlWordVariants('alpha-tub').includes('α-tub') && sqlWordVariants('α-tub').includes('alpha-tub'), 'SQL variants cover both spellings')

// --- escaping ----------------------------------------------------------------------------------------------
assert(escapeLike('50%_a\\b') === '50\\%\\_a\\\\b', `LIKE metacharacters escaped: ${escapeLike('50%_a\\b')}`)
assert(matchFields([field('name', 3, '100% pure')], ['%']) !== null, 'a literal % is searchable')
assert(matchFields([field('name', 3, 'abc')], ['%']) === null, '% is not a wildcard')
assert(matchFields([field('name', 3, 'abc')], ['a_c']) === null, '_ is not a wildcard')

// --- numeric fields match as text; the unit word is ignored only for a numeric field -----------------------
const mw = [field('expected MW', 1, '45.0', ['kda'])]
assert(matchFields(mw, ['45']) !== null, '`45` finds an expected MW of 45')
assert(matchFields(mw, ['45', 'kda']) !== null, '`45 kda` ignores the unit for a numeric field')
assert(matchFields([field('name', 3, 'band 45')], ['45', 'kda']) === null, '`kda` is not ignored for a non-numeric field')

// --- ranking: field weight, then matchTier, then name ---------------------------------------------------------
const nameHit = matchFields([field('name', 3, 'a-gapdh'), field('notes', 1, 'gapdh')], ['gapdh'])!
assert(nameHit.weight === 3 && nameHit.matchedField === 'name', 'the heavier field wins')
const prefix = matchFields([field('name', 3, 'gapdh blot')], ['gapdh'])!
const midWord = matchFields([field('name', 3, 'xgapdh')], ['gapdh'])!
assert(prefix.tier === 0 && midWord.tier === 2, 'matchTier: prefix 0, mid-word 2')
assert(compareRanked({ ...prefix, title: 'b' }, { ...midWord, title: 'a' }) < 0, 'lower tier ranks first at equal weight')
assert(compareRanked({ weight: 3, tier: 2, title: 'z' }, { weight: 1, tier: 0, title: 'a' }) < 0, 'weight beats tier')
assert(compareRanked({ weight: 3, tier: 1, title: 'a' }, { weight: 3, tier: 1, title: 'b' }) < 0, 'then name')

// --- snippet + highlight ---------------------------------------------------------------------------------------
const long = `${'x'.repeat(80)}needle${'y'.repeat(80)}`
const hit = matchFields([field('notes', 1, long)], ['needle'])!
assert(hit.snippet.startsWith('…') && hit.snippet.endsWith('…'), 'ellipsised both sides')
assert(hit.snippet.slice(hit.highlight[0], hit.highlight[1]) === 'needle', 'highlight covers the hit')
assert(hit.snippet.length === 30 + 6 + 30 + 2, `±30 characters of context: ${hit.snippet.length}`)
const greek = matchFields([field('name', 3, 'p-α-tubulin ok')], ['alpha'])!
assert(greek.snippet.slice(greek.highlight[0], greek.highlight[1]) === 'α', `highlight maps back through the Greek fold: "${greek.snippet.slice(greek.highlight[0], greek.highlight[1])}"`)
const multiline = buildSnippet('line one\nline two', [9, 13])
assert(!multiline.snippet.includes('\n') && multiline.snippet.slice(multiline.highlight[0], multiline.highlight[1]) === 'line', 'newlines flattened without moving the highlight')

console.log('verify-library-search: all checks passed')
