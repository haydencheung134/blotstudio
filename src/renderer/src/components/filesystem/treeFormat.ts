// Shared by both Filesystem View tree row components (TreeRow.tsx, PanelListRow in
// figures/PanelList.tsx) — extracted so §7.1.2's new Edited/Created cells in PanelListRow format
// timestamps identically to TreeRow's own, instead of a second copy drifting from this one.

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

// §0.4 — fixed YYYY-MM-DD, zero-padded, deliberately NOT locale-dependent (replaces the previous
// toLocaleDateString call, which varied with the OS's regional settings).
export function formatTimestampCompact(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// §0.4 — fixed YYYY-MM-DD HH:mm, 24-hour clock (replaces the previous toLocaleString call).
export function formatTimestampFull(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${formatTimestampCompact(iso)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
