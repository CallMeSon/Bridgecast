// Our own test pages: a start page on localhost sends the window on to 127.0.0.1, the "finished" host.
import { createServer } from 'node:https'
import { readFileSync } from 'node:fs'

const go = (path) => `<!doctype html><script>location.href = 'https://127.0.0.1:8443${path}'</script>`
const pages = {
  '/named': go('/account'),
  '/unnamed': go('/account-unnamed'),
  '/broken': go('/missing'),
  '/stay': '<!doctype html><p>Sign in',
  '/account': '<!doctype html><a href="#" aria-label="Google Account: Test Person  \n(test.person@example.com)">T</a>',
  '/account-unnamed': '<!doctype html><a href="#" aria-label="Help: Account">?</a>'
}

createServer({ pfx: readFileSync(process.argv[2]), passphrase: 'test' }, (request, response) => {
  const page = pages[request.url]
  response.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' })
  response.end(page ?? 'missing')
}).listen(8443)
