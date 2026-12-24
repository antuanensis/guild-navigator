import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const version = 'codex-cli 0.178.0'

// Keep the existing login. Disable integrations only for this process.
export function serverArgs(options) {
  const codex = (...args) => execFileSync('codex', args, options).trim()
  assert(codex('--version') === version, `Expected ${version}. Recheck the protocol before upgrading.`)
  const args = ['--disable', 'apps', '--disable', 'plugins', '--disable', 'hooks',
    '--disable', 'multi_agent', '-c', 'web_search="disabled"', '-c', 'shell_environment_policy.inherit="none"',
    '-c', 'shell_environment_policy.set.PATH="/usr/bin:/bin:/opt/homebrew/bin"']
  for (const { name, enabled } of JSON.parse(codex(...args, 'mcp', 'list', '--json'))) {
    if (!enabled) continue
    assert(/^[\w-]+$/.test(name), 'Cannot safely disable a configured MCP server')
    args.push('-c', `mcp_servers.${name}.enabled=false`)
  }
  return [...args, 'app-server', '--stdio']
}
