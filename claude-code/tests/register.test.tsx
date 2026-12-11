import { expect, mock, test } from 'claude-code/testing'
import type { AgentInfo, On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

const PERSON = { kind: 'composer' } as const
const PRESENTATION = { isFullscreen: false, columns: 80 } as const

// Stands in for the engine beneath the mod, and records the prompts that
// reach the bottom (what the model would read), the panes opened and closed,
// and, given `box`, the prompt box the engine leaves a dropped prompt in.
// NOTE: The kit raises prompt.edit and prompt.change like any event, but its
// typed `prompt` noun leaves them out; this names the two calls the tests use.
type PromptBoxEvents = {
  edit: (e: {
    origin: { kind: 'composer' }
    text: string
    cursor: number
    start: number
    end: number
    inputText: string
  }) => Promise<{ text: string; cursor: number; decorations?: { start: number; end: number }[] }>
  change: (e: { text: string; cursor: number; origin: { kind: 'clear' } }) => Promise<unknown>
}

function promptBox($: Engine): PromptBoxEvents {
  return $.prompt as unknown as PromptBoxEvents
}

// The engine of the running test, for settle().
let engine: Engine
let taskSeq = 0
let engineClock: { advance: (ms: number) => Promise<void> }
const logs: string[] = []

type Boot = {
  store?: Record<string, unknown>
  box?: string
  ideas?: string
  summary?: string
  said?: string[]
  projectDir?: string
  agents?: string[]
}

async function start(
  $: Engine,
  on: On,
  { store, box: initial = '', ideas = '[]', summary = '', said = ['인박스 패널을 다듬자'], projectDir, agents = [] }: Boot = {},
) {
  engine = $
  const reached: string[] = []
  const calls: string[] = []
  logs.length = 0
  const panes: string[] = []
  const box = { text: initial, fills: [] as string[] }
  mock.store(on, store)
  const clock = mock.clock(on, { now: 1_000 })
  engineClock = clock
  on('tool.register', () => ({ value: { tool: 'mcp__idea-inbox__inbox_add' } }))
  on('command.register', () => ({ value: { command: 'inbox' } }))
  on('ui.open', (_, e) => {
    panes.push(`open ${e.id}`)

    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    panes.push(`close ${e.id}`)

    return { value: undefined }
  })
  on('prompt.read', () => ({ value: { text: box.text, cursor: box.text.length } }))
  on('prompt.fill', (_, e) => {
    box.fills.push(e.text)
    box.text = e.text

    return { isFilled: true }
  })
  on('session.messages', (_, e) => {
    // NOTE: The running engine refuses `{ last }`; so does this stand-in.
    if (e !== undefined && 'last' in e) throw new Error('$.session.messages takes { agentId, as } or nothing')

    return {
    value: said.map((text, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', text, toolUses: [] })),
    }
  })
  on('model.complete', (_, e) => {
    calls.push(typeof e.prompt === 'string' ? e.prompt : '')

    return {
      value: {
        isAnswered: true,
        text: String(e.prompt).includes('<item>') ? summary : ideas,
        usage: { input_tokens: 1200, output_tokens: 60, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', (_, e) => {
    logs.push(String(e.text))

    return { value: undefined }
  })
  on('prompt.edit', (_, e) => {
    const text = e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end)

    return { text, cursor: e.start + e.inputText.length }
  })
  on('prompt.change', (_, e) => ({ text: e.text, cursor: e.cursor, origin: e.origin }))
  on('process.hookEnv', () => ({
    value: (projectDir === undefined ? {} : { CLAUDE_PROJECT_DIR: projectDir }) as Record<string, string>,
  }))
  on('classic.Stop', () => ({}))
  // NOTE: Only `status` matters to the mod; the rest of AgentInfo is left out.
  on('agent.list', () => ({
    value: agents.map((status, i) => ({ id: `a${i}`, description: 'review', type: 'general', status })) as unknown as AgentInfo[],
  }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: {}, text: `Command running in background with ID: b${(taskSeq += 1)}` }))
  on('tool.call', { tool: 'TodoWrite' }, () => ({ result: {} }))
  on('tool.call', { tool: 'TaskCreate' }, () => ({ result: {}, text: `Task #${(taskSeq += 1)} created successfully` }))
  on('tool.call', { tool: 'TaskUpdate' }, () => ({ result: {} }))
  on('session.end', () => ({ sessionId: 's1' }))
  // NOTE: Only the engine may answer a swap's `{ id }`; the kit has `{ skip }`.
  on('session.load', () => ({ skip: 'test' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => {
    reached.push(e.text)

    return { text: e.text }
  })
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })

  return { reached, panes, box, clock, calls }
}

async function boot($: Engine, on: On, store?: Record<string, unknown>) {
  return (await start($, on, { store })).reached
}

function type($: Engine, text: string) {
  return $.prompt.submit({ text, origin: PERSON, wait: false })
}

async function list($: Engine): Promise<string> {
  const { text } = await $.command.run({
    command: 'inbox',
    args: '',
    origin: PERSON,
    presentation: PRESENTATION,
  })

  return text ?? ''
}

// Ends a turn the way the engine does, and lets the short wait before the
// hand-off pass.
async function finish($: Engine, answer = 'Done.', extra: Record<string, unknown> = {}) {
  const ended = await $.turn.complete({
    answer,
    durationMs: 10,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
    ...extra,
  } as Parameters<Engine['turn']['complete']>[0])
  await engineClock.advance(100)

  return ended
}

// Lets work the mod started unawaited (a hand-off, a model call) finish:
// each round trip through the engine lets it take a step.
async function settle() {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve()
    await list(engine)
  }
}

test('"+ text" is kept, never reaches the model', async ($, on) => {
  const reached = await boot($, on)

  const kept = await type($, '+ 에러 토스트도 i18n')
  const plain = await type($, '일반 메시지')

  expect(kept.drop).toMatch(/Inbox/)
  expect(plain.drop).toBeUndefined()
  expect(reached).toEqual(['일반 메시지'])
  expect(await list($)).toMatch(/1건[\s\S]*\[사용자\] 에러 토스트도 i18n/)
})

test("Claude's inbox_add queues without a permission prompt", async ($, on) => {
  await boot($, on)

  const ran = await $.tool.call({
    tool: 'mcp__idea-inbox__inbox_add',
    text: '빈 상태 UI 테스트 누락',
  })

  expect(ran.deny).toBeUndefined()
  expect(await list($)).toMatch(/\[Claude\] 빈 상태 UI 테스트 누락/)
})

test('a finished turn shows the inbox; Claude takes only what it handles now', async ($, on) => {
  const reached = await boot($, on)
  await type($, '+ 아이디어 A')
  await $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text: '후속 B' })

  await finish($)
  await settle()

  expect(reached).toHaveLength(1)
  const shown = reached[0] ?? ''
  expect(shown).toMatch(/^\[Inbox\]/)
  expect(shown).toMatch(/^\[Inbox\] 새 항목 2건\. mcp__idea-inbox__inbox_take 설명대로 처리하세요\.\n/)
  expect(shown).toMatch(/`[^`]+` \(사용자\) 아이디어 A/)
  expect(shown).toMatch(/`[^`]+` \(Claude\) 후속 B/)
  expect(shown.split('\n')).toHaveLength(3)
  expect(await list($)).toMatch(/2건/)

  const id = /`([^`]+)` \(사용자\) 아이디어 A/.exec(shown)?.[1] ?? ''
  const took = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', ids: [id] })
  expect(took.deny).toBeUndefined()
  expect(await list($)).toMatch(/▶ 처리 중 \[사용자\] 아이디어 A/)
  const done = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_done', ids: [id], note: 'A 반영' })
  expect(done.deny).toBeUndefined()
  expect(await list($)).toMatch(/1건[\s\S]*후속 B \(Claude가 확인함\)/)

  const listed = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list' })
  expect(JSON.stringify(listed)).toMatch(/new 0, left 1/)

  // What Claude left is not shown again on its own.
  await finish($)
  await settle()
  expect(reached).toHaveLength(1)
})

test('no hand-back on an interrupted turn, a subagent, a question or manual mode', async ($, on) => {
  const reached = await boot($, on)
  await type($, '+ 아이디어')

  await finish($, 'Stopped.', { reason: 'aborted', isAborted: true })
  await finish($, 'Sub done.', { agentId: 'agent-1' })
  await finish($, '어느 쪽으로 할까요?')
  await $.command.run({ command: 'inbox', args: 'manual', origin: PERSON, presentation: PRESENTATION })
  await finish($)
  await settle()

  expect(reached).toEqual([])
  expect(await list($)).toMatch(/1건 · ○ 내가 넘길 때만/)
})

test('hand-offs follow one another with no cap', async ($, on) => {
  const reached = await boot($, on)

  for (let i = 1; i <= 5; i += 1) {
    await type($, `+ 아이디어 ${i}`)
    await finish($)
    await settle()
  }

  expect(reached).toHaveLength(5)
  expect(reached[4]).toMatch(/아이디어 5/)
})

test('the inbox survives a new session in the same directory', async ($, on) => {
  await boot($, on, {
    'items:/proj': [{ id: 'a', text: '이전 세션 아이디어', source: 'user', at: 1 }],
  })

  expect(await list($)).toMatch(/1건[\s\S]*이전 세션 아이디어/)
})

const BAND = {
  plugin: 'idea-inbox',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: true,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const PANE = {
  plugin: 'idea-inbox',
  component: 'Pane',
  requestId: 'idea-inbox',
  props: {
    title: 'Inbox',
    isFocused: false,
    bodyColumns: 50,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

test('an empty inbox: the band is a bare indicator, the pane explains how to use it', async ($, on) => {
  await boot($, on)

  for (const surface of SURFACES) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect(await band.find({ type: 'Text', text: 'Inbox 비어 있음' })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /\+ / })).toBeUndefined()
    await band.unmount()

    const pane = await $.ui.mount({ ...PANE, surface })
    expect(await pane.find({ type: 'Text', text: /^비어 있어요/ })).toBeDefined()
    expect(await pane.find({ key: 'example-0' })).toBeUndefined()
    expect(await pane.find({ key: 'run' })).toBeUndefined()
    await pane.unmount()
  }
})

test('the band and pane show items; the pane deletes and hands back', async ($, on) => {
  const reached = await boot($, on)
  await type($, '+ 아이디어 A')
  await $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text: '후속 B' })

  for (const surface of SURFACES) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect(await band.find({ type: 'Text', text: 'Inbox 2' })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /후속 B/ })).toBeUndefined()
    await band.unmount()
  }

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ type: 'Text', text: '대기 2' })).toBeDefined()
  expect(await pane.find({ type: 'Button', text: /삭제/ })).toBeUndefined()
  const row = await pane.find({ type: 'Button', text: '아이디어 A' })
  await $.ui.press({ plugin: 'idea-inbox', key: row?.key ?? '' })

  const del = await pane.find({ type: 'Button', text: /삭제/ })
  await $.ui.press({ plugin: 'idea-inbox', key: del?.key ?? '' })
  expect(await list($)).toMatch(/1건/)

  await $.ui.press({ plugin: 'idea-inbox', key: 'run' })
  await settle()
  expect(reached).toHaveLength(1)
  await pane.unmount()
})

test('the box is emptied after "+ text" is kept, by default', async ($, on) => {
  const { box, clock } = await start($, on, { box: '+ 아이디어' })

  await type($, '+ 아이디어')
  await clock.advance(400)

  expect(box.fills).toEqual([''])
  expect(box.text).toBe('')
})

test('the box is left alone when it already holds something else', async ($, on) => {
  const { box, clock } = await start($, on, { box: '새로 쓰던 글' })

  await type($, '+ 아이디어')
  await clock.advance(400)

  expect(box.fills).toEqual([])
})

test('the box keeps the message when the setting is off', { options: { clearAfterQueue: false } }, async ($, on) => {
  const { box, clock } = await start($, on, { box: '+ 아이디어' })

  await type($, '+ 아이디어')
  await clock.advance(400)

  expect(box.fills).toEqual([])
  expect(await list($)).toMatch(/1건/)
})

test('"패널 닫기" leaves the indicator, whose "열기" brings the pane back', async ($, on) => {
  const { panes } = await start($, on)
  panes.length = 0
  await type($, '+ 아이디어 A')

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await $.ui.press({ plugin: 'idea-inbox', key: 'close' })
  await pane.unmount()
  expect(panes).toEqual(['close idea-inbox'])

  for (const surface of SURFACES) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect(await band.find({ type: 'Text', text: '아이디어 A' })).toBeUndefined()
    expect(await band.find({ key: 'band-open' })).toBeDefined()
    await band.unmount()
  }

  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await $.ui.press({ plugin: 'idea-inbox', key: 'band-open' })
  expect(panes).toEqual(['close idea-inbox', 'open idea-inbox'])
  expect(await band.find({ key: 'band-open' })).toBeUndefined()
  await $.ui.press({ plugin: 'idea-inbox', key: 'band-close' })
  expect(panes).toEqual(['close idea-inbox', 'open idea-inbox', 'close idea-inbox'])
  await band.unmount()
})


const IDEAS = '```json\n["빈 패널 예시를 1시간마다 새로 고침", "+ inbox_take 결과를 패널에 표시", "", 3]\n```'

test('an empty inbox shows ideas from this conversation; one press puts it in the box', async ($, on) => {
  const { calls, box } = await start($, on, { ideas: IDEAS })
  await settle()
  calls.length = 0

  await finish($)
  await settle()
  expect(calls).toHaveLength(0)

  for (const surface of SURFACES) {
    const pane = await $.ui.mount({ ...PANE, surface })
    expect(await pane.find({ key: 'example-0' })).toBeDefined()
    expect(await pane.find({ key: 'example-1' })).toBeDefined()
    expect(await pane.find({ key: 'example-2' })).toBeUndefined()
    await pane.unmount()
  }

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await $.ui.press({ plugin: 'idea-inbox', key: 'example-1' })
  expect(box.fills).toEqual(['+ inbox_take 결과를 패널에 표시'])
  expect(await pane.find({ key: 'example-1' })).toBeUndefined()
  expect(await pane.find({ key: 'example-0' })).toBeDefined()
  await pane.unmount()
})

test('no idea is made up when the model finds none useful', async ($, on) => {
  await start($, on, { ideas: '[]' })

  await finish($)
  await settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ key: 'example-0' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: /^비어 있어요/ })).toBeDefined()
  await pane.unmount()
})

test('examples are remade once every 3 turns, and never while the pane is closed', async ($, on) => {
  const { calls } = await start($, on, { ideas: IDEAS })
  await settle()
  expect(calls).toHaveLength(1)

  for (let turn = 1; turn <= 3; turn += 1) {
    await finish($)
    await settle()
  }
  expect(calls).toHaveLength(2)

  await $.command.run({ command: 'inbox', args: 'close', origin: PERSON, presentation: PRESENTATION })
  for (let turn = 1; turn <= 4; turn += 1) {
    await finish($)
    await settle()
  }
  expect(calls).toHaveLength(2)
})

test('the example model reads only the newest messages, each cut short', async ($, on) => {
  const long = '가'.repeat(2000)
  const { calls } = await start($, on, { ideas: IDEAS, said: ['첫 요청', long] })
  await settle()

  expect(calls).toHaveLength(1)
  const prompt = calls[0] ?? ''
  expect(prompt).toMatch(/최근 대화:/)
  expect(prompt).toMatch(/사용자: 첫 요청/)
  expect(prompt).toMatch(/Claude: 가{600}…/)
  expect(prompt).not.toMatch(/가{601}/)
  expect(prompt).toMatch(/현재 인박스:\n\(비어 있음\)/)
})

test('examples kept from before are reused on a reload, with no model call', async ($, on) => {
  const { calls } = await start($, on, {
    ideas: IDEAS,
    store: { 'examples:/proj': ['저장해 둔 예시'] },
  })
  await settle()

  expect(calls).toEqual([])
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ key: 'example-0' }))?.props.label).toBe('+ 저장해 둔 예시')
  await pane.unmount()
})

test('with items queued, no example is drawn or asked for', async ($, on) => {
  const { calls } = await start($, on, { ideas: IDEAS, store: { 'items:/proj': [{ id: 'a', text: '대기', source: 'user', at: 1 }], 'examples:/proj': [] } })
  await settle()
  await finish($)
  await settle()

  expect(calls).toHaveLength(0)
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ key: 'example-0' })).toBeUndefined()
  await pane.unmount()
})

test('/inbox shows what example making has used so far', async ($, on) => {
  await start($, on, { ideas: IDEAS })
  await settle()

  expect(await list($)).toMatch(/예시 생성 누적: 1회 · 입력 1200 \/ 출력 60 토큰/)
})

test('the example setting turns the model call off', { options: { suggestExamples: false } }, async ($, on) => {
  const { calls } = await start($, on, { ideas: IDEAS })

  await finish($)
  await settle()

  expect(calls).toEqual([])
})

test('a session start or reload with an empty inbox asks for ideas at once', async ($, on) => {
  const { calls } = await start($, on, { ideas: IDEAS })
  await settle()

  expect(calls).toHaveLength(1)
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ key: 'example-0' })).toBeDefined()
  await pane.unmount()
})

test('the band names the mode only when it is manual', async ($, on) => {
  await boot($, on)

  const auto = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await auto.find({ type: 'Text', text: /자동|수동/ })).toBeUndefined()
  await auto.unmount()

  await $.command.run({ command: 'inbox', args: 'manual', origin: PERSON, presentation: PRESENTATION })
  const manual = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await manual.find({ type: 'Text', text: /수동/ }))?.text).toBe('○ 수동')
  await manual.unmount()
})

test('a message starting with "+ " queues one item per "+ " line', async ($, on) => {
  const reached = await boot($, on)

  const kept = await type($, '+ 토스트 i18n 처리\n  에러 코드별 문구도 같이\n+ 빈 상태 UI 테스트 추가\n\n+ 패널 폭 60열로 제한')

  expect(kept.drop).toMatch(/3건 보관했습니다 \(총 3건 대기\)/)
  expect(reached).toEqual([])
  const listed = await list($)
  expect(listed).toMatch(/3건/)
  expect(listed).toMatch(/1\. \[사용자\] 토스트 i18n 처리\n  에러 코드별 문구도 같이/)
  expect(listed).toMatch(/2\. \[사용자\] 빈 상태 UI 테스트 추가/)
  expect(listed).toMatch(/3\. \[사용자\] 패널 폭 60열로 제한/)
})

test('"+ " lines after an ordinary first line are sent as they are', async ($, on) => {
  const reached = await boot($, on)
  const text = '아래 목록 정리해줘\n+ 하나\n+ 둘'

  const sent = await type($, text)

  expect(sent.drop).toBeUndefined()
  expect(reached).toEqual([text])
  expect(await list($)).toMatch(/0건/)
})

test('a left item keeps its reason, shown only when the person asks', async ($, on) => {
  const reached = await boot($, on)
  await type($, '+ 아이디어 A')
  await finish($)
  await settle()
  const id = /`([^`]+)` \(사용자\)/.exec(reached[0] ?? '')?.[1] ?? ''

  const kept = await $.tool.call({
    tool: 'mcp__idea-inbox__inbox_take',
    ids: [],
    keep: [{ id, reason: '사용자 확인이 필요함' }],
  })
  expect(kept.deny).toBeUndefined()
  expect(await list($)).toMatch(/1건[\s\S]*✴ 사용자 확인이 필요함/)

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ type: 'Text', text: '○' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /사용자 확인이 필요함/ })).toBeUndefined()
  await $.ui.press({ plugin: 'idea-inbox', key: `row-${id}` })
  expect(await pane.find({ type: 'Text', text: /└ 사용자 확인이 필요함/ })).toBeDefined()
  await $.ui.press({ plugin: 'idea-inbox', key: `row-${id}` })
  expect(await pane.find({ type: 'Text', text: /사용자 확인이 필요함/ })).toBeUndefined()
  await pane.unmount()

  const listed = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list' })
  expect(JSON.stringify(listed)).toMatch(/left \d+m ago: 사용자 확인이 필요함/)
})

