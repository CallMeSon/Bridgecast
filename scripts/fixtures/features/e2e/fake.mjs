// Fake e2e suite: only the check(...) calls matter to check-features.
function check(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`)
}
check(true, 'bar shows Prev and Next')
check(true, "it's on air")
check(true, 'it\'s escaped')
check(true, `uses a \` tick`)
check(true, 'Prev › Next stay visible')
check(true, `slide ${1} is live`)
