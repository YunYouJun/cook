import type pg from 'pg'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { serve } from '@hono/node-server'
import { createCookServerApp } from './app.js'
import { createMemoryCookStore } from './storage/memory.js'
import { createPostgresCookStore } from './storage/postgres.js'

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)

export interface CookNodeServerHandle {
  port: number
  close: () => Promise<void>
}

function resolveSslConfig(env: Record<string, string | undefined>) {
  const caPath = (env.COOK_PGSSLROOTCERT || env.DATABASE_CA || env.PGSSLROOTCERT || '').trim()
  if (caPath) {
    return {
      rejectUnauthorized: true,
      ca: readFileSync(caPath, 'utf8'),
    }
  }
  return undefined
}

function resolvePgPoolConfig(env: Record<string, string | undefined>): pg.PoolConfig | null {
  const ssl = resolveSslConfig(env)
  const databaseUrl = (env.DATABASE_URL || '').trim()
  if (databaseUrl) {
    return {
      connectionString: databaseUrl,
      ...(ssl ? { ssl } : {}),
    }
  }

  const host = (env.COOK_PGHOST || '').trim()
  const database = (env.COOK_PGDATABASE || '').trim()
  if (!host || !database)
    return null

  const port = Number.parseInt(env.COOK_PGPORT || '5432', 10) || 5432
  const user = (env.COOK_PGUSER || '').trim() || undefined
  const passwordFile = (env.COOK_PGPASSWORD_FILE || '').trim()
  const password = passwordFile
    ? readFileSync(passwordFile, 'utf8').trim()
    : (env.COOK_PGPASSWORD || '').trim() || undefined

  return {
    host,
    port,
    database,
    ...(user ? { user } : {}),
    ...(password ? { password } : {}),
    ...(ssl ? { ssl } : {}),
  }
}

function readSchemaSql(): string {
  const candidates = [
    path.resolve(currentDir, '../migrations/001_cook_schema.sql'),
    path.resolve(currentDir, '../../migrations/001_cook_schema.sql'),
    path.resolve(process.cwd(), 'apps/server/migrations/001_cook_schema.sql'),
    path.resolve(process.cwd(), 'migrations/001_cook_schema.sql'),
  ]
  for (const file of candidates) {
    try {
      return readFileSync(file, 'utf8')
    }
    catch {}
  }
  throw new Error('Could not locate apps/server/migrations/001_cook_schema.sql')
}

export async function startCookServer(env: Record<string, string | undefined> = process.env): Promise<CookNodeServerHandle> {
  const port = Number.parseInt(env.PORT || '19142', 10) || 19142
  const hostname = (env.HOST || '0.0.0.0').trim()
  const poolConfig = resolvePgPoolConfig(env)

  let pool: pg.Pool | null = null
  const store = poolConfig
    ? (() => {
        const { Pool } = require('pg') as typeof import('pg')
        pool = new Pool(poolConfig)
        return createPostgresCookStore(pool)
      })()
    : createMemoryCookStore()

  if (pool && env.COOK_AUTO_MIGRATE === 'true')
    await pool.query(readSchemaSql())

  const app = createCookServerApp({ store, env })
  const server = serve({
    fetch: app.fetch,
    port,
    hostname,
  })

  const close = async () => {
    await new Promise<void>((resolve, reject) => {
      server.close(err => (err ? reject(err) : resolve()))
    })
    if (pool)
      await pool.end()
  }

  return { port, close }
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isEntrypoint) {
  startCookServer().then((handle) => {
    process.stdout.write(`${JSON.stringify({ level: 'info', event: 'cook_api.listening', port: handle.port })}\n`)
    const shutdown = () => {
      handle.close().then(() => process.exit(0)).catch(() => process.exit(1))
    }
    process.once('SIGTERM', shutdown)
    process.once('SIGINT', shutdown)
  }).catch((error) => {
    console.error(JSON.stringify({
      level: 'fatal',
      event: 'cook_api.startup_failed',
      message: error instanceof Error ? error.message : String(error),
    }))
    process.exit(1)
  })
}