test('a long item is cut to one line and pressing it shows all of it', async ($, on) => {
  await boot($, on)
  const long = `긴 아이디어 ${'가나다라마바사 '.repeat(20)}끝`
  await type($, `+ ${long}`)
  const listed = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list' })
  const id = /([a-z0-9]+-\d+)/.exec(JSON.stringify(listed))?.[1] ?? ''

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const folded = await pane.find({ type: 'Text', text: /긴 아이디어/ })
  expect(folded?.text).toMatch(/…$/)
  expect(folded?.text.length).toBeLessThan(38)

  await $.ui.press({ plugin: 'idea-inbox', key: `row-${id}` })
  const open = await pane.find({ type: 'Text', text: /긴 아이디어/ })
  expect(open?.text).toMatch(/끝$/)
  await pane.unmount()
})

test('a long item shows its summary until pressed; a short one is never sent', async ($, on) => {
  const { calls } = await start($, on, { summary: '"결제 화면 버그 수정"\n설명', store: { 'examples:/proj': ['예시'] } })
  await type($, '+ 짧은 것')
  await settle()
  expect(calls).toHaveLength(0)
  const long = `긴 아이디어 ${'가나다라마바사 '.repeat(20)}끝`
  await type($, `+ ${long}`)
  await settle()
  expect(calls).toHaveLength(1)
  const id = async () =>
    /- ([a-z0-9]+-[a-z0-9]+) [^\n]*\n\s*긴 아이디어/.exec(
      String(((await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list' })) as { result?: unknown }).result),
    )?.[1] ?? ''

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ type: 'Text', text: '결제 화면 버그 수정' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /긴 아이디어/ })).toBeUndefined()
  await $.ui.press({ plugin: 'idea-inbox', key: `row-${await id()}` })
  expect((await pane.find({ type: 'Text', text: /긴 아이디어/ }))?.text).toMatch(/끝$/)
  await pane.unmount()

  // Changed text is summarized anew.
  await $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text: '추가 맥락', appendTo: await id() })
  await settle()
  expect(calls).toHaveLength(2)
  expect(calls[1]).toMatch(/추가 맥락/)
})

