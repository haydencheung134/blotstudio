// Prompt 186 (UI-39) - the title bar's icon set: search, settings, Recycle Bin and Clipboard, all drawn here with ONE stroke weight and ONE size so they match. Original line drawings
// (the Recycle Bin is a bin with three chasing arrows; it is not any operating system's artwork). `currentColor`, so the icons follow the text colour of the app theme (the chrome themes;
// figures and exports never do).
export const TOPBAR_ICON_STROKE = 1.1 // thinner than before (it was 1.8 / 1.5 / 1.3 / 1.3 across the four)
export const TOPBAR_ICON_SIZE = 16

function Icon({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <svg
      className="bs-topbar-icon"
      viewBox="0 0 16 16"
      width={TOPBAR_ICON_SIZE}
      height={TOPBAR_ICON_SIZE}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={TOPBAR_ICON_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  )
}

// Prompt 317 (spec Rev 341 HM-1): the Home button's house (a roof, the walls and a door; the same stroke and size as the other title-bar icons)
export function HomeIcon(): JSX.Element {
  return (
    <Icon>
      <path d="M2.2 7.6L8 2.6l5.8 5" />
      <path d="M3.8 6.4v7h8.4v-7" />
      <path d="M6.6 13.4V10h2.8v3.4" />
    </Icon>
  )
}

export function SearchIcon(): JSX.Element {
  return (
    <Icon>
      <circle cx="7" cy="7" r="4.6" />
      <path d="M10.4 10.4l3.6 3.6" />
    </Icon>
  )
}

// a plain eight-tooth cog (one outline and one small hub: the same line count as the search glyph, so it does not read heavier)
export function SettingsIcon(): JSX.Element {
  return (
    <Icon>
      <path d="M12.56 6.87L14.24 7.16L14.24 8.84L12.56 9.13L12.03 10.42L13.01 11.82L11.82 13.01L10.42 12.03L9.13 12.56L8.84 14.24L7.16 14.24L6.87 12.56L5.58 12.03L4.18 13.01L2.99 11.82L3.97 10.42L3.44 9.13L1.76 8.84L1.76 7.16L3.44 6.87L3.97 5.58L2.99 4.18L4.18 2.99L5.58 3.97L6.87 3.44L7.16 1.76L8.84 1.76L9.13 3.44L10.42 3.97L11.82 2.99L13.01 4.18L12.03 5.58Z" />
      <circle cx="8" cy="8" r="1.9" />
    </Icon>
  )
}

// a bin (lid, handle, tapered body) with ONE circular arrow inside it (Prompt 193: the three small chasing arrows were unreadable at 16 px and made the bin look heavier than its neighbours)
export function RecycleBinIcon(): JSX.Element {
  return (
    <Icon>
      <path d="M2.2 3.5h11.6M6.1 3.5V2.1h3.8v1.4M3.3 3.5l.85 9.8c.05.5.45.9.95.9h5.8c.5 0 .9-.4.95-.9l.85-9.8" />
      <path d="M9.82 8.25A2.1 2.1 0 1 1 7.64 7.23M6.52 8.35L7.64 7.23L6.2 6.57" />
    </Icon>
  )
}

export function ClipboardIcon(): JSX.Element {
  return (
    <Icon>
      <rect x="3.2" y="2.8" width="9.6" height="11.2" rx="1.3" />
      <path d="M6 2.8V2h4v.8M5.6 7h4.8M5.6 9.5h4.8M5.6 12h3" />
    </Icon>
  )
}

// Prompt 195 (UI-41): Undo and Redo as curved arrows (a turn with its head at the left / right), at the same size and stroke as the others
export function UndoIcon(): JSX.Element {
  return (
    <Icon>
      <path d="M5 6h5.4a3.2 3.2 0 0 1 0 6.4H6.6" />
      <path d="M7.6 3.9L5 6l2.6 2.1" />
    </Icon>
  )
}

export function RedoIcon(): JSX.Element {
  return (
    <Icon>
      <path d="M11 6H5.6a3.2 3.2 0 0 0 0 6.4h3.8" />
      <path d="M8.4 3.9L11 6l-2.6 2.1" />
    </Icon>
  )
}

// Prompt 203 (UI-43): the Library button's glyph - three upright books on a shelf and one leaning book (an original drawing)
export function LibraryIcon(): JSX.Element {
  return (
    <Icon>
      <path d="M1.8 13.6h12.4" />
      <rect x="2.6" y="3.6" width="2.4" height="10" />
      <rect x="5.6" y="5.6" width="2.4" height="8" />
      <path d="M9.6 13.6V4.2h2.4v9.4" />
      <path d="M12.4 13.6l2.2-9.1" />
    </Icon>
  )
}
