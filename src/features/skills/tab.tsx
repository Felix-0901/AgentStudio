import {
  atom,
  Badge,
  Button,
  Card,
  Checkbox,
  Collapsible,
  Grid,
  Heading,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  Stack,
  Text,
  type PanelContext,
  type ReadonlyAtom
} from 'orca'
import { inventoryOnly, type Kind, type Snapshot } from './protocol'

const data = atom<Snapshot | null>(null)
const days = atom('30')
const project = atom('')
const kind = atom('all')
const unused = atom(false)
const failed = atom(false)
const limit = atom(25)
const revision = atom(0)
const types: Record<Kind, string> = { skill: '技能', agent: '子代理', mcp: 'MCP', plugin: '外掛' }

export function setupTab(ctx: PanelContext, selected: ReadonlyAtom<string>) {
  let enabled = false
  let visible = false
  let requestId = ''
  const pause = () => {
    if (requestId) void plugin.request('skills.pause', { requestId }).catch(() => {})
  }
  let due = 0
  let version = -1
  const showing = () => enabled && !ctx.signal.aborted && read(ctx.visible) && read(selected) === 'skills'
  async function update() {
    if (!showing()) {
      if (visible) pause()
      visible = false
      return
    }
    if (requestId || (visible && version === read(revision) && due > Date.now())) return
    visible = true
    requestId = Date.now().toString(36) + '/' + Math.random().toString(36).slice(2)
    version = read(revision)
    try {
      const result = await plugin.request('skills.snapshot', {
        requestId,
        days: Number(read(days)),
        project: read(project)
      })
      if (showing() && version === read(revision)) {
        set(data, result)
        set(failed, false)
        due = Date.now() + (result.pending ? 100 : 60000)
      }
    } catch {
      if (showing()) set(failed, true)
      due = Date.now() + 10000
    } finally {
      requestId = ''
    }
  }
  const timer = setInterval(update, 300)
  ctx.subscriptions.push(
    {
      dispose() {
        clearInterval(timer)
        pause()
      }
    },
    plugin.on('core.featuresChanged', (next) => {
      enabled = next.skills
      if (!enabled) set(data, null)
      void update()
    })
  )
  void plugin.request('core.features').then(
    (next) => {
      enabled = next.skills
      void update()
    },
    () => {}
  )
}

function reload() {
  set(limit, 25)
  set(revision, read(revision) + 1)
}
function tile(title: string, value: number | string) {
  return (
    <Card>
      <Stack gap="xs">
        <Text muted>{title}</Text>
        <Heading>{value}</Heading>
      </Stack>
    </Card>
  )
}
export default function SkillsTab() {
  const snapshot = read(data)
  const rows = (snapshot?.rows ?? []).filter((row) => read(kind) === 'all' || row.kind === read(kind))
  const tracked = rows.filter((r) => !inventoryOnly(r))
  const missing = tracked.filter((r) => !r.count)
  const tokens = missing.reduce(
    (sum, r) => sum + (r.kind === 'plugin' && read(kind) === 'all' ? 0 : (r.tokens ?? 0)),
    0
  )
  const list = (read(unused) ? missing : rows).sort((a, b) => b.count - a.count || (b.tokens ?? 0) - (a.tokens ?? 0))
  const projects = new Set([...(snapshot?.projects ?? []), read(project)])
  return (
    <Stack gap="md">
      <Grid columns={3} gap="xs">
        {tile('可統計', snapshot ? tracked.length : '—')}
        {tile('未使用', snapshot && !snapshot.pending ? missing.length : '—')}
        {tile('閒置詞元', snapshot && !snapshot.pending ? tokens : '—')}
      </Grid>
      <Grid columns={2}>
        <Select
          label="期間"
          value={read(days)}
          options={['7', '30', '90'].map((value) => ({ value, label: '近 ' + value + ' 天' }))}
          onChange={(value) => {
            set(days, value)
            reload()
          }}
        />
        <Select
          label="類型"
          value={read(kind)}
          options={[
            { value: 'all', label: '全部類型' },
            ...Object.entries(types).map(([value, label]) => ({ value, label }))
          ]}
          onChange={(value) => {
            set(kind, value)
            set(limit, 25)
          }}
        />
      </Grid>
      <Select
        label="專案"
        value={'p' + read(project)}
        options={[
          { value: 'p', label: '全部專案' },
          ...[...projects].filter(Boolean).map((value) => ({ value: 'p' + value, label: value }))
        ]}
        onChange={(value) => {
          set(project, value.slice(1))
          reload()
        }}
      />
      <Row justify="between">
        <Checkbox
          label="只看未使用"
          checked={read(unused)}
          onChange={(v) => {
            set(unused, v)
            set(limit, 25)
          }}
        />
        <Button onPress={reload}>重新整理</Button>
      </Row>
      <Text muted>詞元為每次對話估算，未知用量不計。Gemini 與 Codex 外掛僅盤點。</Text>
      {read(failed) ? (
        <Text>讀取失敗，請重新整理。</Text>
      ) : !snapshot || snapshot.pending ? (
        <Text>正在整理本機紀錄…</Text>
      ) : null}
      {snapshot?.partial && <Text>部分資料未能讀取，未使用數可能偏高。</Text>}
      {snapshot && !snapshot.pending && !list.length && <Text muted>沒有符合條件的項目。</Text>}
      {list.slice(0, read(limit)).map((row) => (
        <Card>
          <Stack gap="xs">
            <Row gap="xs">
              <Badge>{row.ai}</Badge>
              <Badge>{types[row.kind]}</Badge>
              <Badge tone={row.count ? 'accent' : 'neutral'}>{inventoryOnly(row) ? '僅盤點' : row.count + ' 次'}</Badge>
            </Row>
            <Collapsible
              title={row.name}
              description={
                (row.project || '全域') + ' · ' + (row.tokens === null ? '詞元未知' : '約 ' + row.tokens + ' 詞元')
              }
            >
              <Stack gap="xs">
                {row.last ? (
                  <Row>
                    <Text muted>最後使用</Text>
                    <RelativeTime at={row.last} />
                  </Row>
                ) : (
                  <Text muted>{inventoryOnly(row) ? '無法辨識使用次數' : '沒有使用紀錄'}</Text>
                )}
                {row.projects.map((name) => (
                  <Text>{name}</Text>
                ))}
              </Stack>
            </Collapsible>
          </Stack>
        </Card>
      ))}
      {list.length > read(limit) && <Button onPress={() => set(limit, read(limit) + 25)}>顯示更多</Button>}
    </Stack>
  )
}