test('a long item kept from before is summarized at the start; a failed one is not asked again', async ($, on) => {
  const { calls } = await start($, on, {
    store: { 'items:/proj': [{ id: 'a', text: '첫 줄\n둘째 줄', source: 'user', at: 1 }], 'examples:/proj': ['예시'] },
  })
  await settle()
  expect(calls).toHaveLength(1)
  await type($, '+ 짧은 것')
  await settle()
  expect(calls).toHaveLength(1)
})

test('inbox_take needs ids or keep', async ($, on) => {
  await boot($, on)

  const refused = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', ids: [] })

  expect(refused.deny).toBeDefined()
})

test('an item left for a day or more is flagged with its age', async ($, on) => {
  const { reached, clock } = await start($, on)
  await type($, '+ 오래된 아이디어')
  await finish($)
  await settle()
  expect(reached).toHaveLength(1)

  const fresh = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await fresh.find({ type: 'Text', text: /일째/ })).toBeUndefined()
  await fresh.unmount()

  await clock.advance(3 * 24 * 60 * 60 * 1000)
  const stale = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await stale.find({ type: 'Text', text: /일째/ }))?.text).toMatch(/3일째/)
  await stale.unmount()
})

test('a hand-off spells out new items only and counts the ones left before', async ($, on) => {
  const { reached, clock } = await start($, on)
  await type($, '+ 먼저 넣은 것')
  await finish($)
  await settle()
  await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', ids: [], keep: [{ id: /`([^`]+)`/.exec(reached[0] ?? '')?.[1] ?? '', reason: '나중에' }] })

  await type($, '+ 새로 넣은 것')
  await finish($)
  await settle()

  const second = reached[1] ?? ''
  expect(second).toMatch(/^\[Inbox\] 새 항목 1건 · 남겨둔 항목 1건\./)
  expect(second).toMatch(/새로 넣은 것/)
  expect(second).not.toMatch(/먼저 넣은 것/)

  await $.command.run({ command: 'inbox', args: 'run', origin: PERSON, presentation: PRESENTATION })
  await clock.advance(10)
  await settle()
  const all = reached[2] ?? ''
  expect(logs).toEqual([])
  expect(all).toMatch(/^\[Inbox\] 전체 2건 · 남겨둔 항목 2건\./)
  expect(all).toMatch(/먼저 넣은 것/)
})

