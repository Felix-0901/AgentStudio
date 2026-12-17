import { test, assert, mountWorker } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import type { FeatureHandle } from '../../contracts/feature'
import { boundary, createGitLog, createJournal, type gitLog } from './worker'

const time = new Date(2026,5,7,12).getTime()
const long = '字'.repeat(79)+'😀尾'
const clipped = '字'.repeat(79)+'😀'
const session = { title:long,workspaceId:'b',agent:'new-cli',createdAt:null,updatedAt:time,branch:null,running:true }

async function fixture(status: string, read?: typeof gitLog, ids = ['a','b','c','remote','unsafe']) {
  let handle: FeatureHandle
  let now = time
  const paths: string[] = []
  const worker = await mountWorker({
    async default(api) {
      handle = await createJournal(read ?? (async path => {
        paths.push(path)
        if (path === '/c') throw Error()
        return ['abcdef1234',String(time/1000-1),long,''].join('\0')
      }),() => now,5).start({
        ...api,
        host: {
          has: () => status !== 'unsupported',
          async call(method: string, params?: {workspaceId:string}) {
            switch (method) {
              case 'workspace.open': return {opened: params?.workspaceId === 'a'}
              case 'workspace.list': return {workspaces:ids.map(id => ({
                id,projectId:'p',name:id,branch:'main',path:id === 'unsafe'?'relative':'/'+id,
                hostId:id === 'remote'?'ssh:host':id === 'a'?null:'local'
              }))}
              case 'project.list': return {projects:[{id:'p',name:'專案'}]}
              case 'agent.listSessions':
                if (status === 'unavailable') throw Error()
                return {truncated:status.startsWith('truncated'),sessions:[
                  session,{...session,workspaceId:'missing',updatedAt:time-2000},
                  ...status === 'truncated-recent' ? [] : [{...session,updatedAt:time-86400000}],
                  {...session,workspaceId:'remote'}
                ]}
              default: throw Error(method)
            }
          }
        }
      } as unknown as OrcaWorkerApi)
    },deactivate: () => handle.dispose()
  })
  return {worker,paths,advance(ms:number) { now += ms }}
}

test('本機週日往前找週一，週一當天從午夜算起', () => {
  const monday = new Date(2026,5,1).getTime()
  assert.equal(boundary('today',time),new Date(2026,5,7).getTime())
  assert.equal(boundary('week',time),monday)
  assert.equal(boundary('week',monday+1000),monday)
})

test('日誌專案分組、其他、SHA 去重、截字、來源部分失敗、遠端隔離與跳轉', async () => {
  const {worker,paths} = await fixture('truncated')
  try {
    const {projects} = await worker.request('journal.get',{range:'today'})
    assert.deepEqual(paths.sort(),['/a','/b','/c'])
    assert.equal(projects.length,3)
    const [p,other,remote] = projects
    assert.deepEqual([p.name,p.workspaceId,p.commitsStatus,p.sessionsStatus],['專案','b','unavailable','ok'])
    assert.deepEqual([p.sessions.length,p.sessions[0].title,p.sessions[0].agent],[1,clipped,'new-cli'])
    assert.deepEqual([p.commits.length,p.commits[0].subject,p.commits[0].sha],[1,clipped,'abcdef1'])
    assert.deepEqual([other.name,other.workspaceId,other.sessions[0].workspaceId],['其他',null,null])
    assert.deepEqual([remote.remote,remote.sessionsStatus,remote.commitsStatus,remote.sessions.length],
      [true,'unavailable','unavailable',0])
    assert.equal(other.commitsStatus,'ok')
    const week = await worker.request('journal.get',{range:'week'})
    assert.deepEqual(week.projects[0].sessions.map(s => s.updated),[time,time-86400000])
    assert.equal(await worker.request('journal.open',{workspaceId:'a'}),true)
  } finally { await worker.deactivate() }
})

