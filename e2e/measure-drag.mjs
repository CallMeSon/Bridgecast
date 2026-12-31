import { measure } from './dock-drag.mjs'

const rounds = Number(process.env.ROUNDS || 5)
let failed = 0
let seen = 0
const check = (name, ok, detail = '') => {
  seen++
  if (ok) return
  failed++
  console.log(`MISS ${name}: ${detail}`)
}
await measure(check, rounds)
console.log(`DRAG: ${failed} FAIL of ${seen}`)