test('a long inbox is cut to 20 lines; inbox_list filters, searches and limits', async ($, on) => {
  const reached = await boot($, on)
  const many = Array.from({ length: 25 }, (_, i) => `+ 아이디어 ${i + 1}`).join('\n')
  await type($, many)
  await finish($)
  await settle()

  const shown = reached[0] ?? ''
  expect(shown.split('\n').filter(line => line.startsWith('- '))).toHaveLength(20)
  expect(shown).toMatch(/\(나머지 5건은 inbox_list로 확인\)/)

  const found = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list', query: '아이디어 2', limit: 3 })
  const text = String((found as { result?: unknown }).result)
  expect(text).toMatch(/Showing 3 of 7 matching \(filter all, query "아이디어 2"\)/)

  const left = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list', filter: 'new' })
  expect(String((left as { result?: unknown }).result)).toMatch(/Showing 0 of 0 matching/)
})

test('a "+ " message with a pasted image is still kept when the image cannot be read', async ($, on) => {
  const reached = await boot($, on)

  const kept = await $.prompt.submit({
    text: '+ 이 화면 깨짐 고치기 [Image #1]',
    origin: PERSON,
    wait: false,
    attachments: [{ type: 'image', id: 'img-1', mediaType: 'image/png' }],
  })

  expect(kept.drop).toMatch(/보관했습니다/)
  expect(reached).toEqual([])
  expect(await list($)).toMatch(/이 화면 깨짐 고치기 \[Image #1\]$/m)
})

test('an example queued by typing it leaves the list too', async ($, on) => {
  await start($, on, { ideas: IDEAS })
  await settle()

  await type($, '+# 빈 패널 예시를 1시간마다 새로 고침')

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const exampleButtons = (await pane.findAll({ type: 'Button', text: /빈 패널 예시/ })).filter(found =>
    found.key?.startsWith('example-'),
  )
  expect(exampleButtons).toHaveLength(0)
  expect(await pane.find({ key: 'example-0' })).toBeDefined()
  await pane.unmount()
})

test('the pane labels such as "N분 전" move on by themselves', async ($, on) => {
  const { clock } = await start($, on)
  await type($, '+ 아이디어')

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ type: 'Text', text: '방금' })).toBeDefined()

  await clock.advance(3 * 60 * 1000)
  await settle()
  expect(await pane.find({ type: 'Text', text: '3분 전' })).toBeDefined()
  await pane.unmount()
})

test('"+! " marks an item urgent: first in the hand-off, the pane and the band', async ($, on) => {
  const reached = await boot($, on)
  await type($, '+ 보통 항목\n+! 급한 항목')
  await finish($)
  await settle()

  const lines = (reached[0] ?? '').split('\n').filter(line => line.startsWith('- '))
  expect(lines[0]).toMatch(/❗ \(사용자\) 급한 항목/)
  expect(lines[1]).toMatch(/\(사용자\) 보통 항목/)

  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: '! 1' })).toBeDefined()
  await band.unmount()
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: '!' }))?.props.color).toBe('error')
  await pane.unmount()
})

test('"+@12:00 " holds an item until that time, then hands it over', async ($, on) => {
  // NOTE: The test clock starts at 00:00:01 UTC and no zone offset is read.
  const { reached, clock } = await start($, on)
  await type($, '+@12:00 점심 뒤에 볼 것')
  await finish($)
  await settle()
  expect(reached).toEqual([])
  expect(await list($)).toMatch(/⏰12:00 \[사용자\] 점심 뒤에 볼 것/)

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ type: 'Text', text: '◌' })).toBeDefined()
  const row = await pane.find({ type: 'Button', text: '점심 뒤에 볼 것' })
  await $.ui.press({ plugin: 'idea-inbox', key: row?.key ?? '' })
  expect(await pane.find({ type: 'Text', text: /· 12:00 이후$/ })).toBeDefined()
  await pane.unmount()
  const listed = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list' })
  expect(JSON.stringify(listed)).toMatch(/held until 12:00/)

  await clock.advance(12 * 60 * 60 * 1000)
  await finish($)
  await settle()
  expect(reached).toHaveLength(1)
  expect(reached[0]).toMatch(/점심 뒤에 볼 것/)
})

test('a pinned item is a memo: never handed over, and cannot be taken', async ($, on) => {
  const reached = await boot($, on)
  await $.command.run({ command: 'inbox', args: 'manual', origin: PERSON, presentation: PRESENTATION })
  await type($, '+ 메모로 둘 것')

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const row = await pane.find({ type: 'Button', text: '메모로 둘 것' })
  await $.ui.press({ plugin: 'idea-inbox', key: row?.key ?? '' })
  const pin = await pane.find({ type: 'Button', text: /메모로$/ })
  await $.ui.press({ plugin: 'idea-inbox', key: pin?.key ?? '' })

  // A memo leaves the list and its counts for a fold of its own.
  expect(await pane.find({ type: 'Text', text: '대기 0' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: '메모로 둘 것' })).toBeUndefined()
  await $.ui.press({ plugin: 'idea-inbox', key: 'memos-toggle' })
  expect(await pane.find({ type: 'Text', text: '메모로 둘 것' })).toBeDefined()
  await pane.unmount()

  await $.command.run({ command: 'inbox', args: 'auto', origin: PERSON, presentation: PRESENTATION })
  await finish($)
  await settle()
  expect(reached).toEqual([])

  const id = (pin?.key ?? '').replace(/^pin-/, '')
  const refused = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', ids: [id] })
  expect(JSON.stringify(refused)).toMatch(/is a pinned memo/)
  expect(await list($)).toMatch(/📌 \[사용자\] 메모로 둘 것/)
})

test('"?" shows the help in place of the list, and a tab leaves it', async ($, on) => {
  await boot($, on)

  for (const surface of SURFACES) {
    const pane = await $.ui.mount({ ...PANE, surface })
    expect(await pane.find({ type: 'Text', text: /급한 항목: 먼저 처리/ })).toBeUndefined()
    await $.ui.press({ plugin: 'idea-inbox', key: 'help' })
    expect(await pane.find({ type: 'Text', text: /급한 항목: 먼저 처리/ })).toBeDefined()
    await $.ui.press({ plugin: 'idea-inbox', key: 'tab-done' })
    expect(await pane.find({ type: 'Text', text: /끝난 항목이 여기에/ })).toBeDefined()
    await pane.unmount()
  }
})

