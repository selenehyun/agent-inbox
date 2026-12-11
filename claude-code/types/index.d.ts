export type InboxSource = 'user' | 'claude'

export type InboxItem = {
  id: string
  text: string
  /** One line standing for a long text in the list. */
  summary?: string
  source: InboxSource
  at: number
  /** When Claude was first shown it; absent while it is new. */
  offeredAt?: number
  /** Why Claude left it in the inbox the last time it looked. */
  keptReason?: string
  /** Images pasted with it, saved as files for Claude to Read. */
  images?: string[]
  /** "+! ": shown first, to the person and to Claude. */
  isUrgent?: boolean
  /** A memo the person keeps: never handed to Claude. */
  isPinned?: boolean
  /** "+@12:00 ": not handed to Claude before this time. */
  notBefore?: number
  /** Left to wait on work in progress: handed over again when it ends. */
  isRetry?: boolean
  /** Claude's own optional idea: held until the person approves it. */
  isProposal?: boolean
  /** In the suggestion box as something Claude noticed, not an idea of its own. */
  isFinding?: boolean
  /** The person's request that Claude moved here for later. */
  viaClaude?: boolean
  /** The pinned note the last session left. */
  isSessionNote?: boolean
  /** When Claude took it: in progress until inbox_done, returned if the turn is cut short. */
  takenAt?: number
  /** Another item's id: not handed over while that item is still in the inbox. */
  afterId?: string
}

export type InboxMode = 'auto' | 'manual'

export type InboxView = 'side' | 'bottom'

export type InboxTab = 'open' | 'finds' | 'done'

/** What the draft would queue if sent now. */
export type DraftPreview = { count: number; urgent: number; pinned: number; times: string[] }

/** New suggestions flashing on the band until a time. */
export type FindAlert = { ids: string[]; until: number; isLit: boolean }

/** Taken by Claude and handled: kept to look back on. */
export type DoneItem = { text: string; source: InboxSource; doneAt: number; note?: string }

declare module 'claude-code' {
  interface PluginState {
    'idea-inbox': {
      items: Shaped<InboxItem[]>
      mode: InboxMode
      view: InboxView
      examples: string[]
      isSuggesting: boolean
      tab: InboxTab
      /** The one item the pane shows whole. */
      selected: string | null
      isHelpOpen: boolean
      isMemosOpen: boolean
      now: number
      alert: FindAlert | null
      draft: DraftPreview | null
      waitingOn: number
      leftover: string[] | null
      isResumeShown: boolean
      /** The item being edited in the prompt box; its next "+ " message rewrites it. */
      editing: string | null
    }
  }
}
