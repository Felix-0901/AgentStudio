import { test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { valid, states } from './snapshot.js'

test('demo matches the public snapshot whitelist and totals', () => {
  const demo = JSON.parse(readFileSync('viewer/fixtures/demo-snapshot.json', 'utf8'))
  if (!valid(demo)) throw new Error('invalid fixture')
  for (const key of states) {
    if (demo.counts[key] !== demo.agents.filter((a) => a.state === key).length) throw new Error(key)
  }
  for (const bad of [{ title: 'private' }, { id: 'private/path' }, { tags: ['private'] }]) {
    if (valid({ ...demo, agents: [{ ...demo.agents[0], ...bad }] })) throw new Error('unexpected public field')
  }
})
