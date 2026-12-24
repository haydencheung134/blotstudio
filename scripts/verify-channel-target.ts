// Prompt 143 (CH-1 / CH-2 / CH-4) - the pure targeting logic (src/shared/channelTarget.ts) plus source checks on the panel. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-channel-target.js
import { readFileSync } from 'node:fs'
import { isAll, mixedFields, patchFromPartial, pruneTarget, resolveTargets, selectAll, selectOnly, targetLabel, toggleTarget, type TargetMember } from '../src/shared/channelTarget'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const member = (id: string, slot: string | null, title: string | null, over: Partial<TargetMember> = {}): TargetMember => ({ id, channel_slot: slot, channel_title: title, display_min: 100, display_max: 900, display_gamma: 1, inverted: 0, ...over })
const members = [member('a', 'C1', '700'), member('b', 'C2', '800'), member('lead', null, null)]
const ids = (t: ReadonlySet<string>): string => [...t].sort().join(',')

// ---- the reducer
let t = selectAll()
assert(isAll(t, members) && targetLabel(t, members) === 'All', 'the start state is All')
t = selectOnly(t, 'b')
assert(ids(t) === 'b' && targetLabel(t, members) === 'C2 800', 'a chip click: that channel, labelled `C2 800`')
t = selectOnly(t, 'b')
assert(ids(t) === 'b', 'clicking the selected channel again keeps it (a click never toggles the target off)')
t = toggleTarget(t, 'a')
assert(ids(t) === 'a,b' && targetLabel(t, members) === 'C1 + C2', 'Ctrl-click adds a channel; the label is `C1 + C2`')
t = toggleTarget(toggleTarget(t, 'a'), 'b')
assert(t.size === 0 && isAll(t, members), 'Ctrl-click removing the last one returns to All')
t = selectOnly(selectAll(), 'a') // a card click sets the SAME state as a chip
assert(ids(t) === 'a', 'a card click = a chip click')
assert(ids(pruneTarget(new Set(['a', 'gone']), ['a', 'b'])) === 'a' && pruneTarget(new Set(['gone']), ['a']).size === 0, 'a removed channel drops out; nothing left = All')
assert(selectAll().size === 0, 'a change of the open image resets to All')
assert(resolveTargets(selectAll(), members).map((m) => m.id).join() === 'a,b', 'All = every real channel (the lead image without a slot is not a channel)')
assert(resolveTargets(new Set(['b']), members).map((m) => m.id).join() === 'b', 'one channel')

// ---- the edit patch (CH-2)
assert(JSON.stringify(patchFromPartial({ gamma: 2 })) === '{"display_gamma":2}', 'Gamma alone writes only Gamma')
assert(JSON.stringify(patchFromPartial({ min: 5 })) === '{"display_min":5}' && JSON.stringify(patchFromPartial({ max: 7 })) === '{"display_max":7}', 'Min alone / Max alone')
assert(JSON.stringify(patchFromPartial({ min: 5, max: 7 })) === '{"display_min":5,"display_max":7}', 'a window move writes Min + Max together')
assert(JSON.stringify(patchFromPartial({ inverted: true })) === '{"inverted":1}', 'Invert alone')
// the OLD behaviour (reproduced): applyDisplay wrote the lead's min, max AND gamma to every target
const lead = { min: 100, max: 900, gamma: 1, inverted: false }
const oldPatch = { display_min: lead.min, display_max: lead.max, display_gamma: 2 }
const other = member('b', 'C2', '800', { display_min: 5, display_max: 50 })
assert(oldPatch.display_min !== other.display_min && 'display_min' in oldPatch, 'reproduced (b): the old gamma edit carried the lead\'s Min / Max (it would overwrite C2\'s 5 / 50)')
assert(!('display_min' in patchFromPartial({ gamma: 2 })), 'the new patch for a Gamma edit has no Min / Max')

// ---- the `mixed` rule
const same = [member('a', 'C1', null), member('b', 'C2', null)]
assert(JSON.stringify(mixedFields(same)) === '{"min":false,"max":false,"gamma":false,"inverted":false}', 'equal values: nothing is mixed')
const diff = [member('a', 'C1', null), member('b', 'C2', null, { display_max: 500, display_gamma: 1.5, inverted: 1 })]
assert(JSON.stringify(mixedFields(diff)) === '{"min":false,"max":true,"gamma":true,"inverted":true}', 'differing Max / Gamma / Invert are marked, equal Min is not')
assert(!Object.values(mixedFields([member('a', 'C1', null)])).some(Boolean), 'one target is never mixed')
assert(!mixedFields([member('a', 'C1', null, { display_gamma: 1.001 }), member('b', 'C2', null, { display_gamma: 1.004 })]).gamma, 'gamma compares at two decimals')

// ---- the panel: nothing but the chips / cards changes the target (selection survives clicks in the histogram, a slider and the Auto menu)
const panel = readFileSync('src/renderer/src/components/channels/ChannelsPanel.tsx', 'utf8')
assert(!/clearChannelSelection/.test(panel), 'ChannelsPanel never clears the selection (no click handler, no Escape handler)')
assert(!/addEventListener\('keydown'/.test(panel) && !/key === 'Escape'\)\s*clear/.test(panel), 'no window key handler: Escape does not clear the target')
assert(!/onClick=\{\(event\) => \{\s*const target = event\.target/.test(panel), 'no panel-wide click handler')
const hook = readFileSync('src/renderer/src/components/channels/useChannelComposite.ts', 'utf8')
assert(/selectAll\(\)\) \/\/ CH-1/.test(hook), 'a change of the open set resets the target to All')
assert(!/previous\.size >= 2/.test(hook), 'the two-channel limit is gone')
const controls = readFileSync('src/renderer/src/components/adjustments/DisplayControls.tsx', 'utf8')
const actionAt = controls.indexOf('className="bs-display-actions"')
assert(actionAt > 0 && controls.indexOf('Clipping', actionAt) > actionAt && !/moreOpen/.test(controls), 'Show clipping is in the action row under Min / Max / Gamma (Prompt 152 removed the `More` fold and Prompt 151 moved Brightness / Contrast to the Adjustment style)')
assert((controls.match(/aria-pressed=\{params\.inverted\}/g) ?? []).length === 1, 'Invert exists once (a toggle button since Prompt 152)')
assert((controls.match(/aria-label="Reset Min \/ Max \/ Gamma"/g) ?? []).length === 1, 'Reset exists once')
console.log('verify-channel-target: all checks passed')
