import type { CookCatalogData, JsonRpcRequest } from '@yunyoujun/cook/mcp'
import type { Hono } from 'hono'
import { createCookMcpHandler, loadCookCatalog, SUPPORTED_MCP_PROTOCOL_VERSIONS } from '@yunyoujun/cook/mcp'
import { bodyLimit } from 'hono/body-limit'

const MAX_MCP_BODY_BYTES = 32 * 1024
const SUPPORTED_VERSIONS_SET = new Set<string>(SUPPORTED_MCP_PROTOCOL_VERSIONS)

let cachedDefaultCatalog: CookCatalogData | null = null

function getDefaultCatalog(): CookCatalogData {
  if (!cachedDefaultCatalog)
    cachedDefaultCatalog = loadCookCatalog()
  return cachedDefaultCatalog
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isValidJsonRpcId(value: unknown): value is string | number {
  if (typeof value === 'string')
    return true
  return typeof value === 'number' && Number.isSafeInteger(value)
}

function isValidJsonRpcRequest(value: unknown): value is JsonRpcRequest {
  if (!isPlainObject(value))
    return false
  if (value.jsonrpc !== '2.0')
    return false
  if (typeof value.method !== 'string' || value.method.trim().length === 0)
    return false
  if ('id' in value && value.id !== undefined && !isValidJsonRpcId(value.id))
    return false
  if (value.params !== undefined && !isPlainObject(value.params))
    return false
  return true
}

export interface McpRoutesOptions {
  catalog?: CookCatalogData
}

export function registerMcpRoutes(app: Hono, options: McpRoutesOptions = {}): void {
  let cachedHandler: ReturnType<typeof createCookMcpHandler> | null = null

  const getHandler = () => {
    if (!cachedHandler)
      cachedHandler = createCookMcpHandler(options.catalog ?? getDefaultCatalog())
    return cachedHandler
  }

  app.get('/v1/cook/mcp', (c) => {
    c.header('Allow', 'POST')
    return c.json({
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      message: 'Use POST /v1/cook/mcp with JSON-RPC 2.0 payload.',
    }, 405)
  })

  app.post(
    '/v1/cook/mcp',
    bodyLimit({
      maxSize: MAX_MCP_BODY_BYTES,
      onError: c => c.json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32600,
          message: 'Request body too large',
        },
      }, 413),
    }),
    async (c) => {
      const rawBody = await c.req.text()
      let parsed: unknown
      try {
        parsed = JSON.parse(rawBody)
      }
      catch {
        return c.json({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32700,
            message: 'Parse error',
          },
        }, 400)
      }

      if (!isValidJsonRpcRequest(parsed)) {
        return c.json({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32600,
            message: 'Invalid Request',
          },
        }, 400)
      }

      const protocolHeader = c.req.header('mcp-protocol-version')?.trim()
      if (
        parsed.method !== 'initialize'
        && protocolHeader
        && !SUPPORTED_VERSIONS_SET.has(protocolHeader)
      ) {
        return c.json({
          jsonrpc: '2.0',
          id: parsed.id ?? null,
          error: {
            code: -32600,
            message: `Unsupported MCP-Protocol-Version: ${protocolHeader}`,
          },
        }, 400)
      }

      const response = getHandler()(parsed)
      if (!response)
        return c.body(null, 202)
      return c.json(response, 200)
    },
  )
}