test('typing a "+ " message shows where it will go, and paints its markers', async ($, on) => {
  await boot($, on)

  const box = await promptBox($).edit({
    origin: { kind: 'composer' },
    text: '',
    cursor: 0,
    start: 0,
    end: 0,
    inputText: '+! 급한 것\n+@12:00 점심 뒤',
  })
  expect(box.decorations?.map(one => [one.start, one.end])).toEqual([[0, 2], [8, 15]])

  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: '↵ Enter로 Inbox에 보관' })).toBeDefined()
  expect(await band.find({ type: 'Text', text: '2건' })).toBeDefined()
  expect(await band.find({ type: 'Text', text: '! 1' })).toBeDefined()
  expect(await band.find({ type: 'Text', text: '12:00 이후' })).toBeDefined()

  await promptBox($).change({ text: '', cursor: 0, origin: { kind: 'clear' } })
  expect(await band.find({ type: 'Text', text: /Enter로/ })).toBeUndefined()
  await band.unmount()
})

test('an ordinary draft shows no hint and gets no paint', async ($, on) => {
  await boot($, on)

  const box = await promptBox($).edit({
    origin: { kind: 'composer' },
    text: '',
    cursor: 0,
    start: 0,
    end: 0,
    inputText: '이건 Claude에게 바로 + 보냄',
  })

  expect(box.decorations ?? []).toEqual([])
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: /Enter로/ })).toBeUndefined()
  await band.unmount()
})

test('the inbox follows the project the session started in, not the current directory', async ($, on) => {
  // NOTE: The session starts in /proj; the project it was launched for is /home.
  await start($, on, {
    projectDir: '/home',
    store: { 'items:/home': [{ id: 'a', text: '프로젝트 인박스 항목', source: 'user', at: 1 }] },
  })

  expect(await list($)).toMatch(/1건[\s\S]*프로젝트 인박스 항목/)
})

test('the mode label at the top of the pane is the switch', async ($, on) => {
  await boot($, on)

  for (const surface of SURFACES) {
    const shown = await $.ui.mount({ ...PANE, surface })
    expect((await shown.find({ type: 'Text', text: '● 자동' }))?.props.color).toBe('success')
    await shown.unmount()
  }

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ key: 'mode' }))?.text).toBe('● 자동')
  await $.ui.press({ plugin: 'idea-inbox', key: 'mode' })
  expect((await pane.find({ type: 'Text', text: '○ 수동' }))?.props.color).toBe('warning')
  await pane.unmount()
  expect(await list($)).toMatch(/○ 내가 넘길 때만/)
})

test('"+# " queues an item already pinned as a memo', async ($, on) => {
  const reached = await boot($, on)

  const box = await promptBox($).edit({
    origin: { kind: 'composer' },
    text: '',
    cursor: 0,
    start: 0,
    end: 0,
    inputText: '+# 회의 때 물어볼 것',
  })
  expect(box.decorations?.map(one => [one.start, one.end])).toEqual([[0, 2]])
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: '메모 1' })).toBeDefined()
  await band.unmount()

  const kept = await type($, '+# 회의 때 물어볼 것')
  expect(kept.drop).toMatch(/메모로 보관했습니다/)
  expect(await list($)).toMatch(/📌 \[사용자\] 회의 때 물어볼 것/)

  await finish($)
  await settle()
  expect(reached).toEqual([])
})

test('"+!# " and "+#@12:00 " combine with the other markers', async ($, on) => {
  await boot($, on)

  await type($, '+!# 급한 메모\n+#@12:00 예약 메모')

  const listed = await list($)
  expect(listed).toMatch(/❗ 📌 \[사용자\] 급한 메모/)
  expect(listed).toMatch(/📌 ⏰12:00 \[사용자\] 예약 메모/)
})

test('a hand-off waits while background work runs, and goes once it is done', async ($, on) => {
  const reached = await boot($, on)
  await type($, '+ 빌드 끝나고 볼 것')

  await $.classic.Stop({
    stop_hook_active: false,
    background_tasks: [{ id: 'b1', type: 'local_bash', status: 'running', description: 'yarn build' }],
  })
  await finish($)
  await settle()
  expect(reached).toEqual([])
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: '백그라운드 1개 끝나면 넘김' })).toBeDefined()
  await band.unmount()

  await $.classic.Stop({ stop_hook_active: false, background_tasks: [] })
  await finish($)
  await settle()
  expect(reached).toHaveLength(1)
})

test('the background wait can be turned off', { options: { waitForBackground: false } }, async ($, on) => {
  const reached = await boot($, on)
  await type($, '+ 바로 넘길 것')

  await $.classic.Stop({
    stop_hook_active: false,
    background_tasks: [{ id: 'b1', type: 'local_bash', status: 'running', description: 'yarn build' }],
  })
  await finish($)
  await settle()

  expect(reached).toHaveLength(1)
})

