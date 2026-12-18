/**
 * 请神 —— Host 半边（真正的注入点）
 *
 * 在 agent/pre-step 瀑布里改写 decision.messages：把当前会话选中的
 * 所有模式绑定的文本追加到最后一条"人类写的"用户消息上。输入框完全不参与。
 *
 * 模式与提示词来自同目录的 modes.json（可热改，见 README）。
 * 浏览器半通过两个路由操作：
 *   /qingshen/mode    会话选择（GET/PUT）
 *   /qingshen/config  配置读写（GET/PUT）
 *
 * @module index.js
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'qingshen'
export const version = '2.3.0'

// 不需要 LLM 之外的宿主服务；webServer 缺失时路由退化，注入仍可用
export const inject = []

/* ==================== 配置 ==================== */

const HERE = (() => {
  try {
    return path.dirname(fileURLToPath(import.meta.url))
  } catch (e) {
    return process.cwd()
  }
})()
const CONFIG_FILE = path.join(HERE, 'modes.json')

/** 内置默认；modes.json 缺失/损坏时用它，保证插件仍可用 */
const BUILTIN = {
  default: 'zhangfei',
  modes: [
    {
      id: 'zhangfei',
      label: '张飞',
      prompt: [
        '[执行纪律]',
        '你的首要目标是交付可用的结果，而非穷尽分析。',
        '- 思考仅用于消除歧义和规划步骤。信息一旦足够启动执行，立即停止分析并调用工具或输出结果。',
        '- 若在分析中发现自己正在重复同一假设、扩展无关边界或进行自我辩论，立即判定为过度思考，并切换到执行模式。',
        '- 输出结构遵循：结论/操作 → 关键依据（如有必要）→ 下一步（如有）。',
        '- 不要以"让我再想想""从多个角度分析"作为回复的开头',
      ].join('\n'),
    },
    { id: 'zhugeliang', label: '诸葛亮', prompt: '' },
  ],
}

/** 兼容旧引用 */
export const DISCIPLINE = BUILTIN.modes[0].prompt

/** 把外部配置规整成内部结构；不合法返回 null。 */
function normalize(cfg) {
  if (!cfg || !Array.isArray(cfg.modes) || cfg.modes.length === 0) return null
  const modes = cfg.modes
    .filter((m) => m && typeof m.id === 'string' && m.id.trim())
    .map((m) => ({
      id: m.id,
      label: typeof m.label === 'string' && m.label ? m.label : m.id,
      prompt: typeof m.prompt === 'string' ? m.prompt : '',
    }))
  if (modes.length === 0) return null
  const seen = new Set()
  for (const m of modes) {
    if (seen.has(m.id)) return null
    seen.add(m.id)
  }
  const def =
    typeof cfg.default === 'string' && modes.some((m) => m.id === cfg.default)
      ? cfg.default
      : modes[0].id
  return { default: def, modes }
}

function loadConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
    const norm = normalize(parsed)
    if (norm) return norm
  } catch (e) {
    /* 文件不存在或损坏 → 用内置 */
  }
  return BUILTIN
}

/** 写回 modes.json 并热更新内存里的配置 */
function persist(norm) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify({ default: norm.default, modes: norm.modes }, null, 2) + '\n', 'utf8')
  config = norm
}

/** @type {{default: string, modes: Array<{id: string, label: string, prompt: string}>}} */
let config = loadConfig()

// 热更新：改了 modes.json 不用重启（监听目录，兼容文件被整体替换）
try {
  fs.watch(HERE, (event, filename) => {
    const name = filename ? String(filename) : ''
    if (name === 'modes.json' || name.endsWith('/modes.json') || name.endsWith('\\modes.json')) {
      config = loadConfig()
    }
  })
} catch (e) {
  /* 不支持 watch 时忽略 */
}

/* ==================== 会话选择（宿主内存） ==================== */

/** @type {Map<string, string[]>} sessionId -> modeIds */
const selections = new Map()

/** 只保留当前配置中存在的模式 id，去重并按配置顺序排列。 */
function normalizeSelection(value) {
  const raw = Array.isArray(value) ? value : (typeof value === 'string' ? [value] : [])
  const wanted = new Set(raw.filter((id) => typeof id === 'string'))
  return config.modes.filter((m) => wanted.has(m.id)).map((m) => m.id)
}

/** 没有会话记录时使用默认模式；显式保存的空数组表示不追加。 */
function selectionOf(sessionId) {
  if (!selections.has(sessionId)) return normalizeSelection([config.default])
  return normalizeSelection(selections.get(sessionId))
}

function serializeSelections() {
  return Object.fromEntries(
    Array.from(selections.keys(), (sessionId) => [sessionId, normalizeSelection(selections.get(sessionId))]),
  )
}

function modeTextsOf(modeIds) {
  const wanted = new Set(modeIds)
  return config.modes
    .filter((m) => wanted.has(m.id))
    .map((m) => m.prompt)
    .filter((text) => typeof text === 'string' && text.trim().length > 0)
}

function sessionIdOf(agent) {
  const session = agent && agent.session
  if (!session) return ''
  if (typeof session.id === 'string') return session.id
  if (typeof session.sessionId === 'string') return session.sessionId
  return ''
}

/* ==================== 消息改写 ==================== */

