// What the band above Claude Code's chat box shows: `node src/local.js status`, plus whether you've seen it running.
export type Band = {
  // Absent outside a git repository.
  root?: string
  branch?: string
  files?: number
  additions?: number
  deletions?: number
  fingerprint?: string
  // This folder's last local review, and whether the code is still what it reviewed.
  review: {
    ready: 'yes' | 'with_fixes' | 'no'
    issues: { critical: number; important: number; minor: number }
    isCurrent: boolean
  } | null
  // .claude/launch.json's configurations, when the desktop app's Browser pane can start them.
  demos: string[]
  // Run it was pressed since the code last changed.
  isChecked: boolean
  // GitHub's checks on the latest commit pushed, or how many commits aren't pushed yet; absent or null: nothing to say.
  ci?: { state: 'passed' | 'running'; total: number } | { state: 'failing'; failing: number; total: number } | { state: 'unpushed'; unpushed: number } | null
  // The branches checked out beside this one for comparing.
  comparing?: string[]
}

declare module 'claude-code' {
  interface PluginState {
    reviewlens: { band: Band | null }
  }
}
