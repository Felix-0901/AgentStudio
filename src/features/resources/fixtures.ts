import type { Snapshot } from './protocol'

const sample: Snapshot = {
  machines: [
    { name: '本機', level: 'local', pressure: 'warning', cpu: 58, used: 12 * 2 ** 30, total: 16 * 2 ** 30,
      swap: 2 ** 30, cpuTrend: '▃▂▄▅▁▂▅', memoryTrend: '▃▄▄▄▅▅▆' },
    { name: '測試主機', level: 'basic', cpu: 20, used: 2 ** 30, total: 4 * 2 ** 30, cpuTrend: '▁▂', memoryTrend: '▂▂' },
    { name: '離線主機', level: 'basic', cpu: null, used: null, total: null, cpuTrend: '', memoryTrend: '' }
  ],
  loads: [{ name: '範例工作區', cpu: 120, memory: 2 ** 30, groups: {
    agent: { cpu: 92, memory: 2 ** 29 }, mcp: { cpu: 8, memory: 2 ** 27 },
    'dev-server': { cpu: 10, memory: 2 ** 27 }, docker: { cpu: 10, memory: 2 ** 28 }
  } }, ...['後台', '文件', '測試', '首頁', '監控', '工具'].map((name, index) => ({
    name, cpu: [4, 20, 9, 35, 2, 60][index], memory: 2 ** 28, groups: [
      { other: { cpu: 4, memory: 2 ** 28 } },
      { mcp: { cpu: 20, memory: 2 ** 28 } },
      {},
      { 'dev-server': { cpu: 35, memory: 2 ** 28 } },
      {},
      { docker: { cpu: 60, memory: 2 ** 28 } }
    ][index]
  }))],
  warnings: ['部分程序無法取樣', 'Docker 統計未完成'], warming: false
}

function scenario(data: Snapshot) {
  return {
    persisted: { plugin: { selectedTab: 'resources' } },
    requests: {
      'core.features': { resources: true, overview: false, cleanup: false, skills: false, studio: false },
      'resources.snapshot': data
    }
  }
}
export const scenarios = {
  'resources-busy': scenario(sample),
  'resources-empty': scenario({ ...sample, machines: sample.machines.slice(0, 1), loads: [], warnings: [] }),
  'resources-warming': scenario({
    ...sample, warnings: [], warming: true,
    loads: sample.loads.map(load => load.name === '工具' ? { ...load, memory: 3 * 2 ** 30, groups: { ...load.groups, mcp: { cpu: 0, memory: 3 * 2 ** 30 } } } : load)
  })
}
