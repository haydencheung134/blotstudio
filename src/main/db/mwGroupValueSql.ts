// Prompt 230 - the MW group-value rule (Prompt 145) as an SQL expression over `mw_marks` aliased `m`, moved here unchanged from mwMarkRepository.ts (which re-exports
// it) so a read-only reader (library search, the AI assistant server, spec 10D AI-14) can use it without importing the write path.
export const GROUP_VALUE_SQL = 'COALESCE(m.value_kda, (SELECT g.value_kda FROM mw_marks g WHERE g.linked_group_id = m.linked_group_id AND g.value_kda IS NOT NULL ORDER BY g.rowid LIMIT 1))'
// Prompt 333 (LD-6): the unit of that value, from the row the value comes from (a mark without any value: its own)
export const GROUP_UNIT_SQL = 'COALESCE(CASE WHEN m.value_kda IS NOT NULL THEN m.value_unit END, (SELECT g.value_unit FROM mw_marks g WHERE g.linked_group_id = m.linked_group_id AND g.value_kda IS NOT NULL ORDER BY g.rowid LIMIT 1), m.value_unit)'
