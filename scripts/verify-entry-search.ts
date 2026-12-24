import { compareByRelevance, firstMatchRange, matchTier, normalizeQuery } from '../src/renderer/src/components/filesystem/entrySearch'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const query = normalizeQuery('  crop  ')
assert(query === 'crop', 'normalizeQuery did not trim only the query edges')
assert(matchTier('Crop sample', query) === 0, 'whole-name prefix was not tier 0')
assert(matchTier('My Crop sample', query) === 1, 'space word-start was not tier 1')
assert(matchTier('my-crop', query) === 1, 'delimiter word-start was not tier 1')
assert(matchTier('Microprotein', 'crop') === 2, 'mid-word substring was not tier 2')
assert(matchTier('No result', query) === null, 'non-match was not null')
assert(matchTier('Crop sample', '') === null, 'empty query must not match every row')
assert(JSON.stringify(firstMatchRange('My Crop crop', 'crop')) === JSON.stringify([3, 7]), 'first match range was incorrect')
assert(firstMatchRange('No result', query) === null, 'missing match range was not null')

const ranked = ['midcrop', 'my crop', 'crop alpha', 'crop beta'].sort((a, b) =>
  compareByRelevance(a, b, (name) => matchTier(name, query), (aName, bName) => aName.localeCompare(bName))
)
assert(ranked.join(',') === 'crop alpha,crop beta,my crop,midcrop', 'relevance ranking or default-order tie break was incorrect')

console.log('Entry search pure-module regression passed')
