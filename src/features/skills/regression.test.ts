import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { Scanner } from './history'
import { startSkills } from './worker'

const filter = { days: 7, project: '' }
const claude = '.claude/projects/unknown/a.jsonl'
const codex = '.codex/sessions/2026/12/16/b.jsonl'
const config = '.codex/config.toml'
const skill = '.claude/skills/check/SKILL.md'
const line = (record: object) => JSON.stringify({ timestamp: new Date().toISOString(), ...record }) + '\n'
const use = (name: string, cwd?: string) =>
  line({ type: 'assistant', cwd, message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: name } }] } })

async function fixture() {
  const temp = await mkdtemp(join(tmpdir(), 'skills-regression-'))
  const home = join(temp, 'home')
  await mkdir(home, { recursive: true })
  const scanner = new Scanner()
  async function put(path: string, text: string) {
    const file = join(home, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text)
    return file
  }
  async function link(path: string, target: string) {
    const file = join(home, path)
    await mkdir(dirname(file), { recursive: true })
    await symlink(target, file)
  }
  return {
    home,
    scanner,
    put,
    link,
    scan: (paths: string[] = [], signal = new AbortController().signal) =>
      scanner.snapshot(home, paths, filter, signal),
    clean: () => rm(temp, { recursive: true, force: true })
  }
}

test('長行僅在可能漏掉呼叫時標記，略過跨區塊輸出後仍能接續計數', async () => {
  const { put, scan, clean } = await fixture()
  try {
    const large = 'x'.repeat(1024 * 1024)
    await put(skill, 'check')
    await put(
      claude,
      line({ type: 'user', message: { content: [{ type: 'tool_result', content: large + large }] } }) +
        line({ type: 'image', data: large }) +
        line({ type: 'api-request-blob', history: [{ type: 'tool_use' }], data: large }) +
        use('check')
    )
    await put(
      codex,
      line({ type: 'response_item', payload: { type: 'custom_tool_call_output', output: large } }) +
        line({ type: 'compacted', data: large })
    )
    const output = await scan()
    assert.equal(output.partial, false)
    assert.equal(output.rows[0].count, 1)
    await put(claude, line({ type: 'assistant', message: { content: [{ type: 'tool_use', input: large }] } }))
    assert.equal((await scan()).partial, true)
    await put(claude, use('check'))
    await put(codex, line({ type: 'response_item', payload: { type: 'function_call', arguments: large } }))
    assert.equal((await scan()).partial, true)
    await put(codex, line({ type: 'response_item', payload: { type: 'custom_tool_call', input: large } }))
    assert.equal((await scan()).partial, true)
  } finally {
    await clean()
  }
})

test('快取依名稱與範圍對應，標籤、詞元、移除和無關工作區不重讀', async () => {
  const { home, put, scan, scanner, clean } = await fixture()
  try {
    const root = join(home, 'demo')
    const other = join(home, 'nested/demo')
    await put(skill, 'check')
    await put('.claude/skills/zzz/SKILL.md', 'zzz')
    await put(claude, use('check', join(root, 'sub')) + use('later', root))
    await put(codex, line({ type: 'session_meta', payload: { cwd: other } }))
    const first = await scan()
    assert.deepEqual(first.rows.find((r) => r.name === 'check')?.projects, ['sub'])
    const next = await scan([root, other])
    assert.deepEqual(next.rows.find((r) => r.name === 'check')?.projects, ['demo (2)'])
    assert.equal(scanner.bytesRead, 0)
    await put(skill, '---\ndescription: long enough to change the estimate\n---\n')
    await rm(join(home, '.claude/skills/zzz'), { recursive: true, force: true })
    const changed = await scan([root])
    assert.equal(scanner.bytesRead, 0)
    assert.equal(changed.rows.length, 1)
    assert.ok(changed.rows[0].tokens! > 5)
    assert.equal(changed.rows[0].count, 1)
    assert.deepEqual(changed.rows[0].projects, ['demo'])
    await put('nested/demo/.claude/skills/other/SKILL.md', 'other')
    await scan([root, other])
    assert.equal(scanner.bytesRead, 0)
    await put('demo/.claude/skills/later/SKILL.md', 'later')
    const added = await scan([root, other])
    assert.ok(scanner.bytesRead > 0)
    assert.equal(added.rows.find((r) => r.name === 'later')?.count, 1)
    const removed = await scan([])
    assert.equal(scanner.bytesRead, 0)
    assert.deepEqual(removed.rows[0].projects, ['sub'])
  } finally {
    await clean()
  }
})

