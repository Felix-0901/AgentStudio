// Only anonymous codes and enumerated values may reach a scene.
export const states = ['working', 'waiting', 'idle', 'done', 'failed']
const time = (n) => Number.isSafeInteger(n) && n >= 0
const code = (id) => typeof id === 'string' && /^[a-z][a-z0-9]{0,19}$/i.test(id)
const exact = (obj, keys) => obj && Object.keys(obj).sort().join(' ') === keys

export function valid(s) {
  return !!(
    exact(s, 'agents counts generatedAt teams version') &&
    s.version === 1 &&
    time(s.generatedAt) &&
    exact(s.counts, 'done failed idle waiting working') &&
    states.every((k) => time(s.counts[k])) &&
    Array.isArray(s.teams) &&
    s.teams.every(
      (t) =>
        exact(t, 'id label leadKnown') &&
        code(t.id) &&
        typeof t.label === 'string' &&
        /^Team [0-9]+$/.test(t.label) &&
        typeof t.leadKnown === 'boolean',
    ) &&
    Array.isArray(s.agents) &&
    s.agents.every(
      (a) =>
        exact(a, 'firstSeenAt id parentId role state stateSince tags teamId vendor') &&
        code(a.id) &&
        (a.teamId === null || code(a.teamId)) &&
        (a.parentId === null || code(a.parentId)) &&
        time(a.firstSeenAt) &&
        time(a.stateSince) &&
        ['claude', 'codex', 'gemini', 'other'].includes(a.vendor) &&
        ['lead', 'worker', 'subagent', 'solo', 'unknown'].includes(a.role) &&
        (states.includes(a.state) || a.state === 'released') &&
        Array.isArray(a.tags) &&
        a.tags.every((tag) => ['discussion', 'review'].includes(tag)),
    )
  )
}
