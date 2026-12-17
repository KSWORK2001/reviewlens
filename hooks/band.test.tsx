import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PREVIEW = 'mcp__Claude_Browser__preview_start'
const BAND = {
  plugin: 'reviewlens',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const
const STATUS = {
  root: '/repo',
  branch: 'topic',
  files: 2,
  additions: 10,
  deletions: 3,
  fingerprint: 'abc',
  review: { ready: 'with_fixes', issues: { critical: 0, important: 1, minor: 2 }, isCurrent: true },
  demos: ['web'],
}

// What the engine answers beneath the band: `local.js status`, and the tools the session has.
function world(on: On, tools: string[], status: object = STATUS) {
  mock.store(on)
  on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify(status), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('tool.list', () => ({ value: tools.map(name => ({ name, description: '', mcp: true })) }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
}

// Which buttons are drawn at full strength: the band's next step.
async function lit(ui: { findAll: (q: { type: string }) => Promise<{ key: string | undefined; props: Record<string, unknown> }[]> }) {
  return (await ui.findAll({ type: 'Button' })).filter(b => !b.props.dimColor).map(b => b.key)
}

// The checklist as read left to right, the line counts left out.
async function shown(ui: { findAll: (q: { type: string }) => Promise<{ text: string }[]> }) {
  return (await ui.findAll({ type: 'Text' })).map(t => t.text).filter(t => !/^[+−]/.test(t))
}

test('the checklist shows what is left, and Run it starts the launch configuration in the Browser pane', async ($, on) => {
  world(on, [PREVIEW])
  const started: unknown[] = []
  on('tool.call', (_, e) => {
    started.push(e)
    return { result: {} }
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await shown(ui)).toEqual(['○ Run it', '✓ Reviewed', '1 should fix', '2 nits'])
    expect((await ui.findAll({ type: 'Text', text: /[+−]/ })).map(t => [t.text, t.props.color])).toEqual([['+10 −3', undefined], ['+10', 'success'], ['−3', 'error']])
    expect(await ui.find({ key: 'review' })).toBeUndefined()
    expect(await lit(ui)).toEqual(['run'])
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'run' })
  expect(started).toEqual([expect.objectContaining({ tool: PREVIEW, name: 'web' })])
  expect(await ui.find({ type: 'Text', text: '✓ Ran it' })).toBeDefined()
  expect(await lit(ui)).toEqual([])
  await ui.unmount()
})

test('where the app refuses the call, or there are several demos, Run it asks Claude to start one', async ($, on) => {
  world(on, [PREVIEW], { ...STATUS, demos: ['web', 'api'] })
  const asked: string[] = []
  const started: unknown[] = []
  on('tool.call', (_, e) => {
    started.push(e)
    return { deny: 'not here' }
  })
  on('prompt.submit', (_, e) => {
    asked.push(e.text)
    return { text: e.text }
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.findAll({ type: 'Button', text: /Run/ })).toHaveLength(1)
  await ui.press({ key: 'run' })
  expect(started).toEqual([])
  expect(asked).toEqual(["Run the project: start the configuration that runs what this change touches from .claude/launch.json in the Browser pane, as it is, so I can try my change myself. Don't set up sample data or sign in with a demo account."])
  expect(asked[0]).not.toMatch(/\bdemo\b(?! account)/)
  await ui.unmount()
})

test('without the Browser pane there is no Run it, and an out-of-date review makes Review again the next step', async ($, on) => {
  world(on, [], { ...STATUS, review: { ...STATUS.review, isCurrent: false } })
  const ran: string[] = []
  on('command.run', (_, e) => {
    ran.push(`${e.command} ${e.args ?? ''}`.trim())
    return { text: '' }
  })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ key: 'run' })).toBeUndefined()
  expect(await shown(ui)).toEqual(['↻ Review again'])
  expect(await lit(ui)).toEqual(['review'])
  await ui.press({ key: 'review' })
  await ui.press({ key: 'requested' })
  expect(ran).toEqual(['reviewlens:reviewlens', 'reviewlens:reviewlens requested'])
  await ui.unmount()
})