test('위로 and 아래로 move an item within its group, and the hand-off keeps that order', async ($, on) => {
  const reached = await boot($, on)
  await $.command.run({ command: 'inbox', args: 'manual', origin: PERSON, presentation: PRESENTATION })
  await type($, '+ 첫째\n+ 둘째\n+! 급한 것')

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // NOTE: 첫째 can't rise above its group, under 급한 것.
  const first = await pane.find({ type: 'Button', text: '첫째' })
  await $.ui.press({ plugin: 'idea-inbox', key: first?.key ?? '' })
  expect(await pane.find({ type: 'Button', text: /위로/ })).toBeUndefined()
  const row = await pane.find({ type: 'Button', text: '둘째' })
  await $.ui.press({ plugin: 'idea-inbox', key: row?.key ?? '' })
  const second = await pane.find({ type: 'Button', text: /위로/ })
  expect(second).toBeDefined()
  await $.ui.press({ plugin: 'idea-inbox', key: second?.key ?? '' })
  await pane.unmount()

  await $.command.run({ command: 'inbox', args: 'run', origin: PERSON, presentation: PRESENTATION })
  await engineClock.advance(10)
  await settle()
  const lines = (reached[0] ?? '').split('\n').filter(line => line.startsWith('- '))
  expect(lines.map(line => line.replace(/^- `[^`]+` /, ''))).toEqual([
    '❗ (사용자) 급한 것',
    '(사용자) 둘째',
    '(사용자) 첫째',
  ])
})

test('the example model reads at most the 16 newest messages', async ($, on) => {
  const said = Array.from({ length: 20 }, (_, i) => `메시지 ${i + 1}`)
  const { calls } = await start($, on, { ideas: IDEAS, said })
  await settle()

  const prompt = calls[0] ?? ''
  expect(prompt).toMatch(/메시지 20/)
  expect(prompt).toMatch(/메시지 5\b/)
  expect(prompt).not.toMatch(/메시지 4\b/)
})

test('an item left with retry comes back as soon as the current work ends', async ($, on) => {
  const reached = await boot($, on)
  await type($, '+ 리뷰 결과 전부 고쳐줘\n+ 수정 다 됐으면 다시 리뷰 돌려줘')
  await finish($)
  await settle()
  const ids = [...(reached[0] ?? '').matchAll(/`([^`]+)`/g)].map(mark => mark[1] ?? '')

  const took = await $.tool.call({
    tool: 'mcp__idea-inbox__inbox_take',
    ids: [ids[0]],
    keep: [{ id: ids[1], reason: '첫 항목 수정이 끝나야 함', retry: true }],
  })
  expect(took.deny).toBeUndefined()
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await $.ui.press({ plugin: 'idea-inbox', key: `row-${ids[1]}` })
  expect(await pane.find({ type: 'Text', text: /지금 작업 뒤 다시/ })).toBeDefined()
  await pane.unmount()

  await finish($)
  await settle()
  expect(reached).toHaveLength(2)
  expect(reached[1]).toMatch(/새 항목 1건/)
  expect(reached[1]).toMatch(/수정 다 됐으면 다시 리뷰 돌려줘 \(지난번에 기다린 것: 첫 항목 수정이 끝나야 함\)/)

  // Handed over again, it is an ordinary left item once more.
  await finish($)
  await settle()
  expect(reached).toHaveLength(2)
})

test('a shell command run in the background holds the hand-off until its notification', async ($, on) => {
  const reached = await boot($, on)
  await $.tool.call({ tool: 'Bash', command: 'yarn build', run_in_background: true })
  await type($, '+ 빌드 끝나고 볼 것')

  await finish($)
  await settle()
  expect(reached).toEqual([])

  await $.prompt.submit({ text: '<task-notification>done</task-notification>', origin: { kind: 'task-notification' }, wait: false })
  reached.length = 0
  await finish($)
  await settle()
  expect(reached).toHaveLength(1)
  expect(reached[0]).toMatch(/빌드 끝나고 볼 것/)
})

test('a dev server left running in the background does not hold the hand-off', async ($, on) => {
  const reached = await boot($, on)
  await $.tool.call({ tool: 'Bash', command: 'yarn workspace web dev', run_in_background: true })
  await type($, '+ 서버 켜둔 채로 볼 것')

  await $.classic.Stop({
    stop_hook_active: false,
    background_tasks: [{ id: 'b1', type: 'shell', status: 'running', description: 'dev server', command: 'yarn workspace web dev' }],
  })
  await finish($)
  await settle()

  expect(reached).toHaveLength(1)
})

test('any other background shell stops holding the hand-off after 10 minutes', async ($, on) => {
  const reached = await boot($, on)
  await type($, '+ 오래 걸리는 것 뒤에 볼 것')

  await $.classic.Stop({
    stop_hook_active: false,
    background_tasks: [{ id: 'b1', type: 'shell', status: 'running', description: 'build', command: 'yarn build' }],
  })
  await finish($)
  await settle()
  expect(reached).toEqual([])

  await engineClock.advance(10 * 60_000 + 2_000)
  await settle()
  expect(reached).toHaveLength(1)
})

test('"지금 넘기기" on the band hands over without waiting', async ($, on) => {
  const reached = await boot($, on)
  await type($, '+ 기다리지 말고 볼 것')
  await $.classic.Stop({
    stop_hook_active: false,
    background_tasks: [{ id: 'b1', type: 'subagent', status: 'running', description: 'review' }],
  })
  await finish($)
  await settle()
  expect(reached).toEqual([])

  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const now = await band.find({ type: 'Button', text: '지금 넘기기' })
  expect(now).toBeDefined()
  await $.ui.press({ plugin: 'idea-inbox', key: now?.key ?? '' })
  await band.unmount()
  await settle()

  expect(reached).toHaveLength(1)
})

async function services($: Engine, args = 'services'): Promise<string> {
  const { text } = await $.command.run({ command: 'inbox', args, origin: PERSON, presentation: PRESENTATION })

  return text ?? ''
}

test('a shell left running for an hour is learned as a service and never holds again', async ($, on) => {
  const reached = await boot($, on)
  await $.tool.call({ tool: 'Bash', command: 'cd /repo && node scripts/api.mjs', run_in_background: true })
  expect(await services($)).toMatch(/기억한 상주 명령이 없습니다/)

  await engineClock.advance(60 * 60_000 + 30_000)
  await settle()
  expect(await services($)).toMatch(/1\. node scripts\/api\.mjs/)

  await $.tool.call({ tool: 'Bash', command: 'node  scripts/api.mjs', run_in_background: true })
  await type($, '+ 서버 다시 켠 뒤 볼 것')
  await finish($)
  await settle()
  expect(reached.some(text => text.includes('서버 다시 켠 뒤 볼 것'))).toBe(true)

  expect(await services($, 'services forget 1')).toMatch(/잊음: node scripts\/api\.mjs/)
  expect(await services($)).toMatch(/기억한 상주 명령이 없습니다/)
})

test('the hours before a shell counts as a service follow the setting', { options: { serviceAfterHours: 2 } }, async ($, on) => {
  await boot($, on)
  await $.tool.call({ tool: 'Bash', command: 'node scripts/api.mjs', run_in_background: true })

  await engineClock.advance(60 * 60_000 + 30_000)
  await settle()
  expect(await services($)).toMatch(/2시간 넘게/)

  await engineClock.advance(60 * 60_000)
  await settle()
  expect(await services($)).toMatch(/node scripts\/api\.mjs/)
})

test('a notification ends the shell whose id it names', async ($, on) => {
  await boot($, on)
  await $.tool.call({ tool: 'Bash', command: 'node scripts/api.mjs', run_in_background: true })
  const build = await $.tool.call({ tool: 'Bash', command: 'yarn build', run_in_background: true })
  const id = /ID: (\S+)/.exec(build.text ?? '')?.[1] ?? ''
  await $.prompt.submit({
    text: `<task-notification><task-id>${id}</task-id><status>completed</status></task-notification>`,
    origin: { kind: 'task-notification' },
    wait: false,
  })

  await engineClock.advance(60 * 60_000 + 30_000)
  await settle()
  const listed = await services($)
  expect(listed).toMatch(/node scripts\/api\.mjs/)
  expect(listed).not.toMatch(/yarn build/)
})

test('a running background agent holds the hand-off', async ($, on) => {
  const reached = (await start($, on, { agents: ['running'] })).reached
  await type($, '+ 리뷰 끝나고 볼 것')

  await finish($)
  await settle()

  expect(reached).toEqual([])
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: '백그라운드 1개 끝나면 넘김' })).toBeDefined()
  await band.unmount()
})

test("Claude's proposal waits for approval; approved, it is handed over", async ($, on) => {
  const reached = await boot($, on)

  const added = await $.tool.call({
    tool: 'mcp__idea-inbox__inbox_add',
    text: '패널 항목에 검색 필터 붙여보기',
    proposal: true,
  })
  expect(JSON.stringify(added)).toMatch(/only if the user approves/)
  expect(JSON.stringify(added)).toMatch(/AskUserQuestion/)

  await finish($)
  await settle()
  expect(reached).toEqual([])
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: '제안 1' })).toBeDefined()
  expect(await band.find({ type: 'Text', text: 'Inbox 비어 있음' })).toBeDefined()
  await band.unmount()
  expect(await list($)).toMatch(/💭 제안 · 승인 대기 \[Claude\] 패널 항목에 검색 필터 붙여보기/)

  const listed = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list' })
  const id = /- (\S+) · claude/.exec(JSON.stringify(listed))?.[1] ?? ''
  const refused = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', ids: [id] })
  expect(JSON.stringify(refused)).toMatch(/awaits the user's approval/)

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ type: 'Text', text: '제안 1' })).toBeDefined()
  await $.ui.press({ plugin: 'idea-inbox', key: 'tab-finds' })
  expect(await pane.find({ key: `approve-${id}` })).toBeUndefined()
  await $.ui.press({ plugin: 'idea-inbox', key: `row-${id}` })
  expect(await pane.find({ type: 'Text', text: 'Claude · 방금 · 제안' })).toBeDefined()
  await $.ui.press({ plugin: 'idea-inbox', key: `approve-${id}` })
  expect(await pane.find({ key: `approve-${id}` })).toBeUndefined()
  await pane.unmount()

  await finish($)
  await settle()
  expect(reached).toHaveLength(1)
  expect(reached[0]).toMatch(/\(Claude\) 패널 항목에 검색 필터 붙여보기/)
})

