import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  HOOK_SCRIPT,
  REPO_ROOT,
  generatedRule,
  hookScriptExists,
  postToolUse,
  preToolUse,
  toRepoPath
} from './agent-hook.mjs'

function runCli(mode, payload) {
  return spawnSync(process.execPath, [HOOK_SCRIPT, mode], {
    cwd: REPO_ROOT,
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    encoding: 'utf8'
  })
}

describe('agent-hook', () => {
  it('resolves repo-relative paths across Windows and POSIX separators', () => {
    expect(toRepoPath('docs\\migration\\test-matrix.md', REPO_ROOT)).toBe(
      'docs/migration/test-matrix.md'
    )
    expect(toRepoPath(path.join(REPO_ROOT, 'site', 'landing', 'bridgecast-landing.html'))).toBe(
      'site/landing/bridgecast-landing.html'
    )
    expect(toRepoPath('/outside/repo/file.md', REPO_ROOT)).toBeNull()
    expect(toRepoPath('', REPO_ROOT)).toBeNull()
  })

  it('matches all generated file rules', () => {
    expect(generatedRule('docs/migration/test-matrix.md')?.generator).toContain(
      'generate-test-matrix.mjs'
    )
    expect(generatedRule('site/landing/bridgecast-landing.html')?.generator).toContain(
      'build-standalone.py'
    )
    expect(generatedRule('docs/ui/reference/ds2/canvas/project/Main.dc.html')?.generator).toContain(
      'gen_main.py'
    )
    expect(generatedRule('docs/ui/reference/ds2/tokens.css')?.generator).toContain(
      'build_tokens.py'
    )
    expect(generatedRule('package-lock.json')).not.toBeNull()
    expect(generatedRule('site/release/package-lock.json')).not.toBeNull()
    expect(generatedRule('tauri/package-lock.json')).not.toBeNull()
    expect(generatedRule('tauri/src-tauri/Cargo.lock')).not.toBeNull()
    expect(generatedRule('docs/code-map.md')).toBeNull()
    expect(generatedRule('AGENTS.md')).toBeNull()
  })

  it('PreToolUse blocks generated files and allows source files', () => {
    const blocked = preToolUse({
      tool_name: 'Edit',
      tool_input: { file_path: 'docs/migration/test-matrix.md' },
      cwd: REPO_ROOT
    })
    expect(blocked.block).toBe(true)
    expect(blocked.message).toContain('generate-test-matrix.mjs')

    const allowed = preToolUse({
      tool_name: 'Edit',
      tool_input: { file_path: 'docs/features/output.md' },
      cwd: REPO_ROOT
    })
    expect(allowed.block).toBe(false)
  })

  it('PostToolUse runs check-features on feature files and reports failures', async () => {
    const ok = await postToolUse(
      { tool_input: { file_path: 'docs/features/output.md' }, cwd: REPO_ROOT },
      REPO_ROOT,
      { checkFeatures: async () => [] }
    )
    expect(ok.problems).toEqual([])
    expect(ok.notes.some((n) => n.includes('generate-test-matrix.mjs'))).toBe(true)

    const bad = await postToolUse(
      { tool_input: { file_path: 'FEATURES.md' }, cwd: REPO_ROOT },
      REPO_ROOT,
      { checkFeatures: async () => ['F-001: missing field Code'] }
    )
    expect(bad.problems.join('\n')).toContain('F-001: missing field Code')
  })

  it('PostToolUse runs check-code-map on docs/code-map.md and emits targeted notes', async () => {
    const bad = await postToolUse(
      { tool_input: { file_path: 'docs/code-map.md' }, cwd: REPO_ROOT },
      REPO_ROOT,
      { checkCodeMap: async () => ['docs/code-map.md:10: `nope.ts` not found'] }
    )
    expect(bad.problems.join('\n')).toContain('`nope.ts` not found')

    const ipc = await postToolUse(
      { tool_input: { file_path: 'src/shared/ipc.ts' }, cwd: REPO_ROOT },
      REPO_ROOT
    )
    expect(ipc.problems).toEqual([])
    expect(ipc.notes.some((n) => n.includes('IPC contract touched'))).toBe(true)

    const bridge = await postToolUse(
      { tool_input: { file_path: 'native/ppt-bridge/Bridge.cs' }, cwd: REPO_ROOT },
      REPO_ROOT
    )
    expect(bridge.notes.some((n) => n.includes('Native helper contract touched'))).toBe(true)

    const allowlist = await postToolUse(
      { tool_input: { file_path: 'e2e/allowed-console-errors.json' }, cwd: REPO_ROOT },
      REPO_ROOT
    )
    expect(allowlist.notes.some((n) => n.includes('Console allowlist edited'))).toBe(true)
  })

  it('CLI dry-run: PreToolUse exits 2 on generated file and 0 on source file', () => {
    const blocked = runCli('pre', {
      tool_name: 'Write',
      tool_input: { file_path: 'site/landing/bridgecast-landing.html' },
      cwd: REPO_ROOT
    })
    expect(blocked.status).toBe(2)
    expect(blocked.stderr).toContain('build-standalone.py')

    const ok = runCli('pre', {
      tool_name: 'Edit',
      tool_input: { file_path: 'AGENTS.md' },
      cwd: REPO_ROOT
    })
    expect(ok.status).toBe(0)
  })

  it('CLI dry-run: PostToolUse exits 0 on valid FEATURES.md and outputs additionalContext JSON', () => {
    const res = runCli('post', {
      tool_name: 'Edit',
      tool_input: { file_path: 'FEATURES.md' },
      cwd: REPO_ROOT
    })
    expect(res.status).toBe(0)
    const parsed = JSON.parse(res.stdout)
    expect(parsed.hookSpecificOutput.hookEventName).toBe('PostToolUse')
    expect(parsed.hookSpecificOutput.additionalContext).toContain('generate-test-matrix.mjs')
  })

  it('CLI dry-run: invalid JSON exits 1 (non-blocking)', () => {
    const res = runCli('pre', '{not json')
    expect(res.status).toBe(1)
    expect(res.stderr).toContain('cannot read the hook input')
  })

  it('.claude/settings.json is valid Claude Code hook config pointing to existing script', () => {
    expect(hookScriptExists()).toBe(true)
    const settingsPath = path.join(REPO_ROOT, '.claude', 'settings.json')
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'))
    expect(Array.isArray(settings.hooks?.PreToolUse)).toBe(true)
    expect(Array.isArray(settings.hooks?.PostToolUse)).toBe(true)
    expect(settings.hooks.PreToolUse[0].matcher).toContain('Edit')
    expect(settings.hooks.PreToolUse[0].hooks[0].type).toBe('command')
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toBe('node "${CLAUDE_PROJECT_DIR}/scripts/agent-hook.mjs" pre')
    expect(settings.hooks.PostToolUse[0].hooks[0].command).toBe('node "${CLAUDE_PROJECT_DIR}/scripts/agent-hook.mjs" post')
  })
})
