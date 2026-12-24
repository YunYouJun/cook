import type { CookCatalogData } from '../utils/agent-catalog.js'
import { describe, expect, it } from 'vitest'
import { createCookMcpHandler } from './mcp.js'

const catalog: CookCatalogData = {
  defaultPantry: ['油', '盐'],
  incompatible: [
    { foodA: '牛奶', foodB: '韭菜', reason: '牛奶与韭菜同食会影响钙的吸收' },
  ],
  recipes: [
    {
      id: 1,
      name: '番茄炒蛋',
      stuff: ['番茄', '鸡蛋'],
      bv: 'BV1rf4y1872R',
      difficulty: '简单',
      tags: ['家常菜'],
      methods: ['炒'],
      tools: ['一口大锅'],
    },
    {
      id: 2,
      name: '辣炒土豆丝',
      stuff: ['土豆', '辣椒'],
      difficulty: '普通',
      tags: ['辣'],
      methods: ['炒'],
      tools: ['一口大锅'],
      score: 26,
    },
    {
      id: 3,
      name: '清蒸鸡蛋羹',
      stuff: ['鸡蛋', '盐'],
      difficulty: '简单',
      tags: ['家常菜'],
      methods: ['蒸'],
      tools: ['蒸锅'],
    },
    {
      id: 4,
      name: '盐水拌油',
      stuff: ['油', '盐'],
      difficulty: '简单',
      tags: ['家常菜'],
      methods: ['拌'],
      tools: ['一口大锅'],
    },
    {
      id: 5,
      name: '万能火锅',
      stuff: ['土豆', '白菜', '豆腐', '牛肉', '羊肉', '金针菇', '宽粉', '木耳', '菠菜', '莲藕'],
      difficulty: '简单',
      tags: ['家常菜'],
      methods: ['煮'],
      tools: ['一口大锅'],
    },
  ],
}

