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

test('Demo starts the launch configuration in the Browser pane and marks the change seen', async ($, on) => {
  world(on, [PREVIEW])
  const started: unknown[] = []
  on('tool.call', (_, e) => {
    started.push(e)
    return { result: {} }
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /topic/ }))?.text).toBe('topic · 2 files +10 −3')
    expect((await ui.find({ type: 'Text', text: /Review:/ }))?.text).toBe('Review: ready with fixes, 1 to fix')
    expect(await ui.find({ type: 'Text', text: 'Not seen running yet' })).toBeDefined()
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'demo:web' })
  expect(started).toEqual([expect.objectContaining({ tool: PREVIEW, name: 'web' })])
  expect(await ui.find({ type: 'Text', text: '✓ Seen running' })).toBeDefined()
  await ui.unmount()
})

test('where the app refuses the call, Demo asks Claude to start it', async ($, on) => {
  world(on, [PREVIEW])
  const asked: string[] = []
  on('tool.call', () => ({ deny: 'not here' }))
  on('prompt.submit', (_, e) => {
    asked.push(e.text)
    return { text: e.text }
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'demo:web' })
  expect(asked).toEqual(['Start the "web" demo from .claude/launch.json in the Browser pane, so I can check the change myself.'])
  await ui.unmount()
})

test('without the Browser pane there is no Demo, and a changed review says so', async ($, on) => {
  world(on, [], { ...STATUS, review: { ...STATUS.review, isCurrent: false } })
  const ran: string[] = []
  on('command.run', (_, e) => {
    ran.push(`${e.command} ${e.args ?? ''}`.trim())
    return { text: '' }
  })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ key: 'demo:web' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Seen running|Not seen/ })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /Review:/ }))?.text).toBe('Review: ready with fixes, 1 to fix (code changed since)')
  await ui.press({ key: 'review' })
  await ui.press({ key: 'requested' })
  expect(ran).toEqual(['reviewlens:reviewlens', 'reviewlens:reviewlens requested'])
  await ui.unmount()
})
