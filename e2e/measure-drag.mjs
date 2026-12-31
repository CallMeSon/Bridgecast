import { measure } from './dock-drag.mjs'

const rounds = Number(process.env.ROUNDS || 20)
let failed = 0
let seen = 0
const check = (name, ok, detail = '') => {
  if (!name.endsWith('each lit place is where the panel lands')) return
  seen++
  if (ok) return
  failed++
  console.log(`MISS ${detail}`)
}
await measure(check, rounds)
console.log(`DRAG: ${failed} FAIL of ${seen}`)