describe('createCookMcpHandler', () => {
  const handle = createCookMcpHandler(catalog)

  it('handles initialize and ignores notifications', () => {
    const init = handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05' },
    })
    expect(init?.result).toMatchObject({
      protocolVersion: '2024-11-05',
      serverInfo: { name: '@yunyoujun/cook' },
      capabilities: { tools: {} },
    })

    const notification = handle({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    })
    expect(notification).toBeNull()
  })

  it('lists all 4 read-only cook tools with annotations', () => {
    const res = handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const tools = (res?.result as { tools: { name: string, annotations?: { readOnlyHint?: boolean } }[] }).tools
    expect(tools.map(t => t.name)).toEqual([
      'search_recipes',
      'parse_cook_query',
      'check_shelf_life',
      'check_incompatible_foods',
    ])
    expect(tools.every(t => t.annotations?.readOnlyHint === true)).toBe(true)
  })

  it('executes search_recipes tool with natural language query, shareUrl, and structuredContent', () => {
    const res = handle({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'search_recipes',
        arguments: { query: '有西红柿和鸡蛋，不要辣', limit: 5 },
      },
    })
    const result = res?.result as {
      content: { text: string }[]
      structuredContent?: { recipes: { name: string, shareUrl?: string }[], parsedQuery?: { stuff: string[] } }
    }
    const content = result.content[0]!.text
    const parsed = JSON.parse(content)
    expect(parsed.recipes[0].name).toBe('番茄炒蛋')
    expect(parsed.recipes[0].shareUrl).toBe('https://cook.yunle.fun/recipes/share/?id=1')
    expect(parsed.parsedQuery.stuff).toEqual(['番茄', '鸡蛋'])
    expect(result.structuredContent?.recipes[0]?.shareUrl).toBe('https://cook.yunle.fun/recipes/share/?id=1')
  })

  it('supports pure keyword search in search_recipes with shareUrl and filters', () => {
    const res = handle({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'search_recipes',
        arguments: { keyword: '土豆丝' },
      },
    })
    const result = res?.result as {
      structuredContent?: { recipes: { name: string, shareUrl?: string }[], engine: string }
    }
    expect(result.structuredContent?.engine).toBe('search')
    expect(result.structuredContent?.recipes.map(r => r.name)).toEqual(['辣炒土豆丝'])
    expect(result.structuredContent?.recipes[0]?.shareUrl).toBe('https://cook.yunle.fun/recipes/share/?id=2')

    const filteredOut = handle({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'search_recipes',
        arguments: { keyword: '土豆丝', noSpicy: true },
      },
    })
    const filteredResult = filteredOut?.result as {
      structuredContent?: { recipes: { name: string }[] }
    }
    expect(filteredResult.structuredContent?.recipes).toEqual([])
  })

  it('executes check_shelf_life and check_incompatible_foods tools', () => {
    const shelfRes = handle({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'check_shelf_life',
        arguments: { ingredients: ['西红柿', '鸡蛋'] },
      },
    })
    const shelfPayload = JSON.parse((shelfRes?.result as { content: { text: string }[] }).content[0]!.text)
    expect(shelfPayload.items[0]).toMatchObject({ normalized: '番茄', days: 7 })

    const incompatRes = handle({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'check_incompatible_foods',
        arguments: { ingredients: ['牛奶', '韭菜'] },
      },
    })
    const incompatPayload = JSON.parse((incompatRes?.result as { content: { text: string }[] }).content[0]!.text)
    expect(incompatPayload.warnings).toHaveLength(1)
  })

  it('negotiates supported protocol versions during initialize', () => {
    const unsupported = handle({
      jsonrpc: '2.0',
      id: 10,
      method: 'initialize',
      params: { protocolVersion: '2020-01-01' },
    })
    expect((unsupported?.result as { protocolVersion: string }).protocolVersion).toBe('2025-03-26')
  })

  it('enforces methodGroups, survival mode, catch-all avoid filtering, and DEFAULT_RECIPE_SCORE in keyword-only search', () => {
    const steamed = handle({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'search_recipes',
        arguments: { keyword: '蛋', query: '想吃蒸的' },
      },
    })
    const steamedPayload = (steamed?.result as { structuredContent: { recipes: Array<{ name: string }> } }).structuredContent
    expect(steamedPayload.recipes.map(r => r.name)).toEqual(['清蒸鸡蛋羹'])

    const survivalMiss = handle({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: {
        name: 'search_recipes',
        arguments: { keyword: '番茄炒蛋', mode: 'survival' },
      },
    })
    expect((survivalMiss?.result as { structuredContent: { recipes: unknown[] } }).structuredContent.recipes).toEqual([])

    const survivalHit = handle({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: {
        name: 'search_recipes',
        arguments: { keyword: '盐水拌油', mode: 'survival' },
      },
    })
    expect((survivalHit?.result as { structuredContent: { recipes: Array<{ name: string }> } }).structuredContent.recipes.map(r => r.name)).toEqual(['盐水拌油'])

    const hotpot = handle({
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: {
        name: 'search_recipes',
        arguments: { keyword: '火锅', avoid: ['土豆'] },
      },
    })
    const hotpotRecipe = (hotpot?.result as {
      structuredContent: { recipes: Array<{ name: string, missingStuff: string[], optionalStuff?: string[] }> }
    }).structuredContent.recipes[0]
    expect(hotpotRecipe?.name).toBe('万能火锅')
    expect(hotpotRecipe?.missingStuff).toEqual([])
    expect(hotpotRecipe?.optionalStuff).not.toContain('土豆')
    expect(hotpotRecipe?.optionalStuff).toContain('白菜')

    const unscoredVsLowScored = createCookMcpHandler({
      ...catalog,
      recipes: [
        { id: 101, name: '红烧肉低分视频', stuff: ['五花肉'], tools: ['一口大锅'], score: 26 },
        { id: 102, name: '红烧肉图文版', stuff: ['五花肉'], tools: ['一口大锅'] },
      ],
    })({
      jsonrpc: '2.0',
      id: 15,
      method: 'tools/call',
      params: { name: 'search_recipes', arguments: { keyword: '红烧肉' } },
    })
    const rankedNames = (unscoredVsLowScored?.result as {
      structuredContent: { recipes: Array<{ name: string }> }
    }).structuredContent.recipes.map(r => r.name)
    expect(rankedNames).toEqual(['红烧肉图文版', '红烧肉低分视频'])
  })

  it('returns JSON-RPC error for unknown method and tool error for unknown tool', () => {
    const unknownMethod = handle({ jsonrpc: '2.0', id: 6, method: 'unknown/method' })
    expect(unknownMethod?.error?.code).toBe(-32601)

    const unknownTool = handle({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'nonexistent', arguments: {} },
    })
    expect((unknownTool?.result as { isError?: boolean }).isError).toBe(true)
  })
})