test('無對話 API 或讀取失敗時照列 Git，快取依範圍、60 秒與 done 失效', async () => {
  for (const status of ['unsupported','unavailable']) {
    const {worker,paths,advance} = await fixture(status)
    try {
      const get = () => worker.request('journal.get',{range:'today'})
      assert.equal((await get()).projects[0].sessionsStatus,status)
      advance(59999)
      await get()
      assert.equal(paths.length,3)
      advance(1)
      await get()
      await worker.request('journal.get',{range:'week'})
      assert.equal(paths.length,9)
      for (let i=0;i<2;i++) await worker.emit('agent.status.changed',{
        workspaceId:'a',paneKey:'p',state:'done',receivedAt:time
      })
      await get()
      assert.equal(paths.length,12)
      await new Promise(resolve => setTimeout(resolve,20))
      assert.deepEqual(worker.posts.map(p => p.event),['journal.changed'])
    } finally { await worker.deactivate() }
  }
})

test('安全查詢 user.email，固定字串限制作者，無設定時列出所有作者', async () => {
  const signal = new AbortController().signal
  for (const email of ['a+b.c@example.test','',null]) {
    const calls: string[][] = []
    const read = createGitLog(async args => {
      calls.push(args)
      if (args.includes('config')) {
        if (email === null) throw Object.assign(Error(),{code:1})
        return email+'\n'
      }
      return 'result'
    })
    assert.equal(await read('/repo',time,signal),'result')
    assert.deepEqual(calls[0].slice(-3),['config','--get','user.email'])
    for (const args of calls) {
      assert.ok(args.includes('core.fsmonitor=false'))
      assert.ok(args.includes('protocol.allow=never'))
      assert.equal(args[args.indexOf('-C')+1],'/repo')
    }
    assert.deepEqual(calls[1].filter(a => a.startsWith('--author=')),email ? ['--author=<'+email+'>'] : [])
    assert.equal(calls[1].includes('--fixed-strings'),!!email)
  }
})

test('非 Git 目錄和無提交分支視為空，其他工作區仍有提交，兩個範圍合計最多四路', async () => {
  let active = 0
  let peak = 0
  const read = createGitLog(async args => {
    if (args.includes('config')) return ''
    active++
    peak = Math.max(peak,active)
    await new Promise(resolve => setTimeout(resolve,5))
    active--
    const path = args[args.indexOf('-C')+1]
    if (path === '/a' || path === '/b') {
      const reason = path === '/a' ? 'not a git repository (or any of the parent directories): .git' : "bad revision 'HEAD'"
      throw Object.assign(Error('fatal: '+reason),{code:128})
    }
    return ['abcd123',String(time/1000),'subject',''].join('\0')
  })
  const {worker} = await fixture('ok',read,['a','b','c','d','e','f'])
  try {
    const results = await Promise.all([worker.request('journal.get',{range:'week'}),worker.request('journal.get',{range:'today'})])
    assert.equal(peak,4)
    for (const result of results) {
      assert.equal(result.projects[0].commitsStatus,'ok')
      assert.equal(result.projects[0].commits.length,1)
    }
  } finally { await worker.deactivate() }
})

test('讀設定與 git log 共用五秒，逾時只影響該工作區', async () => {
  let now = 0
  const budgets: number[] = []
  const read = createGitLog(async (args,signal,timeout) => {
    budgets.push(timeout)
    if (args.includes('config')) {
      now += 1200
      return ''
    }
    throw Object.assign(Error('timeout'),{killed:true})
  },() => now)
  const {worker} = await fixture('ok',read,['b'])
  try {
    const journal = await worker.request('journal.get',{range:'today'})
    assert.deepEqual(budgets,[5000,3800])
    assert.equal(journal.projects[0].commitsStatus,'unavailable')
    assert.equal(journal.projects[0].sessions.length,1)
  } finally { await worker.deactivate() }
})

test('對話清單有截斷，但最舊一筆已早於範圍起點時不算截斷；最舊一筆仍在範圍內才標 truncated', async () => {
  for (const [status, expected] of [['truncated','ok'],['truncated-recent','truncated']] as const) {
    const {worker} = await fixture(status)
    try {
      const {projects} = await worker.request('journal.get',{range:'today'})
      assert.equal(projects[0].sessionsStatus, expected)
    } finally {
      await worker.deactivate()
    }
  }
})
