import { test, assert, mountWorker } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import type { FeatureHandle } from '../../contracts/feature'
import { recorder, query, restore, trim, type Event, type History } from './history'
import { createTimeline } from './worker'

const time = new Date(2026,5,7,12).getTime()
const event = (state: Event['state'], receivedAt: number): Event =>
  ({ state, receivedAt, workspaceId: 'old', workspaceListId: 'w', paneKey: 'p' })
function setup() {
  const data: History = { lanes: [], coverage: [{start: time-86400000,end: time}] }
  return { data, record: recorder(data,new Map()) }
}

test('單一 Agent 依工作區清單 ID 與 pane 記錄，忽略重複和倒退事件', () => {
  const { data,record } = setup()
  record({...event('working',1),workspaceId:null,workspaceListId:undefined})
  record(event('working',10))
  record(event('working',11))
  record(event('blocked',20))
  record(event('working',15))
  record(event('waiting',21))
  record(event('done',30))
  record(event('done',31))
  assert.equal(data.lanes.length,1)
  const row = data.lanes[0]
  assert.deepEqual([row.workspaceId,row.terminalId,row.current],['w',null,null])
  assert.deepEqual(row.spans,[{state:'working',start:10,end:20},{state:'waiting',start:20,end:30}])
  assert.deepEqual(row.marks,[{kind:'done',at:30}])
  for (const outcome of ['failure','cancellation','interruption'] as const) {
    record({...event('done',40),terminalId:outcome,mainAgent:{state:'done',stateStartedAt:40,outcome}})
    assert.equal(data.lanes.at(-1)?.marks[0].kind,'interrupted')
  }
})

test('無 terminal 的唯一暫時 lane 合併首次事件，session 唯一時優先匹配', () => {
  const {data,record} = setup()
  record(event('working',1),'a')
  record(event('done',2))
  assert.equal(data.lanes.length,1)
  assert.equal(data.lanes[0].spans[0].end,2)
  const other = setup()
  for (const sessionId of ['one','two']) other.record({...event('working',1),sessionId},sessionId)
  other.record({...event('done',3),sessionId:'two'})
  assert.deepEqual(other.data.lanes.map(r => r.current),['working',null])
  other.record({...event('working',4),paneKey:'new'})
  assert.equal(other.data.lanes[0].spans[0].end,4)
  assert.deepEqual(other.data.lanes[0].marks,[])
})

test('多個暫時 lane 無法判別時只收尾，另建新 lane', () => {
  const {data,record} = setup()
  record(event('working',1),'a')
  record(event('waiting',2),'b')
  record(event('working',5))
  assert.deepEqual(data.lanes.map(r => [r.spans[0].end,r.marks.length]),[[5,0],[5,0],[null,0]])
})

test('30m、2h、today 均裁切 coverage 和 span，七天外與超過容量的最早資料移除', () => {
  const {data,record} = setup()
  record(event('working',time-86400000))
  for (const range of ['today','30m','2h'] as const) {
    const result = query(data,range,time,false)
    const from = range === 'today' ? new Date(2026,5,7).getTime() : time - (range === '30m'?30:120)*60000
    assert.deepEqual([result.from,result.lanes[0].spans[0].start,result.coverage[0].start],[from,from,from])
  }
  record({...event('done',time-8*86400000),terminalId:'old'})
  trim(data,time)
  assert.equal(data.lanes.length,1)
  for (let i=0;i<2010;i++) record({...event('done',time-2010+i),terminalId:String(i),title:'長'.repeat(150)})
  trim(data,time)
  assert.ok(data.lanes.length <= 2000)
  assert.ok(new TextEncoder().encode(JSON.stringify(data)).length <= 512*1024)
  assert.ok(data.lanes.some(r => r.terminalId === '2009'))
  assert.ok(!data.lanes.some(r => r.terminalId === '0'))
})

test('啟動補狀態、心跳、異常恢復與停止寫入，儲存失敗仍能查詢', async () => {
  let now = time
  let saved: History | null = null
  async function mount(mode: 'seed'|'recover'|'readError'|'writeError') {
    let handle: FeatureHandle
    return mountWorker({
      async default(api) {
        handle = await createTimeline(() => now,10,5000).start({
          ...api,
          host: { call: async (method: string) => method === 'workspace.list'
            ? { workspaces: [{id:'w',project:'專案',name:'main',branch:'main'}] }
            : { agents: mode === 'seed' ? [{terminalId:'t',state:'working',stateStartedAt:time-1000}] : [] } },
          storage: {
            get: async () => { if (mode === 'readError') throw Error(); return saved },
            set: async (_:string,value: History) => { if (mode === 'writeError') throw Error(); saved = value }
          }
        } as unknown as OrcaWorkerApi)
      }, deactivate: () => handle.dispose()
    })
  }
  const worker = await mount('seed')
  let crash: History | null
  try {
    const result = await worker.request('timeline.get',{range:'30m'})
    assert.deepEqual([result.lanes[0].title,result.lanes[0].spans[0].start],['專案 / main',time-1000])
    now += 60000
    await new Promise(resolve => setTimeout(resolve,35))
    crash = saved as History | null
    assert.equal(crash?.coverage[0].end,now)
    now += 1000
  } finally { await worker.deactivate() }
  assert.equal((saved as History | null)?.coverage[0].end,now)
  saved = crash
  now += 60000
  for (const mode of ['recover','readError','writeError'] as const) {
    const next = await mount(mode)
    try {
      await new Promise(resolve => setTimeout(resolve,35))
      const result = await next.request('timeline.get',{range:'30m'})
      assert.equal(result.memoryOnly,mode !== 'recover')
      if (mode === 'readError') {
        await next.emit('agent.status.changed', { workspaceId:'w', paneKey:'p', state:'working', receivedAt:now })
        const live = await next.request('timeline.get',{range:'30m'})
        assert.equal(live.lanes[0].current,'working')
      }
      if (mode === 'recover') {
        assert.equal(result.coverage.length,2)
        assert.equal(result.lanes[0].spans[0].end,time+60000)
      }
    } finally { await next.deactivate() }
  }
})