test('Claude 外掛 MCP 和 Codex McpToolCall 依識別碼去重，排除參數與輸出', async () => {
  const { put, scan, clean } = await fixture()
  try {
    await put(
      '.claude/settings.json',
      JSON.stringify({ enabledPlugins: { 'test_cloud@shop': true, 'test@shop': true } })
    )
    const call = (name: string, id: string) => ({ type: 'tool_use', name, id, input: { prompt: 'SECRET_PROMPT_123' } })
    await put(
      claude,
      line({ type: 'api-request-blob', body: { tools: [{ name: 'mcp__plugin_test_cloud_server_one__read' }] } }) +
        line({
          type: 'user',
          message: {
            content: [{ type: 'tool_result', content: [{ name: 'mcp__plugin_test_cloud_server_one__read' }] }]
          }
        }) +
        line({
          type: 'assistant',
          message: {
            content: [
              call('mcp__plugin_test_cloud_server_one__read', 'a'),
              call('mcp__plugin_test_cloud_server_one__read', 'a'),
              call('mcp__plugin_test_cloud_two__find', 'b'),
              call('mcp__plugin_unknown_x__tool', 'c')
            ]
          }
        })
    )
    await put(config, '[mcp_servers.docs]\n[plugins."demo@shop"]')
    const event = (id: string, type = 'item_completed') =>
      line({
        type: 'event_msg',
        payload: {
          type,
          item: {
            type: 'McpToolCall',
            id,
            server: 'docs',
            arguments: { token: 'FAKE_TOKEN_123' }
          }
        }
      })
    await put(
      codex,
      event('abc') +
        event('abc') +
        event('def') +
        event('xyz', 'item_started') +
        line({ type: 'response_item', payload: { type: 'function_call', call_id: 'def', name: 'mcp__docs__read' } })
    )
    const data = await scan()
    const count = (name: string) => data.rows.find((row) => row.name === name)?.count
    assert.equal(count('test_cloud'), 2)
    assert.equal(count('test'), 0)
    assert.equal(count('docs'), 2)
    assert.equal(count('demo'), 0)
    assert.ok(!/SECRET_PROMPT_123|FAKE_TOKEN_123/.test(JSON.stringify(data)))
  } finally {
    await clean()
  }
})

test('家目錄內設定和技能可連結，外部、失效連結與外部目錄略過並標記', async () => {
  const { home, put, link, scan, clean } = await fixture()
  try {
    await link(skill, await put('shared/skill', 'check'))
    await link('.claude/agents/helper.md', await put('shared/agent', 'helper'))
    await link('.claude/settings.json', await put('shared/claude', '{"enabledPlugins":{"plug@shop":true}}'))
    await link('.mcp.json', await put('shared/mcp', '{"mcpServers":{"linked":{}}}'))
    await link(config, await put('shared/codex', '[mcp_servers.local]'))
    const allowed = await scan()
    assert.equal(allowed.partial, false)
    assert.deepEqual(allowed.rows.map((r) => r.name).sort(), ['check', 'helper', 'linked', 'local', 'plug'])
    await link('.gemini/settings.json', await put('../outside/settings', '{"mcpServers":{"forbidden":{}}}'))
    await put('../outside/skills/leak/SKILL.md', 'leak')
    await link('.gemini/skills', join(home, '../outside/skills'))
    const blocked = await scan()
    assert.equal(blocked.partial, true)
    assert.deepEqual(blocked.rows, allowed.rows)
    await rm(join(home, '.gemini'), { recursive: true, force: true })
    await link('.claude/agents/broken.md', join(home, 'missing'))
    assert.equal((await scan()).partial, true)
  } finally {
    await clean()
  }
})

test('面板暫停只中止自己的請求，另一面板與後續請求能接續', async () => {
  const { home, put, scanner, clean } = await fixture()
  const host = mockHost({ results: { 'workspace.list': { workspaces: [], truncated: false } } })
  let handle: ReturnType<typeof startSkills>
  try {
    await put(skill, 'check')
    await put(claude, use('check'))
    const run = scanner.snapshot.bind(scanner)
    let entered!: (signal: AbortSignal) => void
    const started = new Promise<AbortSignal>((resolve) => {
      entered = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    scanner.snapshot = async (home, paths, filter, signal) => {
      entered(signal)
      await gate
      return run(home, paths, filter, signal)
    }
    const w = await mountWorker(
      {
        default: (orca) => {
          handle = startSkills(orca, home, scanner)
        },
        deactivate: () => handle.dispose()
      },
      { host }
    )
    try {
      const a = w.request('skills.snapshot', { ...filter, requestId: 'first' }, { panel: 'first' }).then(
        () => false,
        () => true
      )
      const signal = await started
      await w.request('skills.pause', { requestId: 'second' }, { panel: 'second' })
      assert.equal(signal.aborted, false)
      const b = w.request('skills.snapshot', { ...filter, requestId: 'second' }, { panel: 'second' })
      await w.request('skills.pause', { requestId: 'first' }, { panel: 'first' })
      assert.equal(signal.aborted, true)
      release()
      assert.equal(await a, true)
      assert.equal((await b).rows[0].count, 1)
      assert.equal(
        (await w.request('skills.snapshot', { ...filter, requestId: 'first' }, { panel: 'first' })).rows[0].count,
        1
      )
      assert.equal(scanner.bytesRead, 0)
    } finally {
      release()
      await w.deactivate()
    }
  } finally {
    await clean()
  }
})

test('讀取途中取消後從上次完成的區塊繼續，不重複計數', async () => {
  const { put, scan, scanner, clean } = await fixture()
  try {
    await put(skill, 'check')
    const first = use('check') + line({ type: 'image', data: 'x'.repeat(700000) })
    const second = line({ type: 'image', data: 'x'.repeat(600000) }) + use('check')
    await put(claude, first + second)
    // Abort at the first cancellation checkpoint after a completed block.
    const controller = new AbortController()
    const check = controller.signal.throwIfAborted.bind(controller.signal)
    controller.signal.throwIfAborted = () => {
      if (scanner.bytesRead > 0) controller.abort()
      check()
    }
    const aborted = await scan([], controller.signal).then(
      () => false,
      () => controller.signal.aborted
    )
    assert.equal(aborted, true)
    const result = await scan()
    assert.equal(scanner.bytesRead, second.length)
    assert.equal(result.rows[0].count, 2)
    assert.equal(result.partial, false)
  } finally {
    await clean()
  }
})