test('a new suggestion flashes on the band for 20 seconds; "보기" opens it', async ($, on) => {
  const { clock, panes } = await start($, on)
  const propose = (text: string) =>
    $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text, finding: true })
  await $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text: '후속 작업' })
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ key: 'alert-show' })).toBeUndefined()

  await propose('날짜 테스트 실패')
  await settle()
  const isLit = async () => (await band.find({ type: 'Text', text: '제안 1' }))?.props.inverse === true
  expect(await band.find({ type: 'Text', text: '▲ 날짜 테스트 실패' })).toBeDefined()
  expect(await isLit()).toBe(true)
  await clock.advance(700)
  await settle()
  expect(await isLit()).toBe(false)
  await clock.advance(700)
  await settle()
  expect(await isLit()).toBe(true)

  await clock.advance(20_000)
  await settle()
  expect(await band.find({ key: 'alert-show' })).toBeUndefined()
  expect(await isLit()).toBe(false)
  expect(await band.find({ type: 'Text', text: '제안 1' })).toBeDefined()

  await propose('빌드 경고')
  await settle()
  expect(await band.find({ type: 'Text', text: '▲ 빌드 경고' })).toBeDefined()
  await $.ui.press({ plugin: 'idea-inbox', key: 'alert-show' })
  expect(await band.find({ key: 'alert-show' })).toBeUndefined()
  expect(panes).toContain('open idea-inbox')
  await band.unmount()
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ type: 'Text', text: /작업 중 발견/ })).toBeDefined()
  await pane.unmount()
})

test('a proposal approved or rejected in the chat is handled by inbox_take', async ($, on) => {
  await boot($, on)
  await $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text: '검색 필터 붙이기', proposal: true })
  await $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text: '깨진 테스트 하나', finding: true })
  const listed = JSON.stringify(await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list' }))
  const [first, second] = [...listed.matchAll(/- (\S+) · claude/g)].map(match => match[1] ?? '')

  const refused = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', ids: [first] })
  expect(JSON.stringify(refused)).toMatch(/in `approve`/)

  const handled = JSON.stringify(
    await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', approve: [first], reject: [second] }),
  )
  expect(handled).toMatch(/Taken 1 item/)
  expect(handled).toMatch(/검색 필터 붙이기/)
  expect(handled).toMatch(/Rejected by the user and removed/)
  expect(await list($)).toMatch(/▶ 처리 중 \[Claude\] 검색 필터 붙이기/)
  expect(await list($)).not.toMatch(/깨진 테스트 하나/)

  const done = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_done', ids: [first], note: '붙임' })
  expect(JSON.stringify(done)).toMatch(/Done 1 item/)
})

test('✎ takes an item into the box; sending it rewrites the item in place', async ($, on) => {
  const { box } = await start($, on)
  await type($, '+ 첫 항목')
  await type($, '+!# 고칠 메모')
  await type($, '+ 끝 항목')
  const listed = JSON.stringify(await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list' }))
  const id = /- (\S+) · URGENT/.exec(listed)?.[1] ?? ''

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await $.ui.press({ plugin: 'idea-inbox', key: 'memos-toggle' })
  await $.ui.press({ plugin: 'idea-inbox', key: `row-${id}` })
  await $.ui.press({ plugin: 'idea-inbox', key: `edit-${id}` })
  expect(box.fills.at(-1)).toBe('+!# 고칠 메모')
  expect(await pane.find({ type: 'Text', text: /고치는 중/ })).toBeDefined()
  await pane.unmount()
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await promptBox($).change({ text: '+ 고친 메모', cursor: 6, origin: { kind: 'clear' } })
  expect(await band.find({ type: 'Text', text: /항목 고치기/ })).toBeDefined()
  await band.unmount()

  await type($, '+ 고친 메모')
  const after = await list($)
  expect(after).not.toMatch(/고칠 메모/)
  expect(after).toMatch(/1\. \[사용자\] 첫 항목\n2\. \[사용자\] 고친 메모\n3\. \[사용자\] 끝 항목/)

  // Once sent, the next "+ " message is a new item again.
  await type($, '+ 새 항목')
  expect(await list($)).toMatch(/4\. \[사용자\] 새 항목/)
})

test('an edit given up leaves the item as it was', async ($, on) => {
  const { box } = await start($, on)
  await type($, '+ 그대로 둘 메모')
  const id = /- (\S+) · user/.exec(JSON.stringify(await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list' })))?.[1] ?? ''
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await $.ui.press({ plugin: 'idea-inbox', key: `row-${id}` })
  await $.ui.press({ plugin: 'idea-inbox', key: `edit-${id}` })
  await pane.unmount()
  expect(box.fills.at(-1)).toBe('+ 그대로 둘 메모')
  await promptBox($).change({ text: '', cursor: 0, origin: { kind: 'clear' } })

  await type($, '+ 다른 메모')
  const after = await list($)
  expect(after).toMatch(/1\. \[사용자\] 그대로 둘 메모/)
  expect(after).toMatch(/2\. \[사용자\] 다른 메모/)
})

test("a request moved here by Claude stays the user's, marked as kept by Claude", async ($, on) => {
  await boot($, on)

  const kept = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text: '로그인 화면 다크모드도 봐줘', fromUser: true })

  expect(JSON.stringify(kept)).toMatch(/Kept the user's request/)
  expect(await list($)).toMatch(/\[사용자\] 로그인 화면 다크모드도 봐줘/)
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const row = await pane.find({ type: 'Button', text: /다크모드/ })
  await $.ui.press({ plugin: 'idea-inbox', key: row?.key ?? '' })
  expect(await pane.find({ type: 'Text', text: /^사용자 \(Claude가 보관\)/ })).toBeDefined()
  await pane.unmount()
})

test('an interrupted task asks before its unfinished steps are kept', async ($, on) => {
  await boot($, on)
  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: '스키마 수정', status: 'completed', activeForm: '스키마 수정 중' },
      { content: '마이그레이션 작성', status: 'in_progress', activeForm: '작성 중' },
      { content: '테스트 추가', status: 'pending', activeForm: '추가 중' },
    ],
  })

  await finish($, 'Stopped.', { reason: 'aborted', isAborted: true })
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: /남은 2단계를 보관할까요/ })).toBeDefined()
  await $.ui.press({ plugin: 'idea-inbox', key: 'leftover-keep' })
  expect(await band.find({ type: 'Text', text: /보관할까요/ })).toBeUndefined()
  await band.unmount()

  expect(await list($)).toMatch(/중단된 작업에서 남은 단계:\n- 마이그레이션 작성\n- 테스트 추가/)
})

test('TaskCreate and TaskUpdate steps count too; a dropped question keeps nothing', async ($, on) => {
  await boot($, on)
  await $.tool.call({ tool: 'TaskCreate', subject: '첫 단계', description: '첫' })
  await $.tool.call({ tool: 'TaskCreate', subject: '둘째 단계', description: '둘' })
  await $.tool.call({ tool: 'TaskUpdate', taskId: String(taskSeq - 1), status: 'completed' })

  await finish($, 'Stopped.', { reason: 'aborted', isAborted: true })
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: /남은 1단계/ })).toBeDefined()
  await $.ui.press({ plugin: 'idea-inbox', key: 'leftover-drop' })
  await band.unmount()

  expect(await list($)).toMatch(/0건/)
})

test('a new session shows only the count of what was waiting', async ($, on) => {
  await start($, on, {
    store: { 'items:/proj': [{ id: 'a', text: '지난번 아이디어', source: 'user', at: 1 }] },
  })

  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: 'Inbox 1' })).toBeDefined()
  expect(await band.find({ type: 'Text', text: /지난번 남은/ })).toBeUndefined()
  expect(await band.find({ key: 'band-close' })).toBeDefined()
  await band.unmount()
})