test('無 terminal 的 Agent 存檔重啟後接續原 lane，不回傳 session 或孤兒 span', () => {
  const { data, record } = setup()
  const start = {...event('working',time-500),sessionId:'private'}
  record(start,'seed:1')
  record({...start,receivedAt:time-400})
  const saved: History = JSON.parse(JSON.stringify(data))
  restore(saved,time+100)
  const next = recorder(saved,new Map())
  next(start,'seed:2')
  next({...event('waiting',time+200),sessionId:'private'})
  next({...event('done',time+300),sessionId:'private'})
  const { lanes } = query(saved,'30m',time+400,false)
  assert.equal(lanes.length,1)
  assert.equal(lanes[0].current,null)
  assert.deepEqual(lanes[0].spans.map(s => s.end),[time+200,time+300])
  assert.equal('sessionId' in lanes[0],false)
})

test('既有 pane 事件捨棄同 session 的暫時列，其他暫時列只收尾', () => {
  const { data,record } = setup()
  record(event('working',time-500))
  restore(data,time+100)
  const next = recorder(data,new Map())
  next({...event('working',time-500),sessionId:'same'},'seed:1')
  next({...event('working',time+100),sessionId:'other'},'seed:2')
  next({...event('done',time+200),sessionId:'same'})
  assert.equal(data.lanes.length,2)
  assert.deepEqual(data.lanes.map(r => r.current),[null,null])
  assert.equal(data.lanes[1].spans[0].end,time+200)
  assert.deepEqual(data.lanes[1].marks,[])
})

test('已知不同 session 不合併，事件標題最多 120 字', () => {
  const {data,record} = setup()
  record({...event('done',1),sessionId:'old'},'seed:1')
  const title = '長'.repeat(119)+'😀'
  record({...event('working',2),sessionId:'new',title:title+'尾'})
  assert.equal(data.lanes.length,2)
  assert.equal(data.lanes[1].title,title)
  assert.deepEqual(data.lanes[1].marks,[])
})

test('七天邊界裁切紀錄與跨界 span，時鐘回撥重啟後可繼續記錄', () => {
  const {data,record} = setup()
  const from = time-7*86400000
  data.coverage = [{start:from-100,end:from-50},{start:from-10,end:time}]
  record(event('working',from-10))
  record(event('waiting',time-5))
  trim(data,time)
  assert.deepEqual(data.coverage,[{start:from,end:time}])
  assert.equal(data.lanes[0].spans[0].start,from)
  restore(data,time-100)
  assert.deepEqual(data.coverage,[{start:from,end:time-100},{start:time-100,end:time-100}])
  assert.equal(data.lanes[0].spans[0].end,time-100)
  assert.ok(record(event('working',time-90)))
  assert.equal(data.lanes[0].current,'working')
})

test('啟動期間可查詢，逾時後重播事件、修復格式、更新名稱並限制通知頻率', async () => {
  let ready!: Promise<FeatureHandle>
  let name = '初始'
  let saved: History | undefined
  let aborted = false
  const worker = await mountWorker({
    default(api) {
      ready = Promise.resolve(createTimeline(() => time,60000,5000,50).start({
        ...api,
        storage: { get: async () => ({lanes:[{}],coverage:[]}), set: async (_:string,v:History) => { saved=v } },
        host: { call: async (method:string,params:{workspaceId:string},options:{signal:AbortSignal}) => {
          if (method === 'workspace.list') return {workspaces:[{id:'w',project:name,name:'b',branch:'b'},{id:'slow',name:'slow'}]}
          if (params.workspaceId === 'slow') {
            options.signal.addEventListener('abort',() => { aborted=true })
            return new Promise(() => {})
          }
          return {agents:[{terminalId:'t',state:'working',stateStartedAt:time-100}]}
        }}
      } as unknown as OrcaWorkerApi))
    }, deactivate: async () => (await ready).dispose()
  })
  const get = () => worker.request('timeline.get',{range:'30m'})
  const emit = (state: Event['state'], n:number) => worker.emit('agent.status.changed',{
    workspaceId:'w',terminalId:'t',paneKey:'p',state,receivedAt:time+n
  })
  const wait = (ms:number) => new Promise(resolve => setTimeout(resolve,ms))
  try {
    assert.equal((await get()).memoryOnly,false)
    assert.equal(aborted,false)
    await emit('waiting',-50)
    await ready
    assert.equal(aborted,true)
    assert.equal(worker.logs.length,1)
    assert.deepEqual((await get()).lanes[0].spans.map(s => s.state),['working','waiting'])
    name = '新增'
    await worker.emit('workspace.created',{workspaceId:'w',kind:'folder',path:'/w',branch:'b'})
    assert.equal((await get()).lanes[0].title,'新增 / b')
    name = '修改'
    await worker.emit('workspace.changed',{context:null})
    assert.equal((await get()).lanes[0].title,'修改 / b')
    await emit('working',-30)
    await wait(1050)
    assert.deepEqual(worker.posts.map(p => p.event),['timeline.changed'])
    await emit('waiting',-20)
    await emit('done',-10)
    await wait(700)
    assert.equal(worker.posts.length,1)
    await wait(350)
    assert.equal(worker.posts.length,2)
  } finally { await worker.deactivate() }
  assert.equal(saved?.lanes[0].marks[0].kind,'done')
})
