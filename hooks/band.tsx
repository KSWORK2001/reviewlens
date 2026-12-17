// The ReviewLens band above Claude Code's chat box: a checklist for this branch's change whose open steps are the
// buttons (run it, review it), what the review left to fix by severity, a Demo of what the repository shipped lately,
// Compare with another branch, then GitHub's CI result, the lines the change touches, and the pull requests waiting
// for your review.
import type { Color, EngineInterface, Register } from 'claude-code'

import type { Band } from '../types'

// $.state, not the atom helpers: Claude Code 2.1.271 refuses a module that hands $ to an imported function.
const BAND = { plugin: 'reviewlens', key: 'band' } as const
// The desktop app's Browser pane: it runs a .claude/launch.json configuration and shows it beside the chat.
const PREVIEW = 'mcp__Claude_Browser__preview_start'
const checkedKey = (root: string) => `checked:${root}`
// While CI runs, the band asks again this often, so the result shows without waiting for a turn.
const CI_POLL = 30_000
let poll: { cancel: () => void } | undefined

// shortcut: refreshed at session start, after each turn, on Run it, and every 30 s while CI runs, so edits made outside Claude show after the next turn.
async function refresh($: EngineInterface): Promise<Band | null> {
  const out = await $.process.run(['node', `${$.plugin.root}/src/local.js`, 'status'])
  if (out.exitCode !== 0) return null
  const status = JSON.parse(out.stdout) as Omit<Band, 'isChecked'>
  const canDemo = (await $.tool.list()).some(t => t.name === PREVIEW)
  const isChecked = status.root !== undefined && (await $.store.get(checkedKey(status.root))) === status.fingerprint
  const next: Band = { ...status, demos: canDemo ? status.demos : [], isChecked }
  await $.state.set(BAND, next)
  const isRunning = next.ci?.state === 'running'
  if (isRunning && !poll) poll = $.clock.every(CI_POLL, () => quiet(refresh($)))
  if (!isRunning && poll) {
    poll.cancel()
    poll = undefined
  }
  return next
}

// One configuration goes straight to the Browser pane, with no model turn. With several, or where the app refuses
// the call, Claude starts the one that runs what the change touches. It asks for the project as it is: the word
// "demo" here had Claude stage one, with sample data and a demo account.
async function run($: EngineInterface, names: string[]) {
  const [name] = names
  const started = names.length === 1 ? await $.tool.call({ tool: PREVIEW, name }).catch(() => undefined) : undefined
  if (started === undefined || started.deny !== undefined || started.isError) {
    const which = names.length === 1 ? `the "${name}" configuration` : 'the configuration that runs what this change touches'
    await $.prompt.submit({ text: `Run the project: start ${which} from .claude/launch.json in the Browser pane, as it is, so I can try my change myself. Don't set up sample data or sign in with a demo account.` })
  }
  // Seen as of now: the next change to the code makes it unchecked again.
  const now = await refresh($)
  if (now?.root !== undefined && now.fingerprint !== undefined) {
    await $.store.set(checkedKey(now.root), now.fingerprint)
    await $.state.set(BAND, { ...now, isChecked: true })
  }
}

// The checklist: a glyph and a few words each, colored when it matters. A step you can take is a button (`step`):
// running it, any time, and reviewing it, until there's a review of the code as it is.
type Item = { key: string; text: string; color?: Color; step?: 'run' | 'review' }
function checklist(b: Band): Item[] {
  if (b.root === undefined) return []
  const run: Item[] = b.demos.length === 0 ? []
    : (b.files ?? 0) === 0 ? [{ key: 'run', text: 'Run it', step: 'run' }]
    : [b.isChecked ? { key: 'run', text: '✓ Ran it', color: 'success', step: 'run' } : { key: 'run', text: '○ Run it', step: 'run' }]
  if ((b.files ?? 0) === 0) return [{ key: 'none', text: 'No changes' }, ...run]
  const r = b.review
  if (!r) return [...run, { key: 'review', text: '○ Review', step: 'review' }]
  if (!r.isCurrent) return [...run, { key: 'review', text: '↻ Review again', color: 'warning', step: 'review' }]
  // Each severity in its own color: must fix red, should fix yellow, nits green.
  const { critical, important, minor } = r.issues
  const counts: Item[] = [
    critical > 0 && { key: 'critical', text: `${critical} must fix`, color: 'error' as const },
    important > 0 && { key: 'important', text: `${important} should fix`, color: 'warning' as const },
    minor > 0 && { key: 'minor', text: `${minor} ${minor === 1 ? 'nit' : 'nits'}`, color: 'success' as const },
  ].filter(i => i !== false)
  const verdict: Item[] = critical + important > 0 ? []
    : r.ready === 'no' ? [{ key: 'verdict', text: 'Not ready to merge', color: 'error' }]
    : [{ key: 'verdict', text: '✓ Ready to merge', color: 'success' }]
  return [...run, { key: 'reviewed', text: '✓ Reviewed', color: 'success' }, ...verdict, ...counts]
}

