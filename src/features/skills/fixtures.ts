import type { Usage } from './protocol'
function scenario(rows: Usage[]) {
  return {
    persisted: { plugin: { selectedTab: 'skills' } },
    requests: {
      'core.features': {
        skills: true,
        overview: false,
        resources: false,
        cleanup: false,
        studio: false
      },
      'skills.snapshot': { rows, projects: ['範例專案'], partial: false, pending: false }
    }
  }
}
export const scenarios = {
  'skills-empty': scenario([]),
  'skills-used': scenario([
    {
      ai: 'Claude',
      kind: 'skill',
      name: 'review',
      project: '',
      tokens: 52,
      count: 8,
      projects: ['範例專案'],
      last: Date.now() - 300000
    },
    { ai: 'Codex', kind: 'agent', name: 'reviewer', project: '範例專案', tokens: 38, count: 0, projects: [], last: 0 },
    {
      ai: 'Codex',
      kind: 'plugin',
      name: 'inventory-plugin',
      project: '',
      tokens: null,
      count: 0,
      projects: [],
      last: 0
    },
    { ai: 'Gemini', kind: 'mcp', name: 'docs', project: '', tokens: null, count: 0, projects: [], last: 0 }
  ])
}