test('with no changes the band offers only the pull requests waiting for you, and dims it all while Claude works', async ($, on) => {
  world(on, [], { ...STATUS, files: 0, review: null })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'No changes' })).toBeDefined()
  expect(await ui.find({ key: 'review' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /[+−]/ })).toBeUndefined()
  expect(await lit(ui)).toEqual(['requested'])
  await ui.unmount()

  const busy = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })
  expect(await lit(busy)).toEqual([])
  await busy.unmount()
})

test('must fix is red, should fix yellow and nits green', async ($, on) => {
  world(on, [], { ...STATUS, review: { ready: 'no', issues: { critical: 1, important: 2, minor: 1 }, isCurrent: true } })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const colors = async () => Object.fromEntries((await ui.findAll({ type: 'Text', text: /fix|nit|Reviewed/ })).map(t => [t.text, t.props.color]))
  expect(await colors()).toEqual({ '✓ Reviewed': 'success', '1 must fix': 'error', '2 should fix': 'warning', '1 nit': 'success' })
  await ui.unmount()
})

test('a review with only nits says ready to merge', async ($, on) => {
  world(on, [], { ...STATUS, review: { ready: 'yes', issues: { critical: 0, important: 0, minor: 3 }, isCurrent: true } })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await shown(ui)).toEqual(['✓ Reviewed', '✓ Ready to merge', '3 nits'])
  await ui.unmount()
})

test('an unreviewed change has a Review step to press, which reviews it', async ($, on) => {
  world(on, [], { ...STATUS, review: null })
  const ran: string[] = []
  on('command.run', (_, e) => {
    ran.push(`${e.command} ${e.args ?? ''}`.trim())
    return { text: '' }
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await shown(ui)).toEqual(['○ Review'])
  expect(await lit(ui)).toEqual(['review'])
  await ui.press({ key: 'review' })
  expect(ran).toEqual(['reviewlens:reviewlens'])
  await ui.unmount()
})

test('Demo asks ReviewLens for a demo of what the repository shipped, with or without a change of your own', async ($, on) => {
  world(on, [], { ...STATUS, files: 0, review: null })
  const ran: string[] = []
  on('command.run', (_, e) => {
    ran.push(`${e.command} ${e.args ?? ''}`.trim())
    return { text: '' }
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ key: 'demo' }))?.props.dimColor).toBe(true)
  await ui.press({ key: 'demo' })
  expect(ran).toEqual(['reviewlens:reviewlens demo'])
  await ui.unmount()
})

test('outside a repository there is no Demo, only PRs to review', async ($, on) => {
  world(on, [], { review: null, demos: [] })
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/tmp', surface: 'desktop', isInteractive: true })
  // With no repository there's no store read to wait on, so let the band's status land before looking.
  await clock.settle()
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['requested'])
  await ui.unmount()
})

test('a failing CI is red, and pressing it asks Claude what broke', async ($, on) => {
  world(on, [], { ...STATUS, ci: { state: 'failing', failing: 2, total: 5 } })
  const asked: string[] = []
  on('prompt.submit', (_, e) => {
    asked.push(e.text)
    return { text: e.text }
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: '✗ CI: 2 failing' }))?.props.color).toBe('error')
  await ui.press({ key: 'ci' })
  expect(asked).toEqual(["CI is failing on this branch's latest pushed commit. Look at the failing checks with gh, tell me what broke, and suggest a fix."])
  await ui.unmount()
})