const n = (x = 0) => String(x).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const review = ($: EngineInterface, args = '') => $.command.run({ command: 'reviewlens:reviewlens', args })
// A failing check is usually what you'd ask Claude about next, so pressing it does.
const FIX_CI = "CI is failing on this branch's latest pushed commit. Look at the failing checks with gh, tell me what broke, and suggest a fix."

// GitHub's CI result: green, red (a button that asks Claude why), yellow while it runs, dim when there's nothing pushed to check.
function ciItem(ci: Band['ci']): { text: string; color?: Color; isFix?: true } | null {
  if (!ci) return null
  if (ci.state === 'passed') return { text: '✓ CI passed', color: 'success' }
  if (ci.state === 'running') return { text: '● CI running', color: 'warning' }
  if (ci.state === 'failing') return { text: `✗ CI: ${ci.failing} failing`, color: 'error', isFix: true }
  if (ci.state === 'unpushed') return { text: `CI: ${ci.unpushed} ${ci.unpushed === 1 ? 'commit' : 'commits'} not pushed` }
  return null
}
const quiet = (work: Promise<unknown>) => void work.catch(() => undefined) // the band just stays as it was

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    quiet(refresh($))
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    quiet(refresh($))
    return done
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { value: b } = await $.state.get(BAND)
    if (e.props.hasSurvey || !b) return next(e)

    const { Box, Text, Button } = $.ui.resolve(e)
    // bodyColumns counts terminal cells; a graphical surface draws Buttons wider than their cells.
    const width = e.surface === 'terminal' ? e.props.bodyColumns : undefined
    const hasChange = (b.files ?? 0) > 0
    // The next step is drawn at full strength and the rest dim; all of them dim while Claude works.
    const step = !hasChange ? 'prs' : b.demos.length > 0 && !b.isChecked ? 'run' : !b.review?.isCurrent ? 'review' : undefined
    const isDim = (s: string) => e.props.isWorking || step !== s

    const press = { run: () => quiet(run($, b.demos)), review: () => quiet(review($)) }
    const ci = ciItem(b.ci)
    const isComparing = (b.comparing ?? []).length > 0

    return (
      <Box flexDirection="row" alignItems="center" gap={3} width={width}>
        {checklist(b).map(i =>
          i.step === undefined ? (
            <Text key={i.key} color={i.color} dimColor={i.color === undefined} wrap="truncate-end">{i.text}</Text>
          ) : (
            <Button key={i.key} plain dimColor={isDim(i.step)} onPress={press[i.step]}>
              <Text color={i.color} wrap="truncate-end">{i.text}</Text>
            </Button>
          ),
        )}
        {b.root !== undefined && <Button key="demo" plain dimColor label="Demo" onPress={() => quiet(review($, 'demo'))} />}
        {b.root !== undefined && (
          <Button key="compare" plain dimColor={!isComparing || e.props.isWorking} label={isComparing ? 'Stop comparing' : 'Compare'} onPress={() => quiet(review($, isComparing ? 'compare --stop' : 'compare'))} />
        )}
        {/* The room between the buttons, holding CI and the line counts at its right end. It's what gives way on a
            narrow band, its Texts cut short at the end, so the band stays one line: no empty spacer of its own, which
            cost a second gap, and no Text that can break onto a second line. */}
        <Box flexGrow={1} flexShrink={1} minWidth={0} flexDirection="row" alignItems="center" justifyContent="flex-end" gap={3}>
          {ci && !ci.isFix && <Text color={ci.color} dimColor={ci.color === undefined} wrap="truncate-end">{ci.text}</Text>}
          {ci?.isFix && (
            <Button key="ci" plain dimColor={e.props.isWorking} onPress={() => quiet($.prompt.submit({ text: FIX_CI }))}>
              <Text color={ci.color} wrap="truncate-end">{ci.text}</Text>
            </Button>
          )}
          {hasChange && (
            <Text tabular wrap="truncate-end">
              <Text color="success">+{n(b.additions)}</Text> <Text color="error">−{n(b.deletions)}</Text>
            </Text>
          )}
        </Box>
        <Button key="requested" plain dimColor={isDim('prs')} label="PRs to review" onPress={() => quiet(review($, 'requested'))} />
      </Box>
    )
  })
}
