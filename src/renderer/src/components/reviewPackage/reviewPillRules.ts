// Prompt 174 (spec 10C RP-15), look and wording from Prompt 183 (RP-17), placed in the title bar by Prompt 196 (RP-23) - the wording rules of the review-package pill, pure so the verify scripts can run them.

export const VIEW_ONLY_PILL = 'View only'
export const VIEW_ONLY_EXPLORING_PILL = 'View only · Exploring'
export const RESTORE_AUTHOR_SETTINGS = 'Restore author\'s settings' // Prompt 183 (RP-17): replaces `See author version`; kept whole as the tooltip and accessible name (Prompt 196)

// Prompt 196 (RP-23): the pill's hover title (the details are in the Library window, RP-26)
export function reviewPillTitle(name: string): string {
  return `Review package ${name}: view only. The Library button shows its details.`
}

export function reviewPillLabel(exploring: boolean): string {
  return exploring ? VIEW_ONLY_EXPLORING_PILL : VIEW_ONLY_PILL
}