for (const [ci, text, color] of [
  [{ state: 'passed', total: 3 }, '✓ CI passed', 'success'],
  [{ state: 'running', total: 3 }, '● CI running', 'warning'],
  [{ state: 'unpushed', unpushed: 1 }, 'CI: 1 commit not pushed', undefined],
] as const) {
  test(`CI ${ci.state} reads "${text}"`, async ($, on) => {
    world(on, [], { ...STATUS, ci })
    await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const found = await ui.find({ type: 'Text', text })
    expect(found).toBeDefined()
    expect(found?.props.color).toBe(color)
    expect(await ui.find({ key: 'ci' })).toBeUndefined()
    await ui.unmount()
  })
}

test('while CI runs the band asks again every 30 seconds, and stops once it is done', async ($, on) => {
  let ci: object = { state: 'running', total: 2 }
  let asked = 0
  mock.store(on)
  on('process.run', () => {
    asked++
    return { value: { exitCode: 0, stdout: JSON.stringify({ ...STATUS, ci }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.list', () => ({ value: [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await clock.settle()
  expect(asked).toBe(1)
  await clock.advance(30_000)
  expect(asked).toBe(2)
  ci = { state: 'passed', total: 2 }
  await clock.advance(30_000)
  expect(asked).toBe(3)
  await clock.advance(90_000)
  expect(asked).toBe(3)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '✓ CI passed' })).toBeDefined()
  await ui.unmount()
})

test('Compare asks ReviewLens to compare with another branch, and becomes Stop comparing while one is checked out', async ($, on) => {
  world(on, [], { ...STATUS, comparing: ['main'] })
  const ran: string[] = []
  on('command.run', (_, e) => {
    ran.push(`${e.command} ${e.args ?? ''}`.trim())
    return { text: '' }
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ key: 'compare' }))?.props.label).toBe('Stop comparing')
  await ui.press({ key: 'compare' })
  expect(ran).toEqual(['reviewlens:reviewlens compare --stop'])
  await ui.unmount()
})

test('Compare, when nothing is checked out, starts one', async ($, on) => {
  world(on, [])
  const ran: string[] = []
  on('command.run', (_, e) => {
    ran.push(`${e.command} ${e.args ?? ''}`.trim())
    return { text: '' }
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ key: 'compare' }))?.props.label).toBe('Compare')
  await ui.press({ key: 'compare' })
  expect(ran).toEqual(['reviewlens:reviewlens compare'])
  await ui.unmount()
})

// Every Text not inside another, with what it reads and how a line too long for it ends.
function lines(node: unknown, out: [string, unknown][] = []): [string, unknown][] {
  if (typeof node !== 'object' || node === null) return out
  const el = node as { type?: string; props?: Record<string, unknown>; children?: unknown[] }
  if (el.type === 'Text') {
    const text = (function read(n: unknown): string {
      if (typeof n === 'string') return n
      return ((n as { children?: unknown[] }).children ?? []).map(read).join('')
    })(el)
    out.push([text, el.props?.wrap])
    return out
  }
  for (const child of el.children ?? []) lines(child, out)
  return out
}

for (const [state, status] of [
  ['unreviewed, with CI failing', { ...STATUS, additions: 4726, deletions: 1317, review: null, ci: { state: 'failing', failing: 2, total: 5 } }],
  ['reviewed, with commits not pushed', { ...STATUS, additions: 4726, deletions: 1317, ci: { state: 'unpushed', unpushed: 3 } }],
] as const) {
  test(`a narrow band stays one line (${state}): no Text can break onto a second, and the room before PRs to review gives way`, async ($, on) => {
    world(on, [PREVIEW], status)
    await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, bodyColumns: 40 } })
      const drawn = lines(await ui.drawn())
      expect(drawn.map(([text]) => text)).toContain('+4,726 −1,317')
      expect(drawn.filter(([, wrap]) => wrap !== 'truncate-end')).toEqual([])
      const boxes = await ui.findAll({ type: 'Box' })
      expect(boxes.filter(b => b.children.length === 0)).toEqual([])
      expect(boxes.filter(b => b.props.flexGrow === 1).map(b => [b.props.flexShrink, b.props.minWidth])).toEqual([[1, 0]])
      await ui.unmount()
    }
  })
}
