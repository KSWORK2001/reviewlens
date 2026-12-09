// The ReviewLens band above Claude Code's chat box: this branch's change, its last review, and buttons to see the
// change running (Demo), review it, and review the pull requests waiting for you.
import type { EngineInterface, Register } from 'claude-code'

import type { Band } from '../types'

// $.state, not the atom helpers: Claude Code 2.1.271 refuses a module that hands $ to an imported function.
const BAND = { plugin: 'reviewlens', key: 'band' } as const
// The desktop app's Browser pane: it runs a .claude/launch.json configuration and shows it beside the chat.
const PREVIEW = 'mcp__Claude_Browser__preview_start'
const READY = { yes: 'ready to merge', with_fixes: 'ready with fixes', no: 'not ready' }
const checkedKey = (root: string) => `checked:${root}`

// shortcut: refreshed at session start, after each turn and on Demo, so edits made outside Claude show after the next turn; add a $.clock.every if that's too late.
async function refresh($: EngineInterface): Promise<Band | null> {
  const out = await $.process.run(['node', `${$.plugin.root}/src/local.js`, 'status'])
  if (out.exitCode !== 0) return null
  const status = JSON.parse(out.stdout) as Omit<Band, 'isChecked'>
  const canDemo = (await $.tool.list()).some(t => t.name === PREVIEW)
  const isChecked = status.root !== undefined && (await $.store.get(checkedKey(status.root))) === status.fingerprint
  const next: Band = { ...status, demos: canDemo ? status.demos : [], isChecked }
  await $.state.set(BAND, next)
  return next
}

// Straight to the Browser pane, with no model turn; where the app refuses the call, Claude starts it instead.
async function demo($: EngineInterface, name: string) {
  const started = await $.tool.call({ tool: PREVIEW, name }).catch(() => undefined)
  if (started === undefined || started.deny !== undefined || started.isError) {
    await $.prompt.submit({ text: `Start the "${name}" demo from .claude/launch.json in the Browser pane, so I can check the change myself.` })
  }
  // Seen as of now: the next change to the code makes it unchecked again.
  const now = await refresh($)
  if (now?.root !== undefined && now.fingerprint !== undefined) {
    await $.store.set(checkedKey(now.root), now.fingerprint)
    await $.state.set(BAND, { ...now, isChecked: true })
  }
}

const review = ($: EngineInterface, args = '') => $.command.run({ command: 'reviewlens:reviewlens', args })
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
    const toFix = b.review ? b.review.issues.critical + b.review.issues.important : 0

    return (
      <Box flexDirection="row" alignItems="center" gap={2} width={width}>
        <Text bold>ReviewLens</Text>
        {b.branch !== undefined && (
          <Text dimColor>
            {b.branch} · {hasChange ? `${b.files} ${b.files === 1 ? 'file' : 'files'} +${b.additions} −${b.deletions}` : 'no changes'}
          </Text>
        )}
        {b.review !== null && (
          <Text dimColor={!b.review.isCurrent}>
            Review: {READY[b.review.ready]}
            {toFix > 0 ? `, ${toFix} to fix` : ''}
            {b.review.isCurrent ? '' : ' (code changed since)'}
          </Text>
        )}
        {hasChange && b.demos.length > 0 && (
          <Text color={b.isChecked ? 'success' : 'warning'}>{b.isChecked ? '✓ Seen running' : 'Not seen running yet'}</Text>
        )}
        <Box flexGrow={1} />
        {b.demos.map(name => (
          <Button
            key={`demo:${name}`}
            label={b.demos.length === 1 ? 'Demo' : `Demo ${name}`}
            variant={hasChange && !b.isChecked ? 'primary' : 'secondary'}
            onPress={() => quiet(demo($, name))}
          />
        ))}
        {hasChange && <Button key="review" plain label="Review" onPress={() => quiet(review($))} />}
        <Button key="requested" plain label="Requested" onPress={() => quiet(review($, 'requested'))} />
      </Box>
    )
  })
}
