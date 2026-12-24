// Prompt 191 (AB-2..AB-5) - the pure parts of the antibody record: the summary line, the catalogue CSV parser (aliases, header row, quotes, delimiters, a malformed file, an empty file), the
// merge, the suggestion ranking (earlier entries first and most used first, then the catalogue; up to 5; a product code finds its antibody; the dilution last used) and the passport report line.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-antibody-pure.js
import { antibodyReportLine, antibodySummary, isEmptyAntibody, normaliseAntibody } from '../src/shared/antibodyTypes'
import { mergeCatalogue, parseCatalogueCsv } from '../src/shared/antibodyCatalogue'
import { matchRank, suggestAntibodies, type LibraryAntibodyRow } from '../src/shared/antibodySuggest'

let failures = 0
function check(cond: boolean, label: string): void {
  if (!cond) {
    failures++
    console.log(`FAIL ${label}`)
  }
}

// ---- the summary line and the record helpers
check(antibodySummary(null) === 'Add antibody', 'empty -> Add antibody')
check(antibodySummary({ antibody: '', productCode: '', dilution: '', supplier: '' }) === 'Add antibody', 'four empty fields -> Add antibody')
check(antibodySummary({ antibody: 'anti-GAPDH', productCode: 'sc-47724', dilution: '1:5000', supplier: 'Santa Cruz' }) === 'anti-GAPDH · sc-47724 · 1:5000', 'summary line')
check(antibodySummary({ antibody: 'anti-GAPDH', productCode: '', dilution: '1:5000', supplier: '' }) === 'anti-GAPDH · 1:5000', 'summary skips the empty fields')
check(antibodySummary({ antibody: '', productCode: '', dilution: '', supplier: 'Abcam' }) === 'Abcam', 'a supplier alone still shows')
check(JSON.stringify(normaliseAntibody({ antibody: '  anti-GAPDH ', dilution: ' 1:5000' })) === JSON.stringify({ antibody: 'anti-GAPDH', productCode: '', dilution: '1:5000', supplier: '' }), 'normalise trims and fills')
check(isEmptyAntibody(normaliseAntibody({ antibody: '   ' })), 'blanks are empty')
check(antibodyReportLine({ antibody: 'anti-GAPDH', productCode: 'sc-47724', dilution: '1:5000', supplier: '' }) === 'anti-GAPDH; product code sc-47724; dilution 1:5000', 'report line')

// ---- the CSV parser
const ok = (text: string): { antibody: string; productCode: string; supplier: string }[] => {
  const r = parseCatalogueCsv(text)
  if (!r.ok) {
    check(false, `expected a good file, got "${r.message}" for ${JSON.stringify(text.slice(0, 40))}`)
    return []
  }
  return r.entries
}
const bad = (text: string): string => {
  const r = parseCatalogueCsv(text)
  check(!r.ok, `expected a refusal for ${JSON.stringify(text.slice(0, 40))}`)
  return r.ok ? '' : r.message
}
let e = ok('antibody,product code,supplier\nanti-GAPDH,sc-47724,Santa Cruz\nanti-actin,A5441,Sigma\n')
check(e.length === 2 && e[0].antibody === 'anti-GAPDH' && e[0].productCode === 'sc-47724' && e[0].supplier === 'Santa Cruz', 'plain header and rows')
e = ok('Name,Catalogue Number,Vendor\nanti-GAPDH,sc-47724,Santa Cruz\n')
check(e.length === 1 && e[0].productCode === 'sc-47724' && e[0].supplier === 'Santa Cruz', 'aliases name / catalogue number / vendor, any case')
e = ok('TARGET,CAT NO,COMPANY\nanti-ERK,9102,CST')
check(e.length === 1 && e[0].antibody === 'anti-ERK' && e[0].productCode === '9102' && e[0].supplier === 'CST', 'aliases target / cat no / company, no final newline')
e = ok('antibody,cat#\nanti-p53,sc-126\n')
check(e.length === 1 && e[0].productCode === 'sc-126' && e[0].supplier === '', 'alias cat#, no supplier column')
e = ok('Antibody,Cat. No.,SKU\nanti-a,1,2\n')
check(e.length === 1 && e[0].productCode === '1', 'a dotted header (Cat. No.) is read; the first matching column wins over a later sku')
e = ok('antibody,product code,notes,lot\n"anti-GAPDH, clone 6C5","sc-47724","said ""hello""",L1\n')
check(e.length === 1 && e[0].antibody === 'anti-GAPDH, clone 6C5' && e[0].productCode === 'sc-47724', 'quoted values with a comma; unknown columns ignored')
e = ok('antibody,supplier\n"line one\nline two",Abcam\n')
check(e.length === 1 && e[0].antibody === 'line one\nline two', 'a quoted value may hold a line break')
e = ok('﻿antibody;product code;supplier\r\nanti-a;1;X\r\nanti-b;2;Y\r\n')
check(e.length === 2 && e[1].antibody === 'anti-b', 'a byte-order mark, semicolons and CRLF')
e = ok('antibody\tproduct code\nanti-a\t1\n')
check(e.length === 1 && e[0].productCode === '1', 'tab separated')
e = ok('antibody,product code\nanti-a,1\n\n,\n,5\nanti-b,2\n')
check(e.length === 2, 'blank lines and rows without an antibody are skipped')
e = ok('antibody,product code,supplier\nanti-a,1,\nANTI-A,1,Sigma\nanti-a,2,X\n')
check(e.length === 2 && e.find((x) => x.productCode === '1')?.supplier === 'Sigma', 'the same antibody and code (any case) is one entry and keeps the supplier')
check(/empty/i.test(bad('')) && /empty/i.test(bad('  \n \n')), 'an empty file is refused')
check(/antibody/i.test(bad('product code,supplier\n1,X\n')), 'no antibody column is refused')
check(/header/i.test(bad('antibody,product code\n')), 'a header with no rows is refused')
check(/quoted value/i.test(bad('antibody,supplier\n"anti-a,X\n')), 'an unterminated quote is refused')
check(/not a text file/i.test(bad('antibody\u0000,x\n')), 'binary content is refused')
check(bad('antibody,supplier\n').split('.').length <= 2, 'a refusal is ONE sentence')
const merged = mergeCatalogue([{ antibody: 'a', productCode: '1', supplier: '' }], [{ antibody: 'A', productCode: '1', supplier: 'S' }, { antibody: 'b', productCode: '', supplier: '' }])
check(merged.length === 2 && merged[0].supplier === 'S', 'merge: no duplicates, a blank supplier is filled')

