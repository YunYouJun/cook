import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const currentDir = path.dirname(fileURLToPath(import.meta.url))

/**
 * Resolve shared `cloudfunctions/*` files seamlessly across:
 * - workspace `apps/server/src/...`
 * - compiled workspace `apps/server/dist/...`
 * - containerized `/app/dist/...`
 */
export function resolveCloudfunctionPath(relativePath: string): string {
  const candidates = [
    path.resolve('/app/cook', relativePath),
    path.resolve(currentDir, '../../cloudfunctions', relativePath),
    path.resolve(currentDir, '../../../cloudfunctions', relativePath),
    path.resolve(currentDir, '../../../../cloudfunctions', relativePath),
    path.resolve(process.cwd(), 'cloudfunctions', relativePath),
    path.resolve(process.cwd(), '../../cloudfunctions', relativePath),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate))
      return candidate
  }
  throw new Error(`Could not resolve cloudfunctions asset: ${relativePath}`)
}

export function requireCloudfunction<T = unknown>(relativePath: string): T {
  const require = createRequire(import.meta.url)
  return require(resolveCloudfunctionPath(relativePath)) as T
}
