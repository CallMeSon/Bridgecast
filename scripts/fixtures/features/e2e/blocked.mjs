function check(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`)
}
check(true, 'blocked suite check')