// ---- the suggestion ranking
const row = (antibody: string, productCode: string, supplier: string, dilution: string, count: number, lastAt: string): LibraryAntibodyRow => ({ antibody, productCode, supplier, dilution, count, lastAt })
const library: LibraryAntibodyRow[] = [
  row('anti-GAPDH', 'sc-47724', 'Santa Cruz', '1:5000', 3, '2026-12-01T10:00:00Z'),
  row('anti-GAPDH', 'sc-47724', 'Santa Cruz', '1:1000', 2, '2026-12-05T10:00:00Z'),
  row('anti-GAP43', 'ab75810', 'Abcam', '1:500', 1, '2026-12-06T10:00:00Z'),
  row('anti-actin', 'A5441', 'Sigma', '1:2000', 9, '2026-11-01T10:00:00Z'),
  row('', '', '', '1:10000', 1, '2026-12-07T10:00:00Z')
]
const catalogue = [
  { antibody: 'anti-GAPDH', productCode: 'sc-47724', supplier: 'Santa Cruz' }, // already used: not offered twice
  { antibody: 'anti-GAPDH', productCode: 'ab9485', supplier: 'Abcam' },
  { antibody: 'GAPDH (14C10)', productCode: '2118', supplier: 'CST' },
  { antibody: 'anti-ERK', productCode: '9102', supplier: 'CST' }
]
const s1 = suggestAntibodies({ field: 'antibody', text: 'GAP', antibody: 'GAP', library, catalogue })
check(s1.length === 4, `GAP: 4 rows (got ${s1.length})`)
check(s1[0].source === 'library' && s1[0].productCode === 'sc-47724' && s1[1].source === 'library' && s1[1].antibody === 'anti-GAP43', 'GAP: the library first, most used first')
check(s1[0].dilution === '1:1000', `GAP: the dilution of the newest use (${s1[0].dilution})`)
check(s1[2].source === 'catalogue' && s1[3].source === 'catalogue', 'GAP: then the catalogue')
check(s1.filter((s) => s.antibody === 'anti-GAPDH' && s.productCode === 'sc-47724').length === 1, 'GAP: an entry in both lists appears once')
check(s1.find((s) => s.productCode === 'ab9485')?.dilution === '1:1000', 'a catalogue row for a used antibody carries the dilution last used with it')
check(s1.find((s) => s.productCode === '2118')?.dilution === '', 'a catalogue row for a new antibody has no dilution')
const s2 = suggestAntibodies({ field: 'productCode', text: '9102', antibody: '', library, catalogue })
check(s2.length === 1 && s2[0].antibody === 'anti-ERK' && s2[0].supplier === 'CST', 'a product code in the catalogue offers its antibody')
const s3 = suggestAntibodies({ field: 'productCode', text: 'sc-', antibody: '', library, catalogue })
check(s3.length === 1 && s3[0].source === 'library', 'a product code typed from the library')
check(suggestAntibodies({ field: 'antibody', text: '', antibody: '', library, catalogue }).length === 0, 'nothing is offered for empty text')
check(suggestAntibodies({ field: 'antibody', text: 'zzz', antibody: '', library, catalogue }).length === 0, 'no match, no rows')
const many: LibraryAntibodyRow[] = Array.from({ length: 12 }, (_, i) => row(`anti-x${i}`, `c${i}`, '', '', 12 - i, '2026-12-01T00:00:00Z'))
check(suggestAntibodies({ field: 'antibody', text: 'x', antibody: '', library: many, catalogue }).length === 5, 'at most 5 rows')
const d1 = suggestAntibodies({ field: 'dilution', text: '1:', antibody: 'anti-actin', library, catalogue })
check(d1[0].dilution === '1:2000' && d1.every((d) => d.antibody === '' && d.productCode === ''), `dilutions: the one used with this antibody first (${d1.map((d) => d.dilution).join(' | ')})`)
check(d1.length === 5 && d1.some((d) => d.dilution === '1:10000'), 'dilutions: a dilution-only record is offered too')
const d2 = suggestAntibodies({ field: 'dilution', text: '1:5', antibody: 'anti-GAP43', library, catalogue })
check(d2.map((d) => d.dilution).join() === '1:500,1:5000', `dilutions: the same-antibody one (1:500) before 1:5000 (${d2.map((d) => d.dilution).join(' | ')})`)
check(matchRank('anti-GAPDH', 'anti') === 0 && matchRank('anti-GAPDH', 'gap') === 1 && matchRank('anti-GAPDH', 'PDH') === 2 && matchRank('anti-GAPDH', 'zz') === -1, 'match ranks: prefix, word start, inside, none')
check(matchRank('a(b', '(') === 2, 'a regex character in the text does not break matching')

console.log(failures === 0 ? 'verify-antibody-pure: all checks passed' : `verify-antibody-pure: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
