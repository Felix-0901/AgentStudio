import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { Scanner } from './history'
import { startSkills } from './worker'
import type { Snapshot } from './protocol'

test('Skill 盤點、期間與專案篩選、增量掃描及請求隱私', async () => {
  const home = await mkdtemp(join(tmpdir(), 'skills-'))
  const project = join(home, 'demo')
  const secret = 'SECRET_PROMPT_123'
  const token = 'FAKE_TOKEN_123'
  const settings = JSON.stringify({
    mcpServers: { docs: { env: { KEY: token }, url: 'https://example.org/?key=' + token } }
  })
  async function put(path: string, text: string) {
    const file = join(home, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text)
  }
  const timestamp = new Date(Date.now() - 60000).toISOString()
  const lines = (...values: unknown[]) => values.map((v) => JSON.stringify(v)).join('\n') + '\n'
  const call = (name: string, input: object, id: string) => ({ type: 'tool_use', name, input, id })
  const assistant = (days: number, ...content: unknown[]) => ({
    type: 'assistant',
    cwd: project,
    timestamp: new Date(Date.now() - days * 86400000).toISOString(),
    message: { content }
  })
  const host = mockHost({
    results: {
      'workspace.list': {
        workspaces: [{ id: 'one', kind: 'worktree', branch: 'main', name: 'demo', hostId: 'local', path: project }],
        truncated: false
      }
    }
  })
  const scanner = new Scanner()
  let handle: ReturnType<typeof startSkills>
  try {
    await put('.claude/skills/check/SKILL.md', '---\nname: check\ndescription: test\n---\n' + secret)
    await put('demo/.claude/agents/editor.md', '---\nname: editor\n---\n' + secret)
    await put('.claude.json', settings)
    await put('.gemini/settings.json', settings)
    await put('.codex/config.toml', '[mcp_servers.docs]\ntoken="' + token + '"')
    await put('.agents/skills/build/SKILL.md', secret)
    await put('demo/.codex/skills/idle/SKILL.md', '---\ndisable-model-invocation: true\n---\n' + secret)
    await put('.claude/settings.json', JSON.stringify({ enabledPlugins: { 'sample@shop': true } }))
    const plugin = '.claude/plugins/cache/sample'
    await put(
      '.claude/plugins/installed_plugins.json',
      JSON.stringify({ plugins: { 'sample@shop': [{ installPath: join(home, plugin) }] } })
    )
    await put(plugin + '/skills/run/SKILL.md', secret)
    const file = '.claude/projects/' + project.replace(/[^a-zA-Z0-9]/g, '-') + '/a.jsonl'
    const use = call('Skill', { skill: 'check', args: secret }, 'a')
    const original = lines(
      assistant(
        2,
        use,
        use,
        call('Agent', { subagent_type: 'editor', prompt: secret }, 'b'),
        call('mcp__docs__read', { token }, 'c'),
        call('Skill', { skill: secret }, 'd'),
        call('Skill', { skill: 'sample:run' }, 'e')
      ),
      assistant(15, call('Skill', { skill: 'check' }, 'f')),
      assistant(75, call('Skill', { skill: 'check' }, 'g')),
      assistant(95, call('Skill', { skill: 'check' }, 'h'))
    )
    await put(file, original)
    const codex = (name: string, cmd: string) => ({
      type: 'response_item',
      timestamp,
      payload: { type: 'function_call', name, arguments: JSON.stringify({ cmd }) }
    })
    await put(
      '.codex/sessions/2026/01/01/a.jsonl',
      lines(
        { type: 'session_meta', payload: { cwd: project } },
        codex('exec_command', 'cat .agents/skills/build/SKILL.md'),
        codex('mcp__docs__find', token),
        {
          type: 'response_item',
          timestamp,
          payload: { type: 'function_call_output', output: secret + ' .agents/skills/build/SKILL.md' }
        }
      )
    )
    const worker = await mountWorker(
      {
        default: (orca) => {
          handle = startSkills(orca, home, scanner)
        },
        deactivate: () => handle.dispose()
      },
      { host }
    )
    try {
      async function request(days: number, project = 'demo') {
        const result = (await worker.request('skills.snapshot', { days, project, requestId: 'test' })) as Snapshot
        assert.equal(result.pending, false)
        const output = JSON.stringify([result, worker.logs])
        assert.ok(!output.includes(secret) && !output.includes(token) && !output.includes(home))
        return result.rows
      }
      const rows = await request(7)
      const find = (name: string) => rows.find((r) => r.name === name)!
      assert.equal(find('check').tokens, 3)
      assert.equal(find('check').count, 1)
      assert.equal(find('editor').project, 'demo')
      assert.equal(find('editor').count, 1)
      assert.equal(find('sample').count, 1)
      assert.equal(find('idle').count, 0)
      assert.equal(find('idle').tokens, 0)
      assert.deepEqual(find('build').projects, ['demo'])
      assert.equal(find('build').last, Date.parse(timestamp))
      assert.deepEqual(
        rows.filter((r) => r.kind === 'mcp').map((r) => [r.ai, r.count]),
        [
          ['Claude', 1],
          ['Gemini', 0],
          ['Codex', 1]
        ]
      )
      assert.ok(scanner.bytesRead > 0)
      assert.equal((await request(30)).find((r) => r.name === 'check')?.count, 2)
      assert.equal(scanner.bytesRead, 0)
      const appended = lines({
        type: 'user',
        timestamp,
        message: { content: '<command-name>/check</command-name>' + secret }
      })
      await put(file, original + appended)
      assert.equal((await request(90)).find((r) => r.name === 'check')?.count, 4)
      assert.equal(scanner.bytesRead, appended.length)
      await put(file, appended)
      assert.equal((await request(90)).find((r) => r.name === 'check')?.count, 1)
      await put('.claude/projects/unmapped/b.jsonl', appended)
      assert.equal((await request(90)).find((r) => r.name === 'check')?.count, 1)
      const all = (await request(90, '')).find((r) => r.name === 'check')!
      assert.equal(all.count, 2)
      assert.deepEqual(all.projects, ['demo'])
    } finally {
      await worker.deactivate()
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
