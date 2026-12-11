export type Level = 'ok' | 'warm' | 'hot'

export type Pace = {
  kind: string
  label: string
  percentUsed: number
  /** Share of the window already gone, 0 to 100. */
  percentElapsed: number
  /** percentUsed / percentElapsed: 1 is exactly on pace. */
  ratio: number
  level: Level
  msToReset: number
  /** At the current rate, how long until 100%; null when it won't happen before reset. */
  msToEmpty: number | null
}

/** How much of one window this chat has used, carried across a window reset. */
export type ChatSpend = { prev: number; spent: number }

declare module 'claude-code' {
  interface PluginState {
    'usage-pace': {
      paces: Pace[]
      chat: Record<string, ChatSpend>
      lastLevels: Record<string, Level>
      isHidden: boolean
    }
  }
}
