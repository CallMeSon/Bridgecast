// Throwaway: only the start probe of dock-walk.mjs, LOOPS times its 12 starts.
import { dockWalk } from './dock-walk.mjs'

let rounds = 0
let failed = 0
const check = (name, ok, detail = '') => {
  rounds++
  if (ok) return
  failed++
  console.log(`FAIL - ${name} ${detail}`)
}
for (let i = 0; i < Number(process.env.LOOPS || 2); i++) await dockWalk(check)
console.log(`STARTS: ${failed} FAIL of ${rounds}`)