const isHumanUserMessage = (message) => {
  if (!message || message.role !== 'user') return false
  if (!message.source || message.source.kind !== 'user') return false
  return Array.isArray(message.content) && message.content.some((b) => b && b.type === 'text')
}

/**
 * 把文本追加到某条消息的最后一个文本块。
 * @returns {{ message: object, changed: boolean }}
 */
function appendText(message, text) {
  if (!text) return { message, changed: false }
  const blocks = message.content
  let idx = -1
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (blocks[i] && blocks[i].type === 'text' && typeof blocks[i].text === 'string') { idx = i; break }
  }
  if (idx < 0) return { message, changed: false }
  const original = blocks[idx].text
  if (original.indexOf(text) !== -1) return { message, changed: false }
  const nextText = original ? original.replace(/\s+$/, '') + '\n\n' + text : text
  const content = blocks.slice()
  content[idx] = { ...blocks[idx], text: nextText }
  return { message: { ...message, content }, changed: true }
}

/* ==================== HTTP 助手 ==================== */

function jsonSender(res) {
  return (status, body) => {
    const payload = JSON.stringify(body)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(payload),
      'cache-control': 'no-store',
    })
    res.end(payload)
  }
}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}

/* ==================== 装配 ==================== */

export function apply(ctx) {
  /* ---- 1. 注入 ---- */
  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (!decision || decision.kind === 'reject') return decision

    const sessionId = sessionIdOf(payload && payload.agent)
    const texts = modeTextsOf(selectionOf(sessionId))
    if (texts.length === 0) return decision

    const list = Array.isArray(decision.messages) ? decision.messages.slice() : []
    if (list.length === 0) return decision

    // 只改写本步最后一条人类消息，避免同一条预设被乘上多份
    let target = -1
    for (let i = list.length - 1; i >= 0; i--) {
      if (isHumanUserMessage(list[i])) { target = i; break }
    }
    if (target < 0) return decision

    try {
      let message = list[target]
      let changed = false
      for (const text of texts) {
        const result = appendText(message, text)
        message = result.message
        changed = changed || result.changed
      }
      if (!changed) return decision
      list[target] = message
      return { ...decision, messages: list }
    } catch (error) {
      ctx.logger?.warn?.(`qingshen: injection failed: ${error && error.message ? error.message : error}`)
      return decision
    }
  })

  /* ---- 2. 路由 ---- */
  let routesRegistered = false
  const ensureRoutes = () => {
    if (routesRegistered) return
    const webServer = typeof ctx.get === 'function' ? ctx.get('webServer') : undefined
    if (webServer === undefined || typeof webServer.register !== 'function') return
    routesRegistered = true

    // 2.1 会话选择
    const disposeMode = webServer.register({
      kind: 'exact',
      path: '/qingshen/mode',
      handler: async (req, res) => {
        const send = jsonSender(res)
        try {
          if (req.method === 'GET' || req.method === 'HEAD') {
            send(200, {
              selections: serializeSelections(),
              modes: config.modes.map((m) => ({ id: m.id, label: m.label })),
              defaultMode: config.default,
            })
            return
          }
          if (req.method !== 'PUT' && req.method !== 'POST') { send(405, { error: 'method-not-allowed' }); return }

          const body = await readBody(req)
          const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
          if (!sessionId) { send(400, { error: 'expected {"sessionId": string, "mode": string}' }); return }
          let rawSelection
          if (Object.hasOwn(body, 'modes')) rawSelection = body.modes
          else if (Object.hasOwn(body, 'mode')) rawSelection = typeof body.mode === 'string' ? [body.mode] : null
          if (!Array.isArray(rawSelection) || rawSelection.some((id) => typeof id !== 'string' || !config.modes.some((m) => m.id === id))) {
            send(400, { error: 'expected {"sessionId": string, "modes": string[]}' })
            return
          }

          const selected = normalizeSelection(rawSelection)
          selections.set(sessionId, selected)
          send(200, {
            applied: { sessionId, modes: selected },
            selections: serializeSelections(),
          })
        } catch (error) {
          send(500, { error: error && error.message ? error.message : String(error) })
        }
      },
    })
    ctx.effect(() => disposeMode, 'qingshen: mode route')

    // 2.2 配置读写
    const disposeConfig = webServer.register({
      kind: 'exact',
      path: '/qingshen/config',
      handler: async (req, res) => {
        const send = jsonSender(res)
        try {
          if (req.method === 'GET' || req.method === 'HEAD') {
            send(200, { default: config.default, modes: config.modes })
            return
          }
          if (req.method !== 'PUT' && req.method !== 'POST') { send(405, { error: 'method-not-allowed' }); return }

          const body = await readBody(req)
          const norm = normalize(body)
          if (!norm) { send(400, { error: 'invalid config (need >=1 mode, unique id)' }); return }
          try {
            persist(norm)
          } catch (e) {
            send(500, { error: 'write failed: ' + (e && e.message ? e.message : e) })
            return
          }
          send(200, { ok: true, default: config.default, modes: config.modes })
        } catch (error) {
          send(500, { error: error && error.message ? error.message : String(error) })
        }
      },
    })
    ctx.effect(() => disposeConfig, 'qingshen: config route')
  }
  ensureRoutes()
  try { ctx.inject(['webServer'], () => ensureRoutes()) } catch (e) { /* 忽略 */ }
}