test('taking or leaving items tells Claude to ask for approval in the dialog', async ($, on) => {
  await start($, on, {
    store: { 'items:/proj': [{ id: 'a', text: '승인 하에 시작해', source: 'user', at: 1 }] },
  })

  const left = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', keep: [{ id: 'a', reason: '승인 필요' }] })
  expect(JSON.stringify(left)).toMatch(/AskUserQuestion/)
  const took = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', ids: ['a'] })
  expect(JSON.stringify(took)).toMatch(/AskUserQuestion/)
})

// NOTE: The engine empties $.state as it swaps the session, with no
// session.start; the kit keeps it, so these hooks read as empty what has not
// been written since the swap.
test('a swapped session (/resume, /branch, /clear) keeps the inbox, and what it adds keeps the rest', async ($, on) => {
  const emptied = new Set<string>()
  on('state.get', async (_, e, next) => {
    const held = await next(e)

    return emptied.has(e.key) && held.value !== undefined ? { value: { ...held.value, value: undefined } } : held
  })
  on('state.set', (_, e, next) => {
    emptied.delete(e.key)

    return next(e)
  })
  await start($, on, {
    store: { mode: 'manual', 'items:/proj': [{ id: 'a', text: '먼저 넣은 항목', source: 'user', at: 1 }] },
  })

  // A change made before anything is read again still starts from the store.
  emptied.add('items')
  expect(await list($)).toMatch(/0건/)
  await type($, '+ 나중 항목')
  expect(await list($)).toMatch(/2건[\s\S]*먼저 넣은 항목[\s\S]*나중 항목/)

  emptied.add('items').add('mode')
  expect(await list($)).toMatch(/0건 · ● 끝나면/)
  await $.session.load({ id: 's2' })
  expect(await list($)).toMatch(/2건 · ○ 내가 넘길 때만[\s\S]*먼저 넣은 항목[\s\S]*나중 항목/)
})

test('a session leaves one pinned note of where it stopped', async ($, on) => {
  await boot($, on)
  await $.tool.call({
    tool: 'TodoWrite',
    todos: [{ content: '배포 확인', status: 'pending', activeForm: '확인 중' }],
  })
  await finish($, '마이그레이션까지 끝냈습니다. 배포 확인만 남았어요.')

  await $.session.end({ reason: 'prompt_input_exit', sessionId: 's1' } as unknown as Parameters<Engine['session']['end']>[0])
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 's1' } as unknown as Parameters<Engine['session']['end']>[0])

  const listed = await list($)
  expect(listed.match(/지난 세션 메모/g)).toHaveLength(1)
  expect(listed).toMatch(/📌 \[Claude\] 지난 세션 메모 \([^)]+\)\n마지막 응답: 마이그레이션까지 끝냈습니다/)
  expect(listed).toMatch(/남은 단계:\n- 배포 확인/)
})

test('a session note keeps a long last answer whole, up to 4000 characters', async ($, on) => {
  await boot($, on)
  const answer = `${'결론부터 말씀드리면 '.repeat(60)}끝맺음`
  await finish($, answer)

  await $.session.end({ reason: 'prompt_input_exit', sessionId: 's1' } as unknown as Parameters<Engine['session']['end']>[0])

  const listed = JSON.stringify(await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list' }))
  expect(listed).toMatch(/끝맺음/)
})

test('what Claude finishes is logged as done with its note, in the pane and /inbox done', async ($, on) => {
  const reached = await boot($, on)
  await type($, '+ 처리될 아이디어')
  await finish($)
  await settle()
  const id = /`([^`]+)`/.exec(reached[0] ?? '')?.[1] ?? ''
  await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', ids: [id] })
  const before = await $.command.run({ command: 'inbox', args: 'done', origin: PERSON, presentation: PRESENTATION })
  expect(before.text).toMatch(/아직 처리한 항목이 없습니다/)

  await $.tool.call({ tool: 'mcp__idea-inbox__inbox_done', ids: [id], note: '패널에 반영함' })

  const done = await $.command.run({ command: 'inbox', args: 'done', origin: PERSON, presentation: PRESENTATION })
  expect(done.text).toMatch(/처리됨 1건[\s\S]*- 처리될 아이디어 · 방금\n {3}→ 패널에 반영함/)

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await $.ui.press({ plugin: 'idea-inbox', key: 'tab-done' })
  expect(await pane.find({ type: 'Text', text: '✓ 처리될 아이디어 · 방금' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /└ 패널에 반영함/ })).toBeDefined()
  await pane.unmount()
})

test('a taken item is in progress, and goes back when the turn is interrupted', async ($, on) => {
  const reached = await boot($, on)
  await type($, '+ 중단될 아이디어')
  await finish($)
  await settle()
  const id = /`([^`]+)`/.exec(reached[0] ?? '')?.[1] ?? ''
  await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', ids: [id] })

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ type: 'Text', text: '▶' })).toBeDefined()
  const again = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', ids: [id] })
  expect(String(again.result)).toMatch(/Already in progress/)

  await finish($, 'Stopped.', { reason: 'aborted', isAborted: true })

  expect(await pane.find({ type: 'Text', text: '▶' })).toBeUndefined()
  expect(await list($)).toMatch(/중단될 아이디어[\s\S]*✴ 작업이 중단되어 돌아옴/)
  await pane.unmount()
})

test('an item queued after another waits until that one is done', async ($, on) => {
  const reached = await boot($, on)
  const first = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text: '1단계: 스키마 변경' })
  const firstId = /as (\S+) \(/.exec(String(first.result))?.[1] ?? ''
  await $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text: '2단계: 마이그레이션', after: firstId })
  const missing = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text: 'x', after: 'nope' })
  expect(missing.deny).toBeDefined()

  await finish($)
  await settle()
  expect(reached).toHaveLength(1)
  expect(reached[0]).toMatch(/1단계/)
  expect(reached[0]).not.toMatch(/2단계/)
  const listed = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list' })
  expect(String(listed.result)).toMatch(new RegExp(`waits for ${firstId}`))

  await $.tool.call({ tool: 'mcp__idea-inbox__inbox_take', ids: [firstId] })
  const done = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_done', ids: [firstId], note: '스키마 변경' })
  expect(String(done.result)).toMatch(/Now unblocked/)
  await finish($)
  await settle()
  expect(reached).toHaveLength(2)
  expect(reached[1]).toMatch(/2단계/)
})

test('appendTo adds to an item instead of queuing a duplicate', async ($, on) => {
  await boot($, on)
  await type($, '+ 로그인 오류 메시지 개선')
  const listed = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_list' })
  const id = /- (\S+) ·/.exec(String(listed.result))?.[1] ?? ''

  const added = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text: 'auth/errors.ts 에 문구 정의', appendTo: id })

  expect(added.deny).toBeUndefined()
  expect(await list($)).toMatch(/Inbox · 1건[\s\S]*로그인 오류 메시지 개선\n— 덧붙임 \(Claude\): auth\/errors.ts 에 문구 정의/)
  const wrong = await $.tool.call({ tool: 'mcp__idea-inbox__inbox_add', text: 'x', appendTo: 'nope' })
  expect(wrong.deny).toBeDefined()
})

test('something Claude noticed goes to the suggestion box as a finding', async ($, on) => {
  const reached = await boot($, on)

  await $.tool.call({
    tool: 'mcp__idea-inbox__inbox_add',
    text: 'apps/web 의 날짜 테스트가 간헐적으로 실패함 (dashboard.test.ts)',
    finding: true,
  })
  await finish($)
  await settle()
  expect(reached).toEqual([])

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // NOTE: The suggestions are apart: the inbox itself still reads 0.
  expect(await pane.find({ type: 'Text', text: '대기 0' })).toBeDefined()
  await $.ui.press({ plugin: 'idea-inbox', key: 'tab-finds' })
  expect(await pane.find({ type: 'Text', text: '▲' })).toBeDefined()
  await pane.unmount()
  expect(await list($)).toMatch(/🔎 발견 · 승인 대기 \[Claude\]/)
})
