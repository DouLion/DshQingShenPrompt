/**
 * 请神 —— 浏览器半身
 *
 * 1) 把当前会话选择的模式告诉宿主（/qingshen/mode）
 * 2) 「+」按钮：新增/编辑/删除模式，写回 modes.json（/qingshen/config）
 *
 * 真正的文本注入完全在 Host 侧 agent/pre-step 完成，输入框一个字符都不碰。
 *
 * 主题适配：DSH 的 --sys-color-* 变量挂在 body/根元素上，注入点不一定能继承；
 * 所以运行时探测（读变量 → 探针解析成 rgb → 判亮度），读不到再退回系统偏好。
 */
window.__ModuleLoader__.load({
  id: 'dsh-qingshen',
  factory: require => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const { createElement: h, useState, useEffect, useRef } = React

    // 兜底列表：服务端 GET 拿不到时用；正常情况下按钮由服务端返回的 modes 渲染
    const FALLBACK_MODES = [
      { id: 'zhangfei', label: '张飞' },
      { id: 'zhugeliang', label: '诸葛亮' },
    ]
    const MODE_ENDPOINT = '/qingshen/mode'
    const CONFIG_ENDPOINT = '/qingshen/config'

    /* ==================== 主题探测 ==================== */

    function resolveColor(value) {
      try {
        const probe = document.createElement('div')
        probe.style.position = 'absolute'
        probe.style.left = '-9999px'
        probe.style.backgroundColor = value
        document.body.appendChild(probe)
        const resolved = getComputedStyle(probe).backgroundColor
        probe.remove()
        return resolved
      } catch (e) {
        return ''
      }
    }

    function luminanceOf(rgb) {
      const m = String(rgb).match(/\d+(\.\d+)?/g)
      if (!m || m.length < 3) return -1
      const r = Number(m[0]); const g = Number(m[1]); const b = Number(m[2])
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
    }

    function isDarkMode() {
      try {
        for (const el of [document.documentElement, document.body]) {
          if (!el) continue
          const raw = getComputedStyle(el).getPropertyValue('--sys-color-surface3').trim()
          if (!raw) continue
          const lum = luminanceOf(resolveColor(raw))
          if (lum >= 0) return lum < 0.5
        }
      } catch (e) { /* ignore */ }
      return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
    }

    const PALETTE = {
      dark: {
        barBg: '#20242a', barBorder: '#3a4048', inputBg: '#16191d',
        caption: '#9aa1ab', btnColor: '#c9ced6',
        onBg: '#3b6dbd', onColor: '#ffffff',
        diag: '#6b7280', danger: '#e5a0a0',
      },
      light: {
        barBg: '#ffffff', barBorder: '#d0d5dd', inputBg: '#f9fafb',
        caption: '#475467', btnColor: '#344054',
        onBg: '#2563eb', onColor: '#ffffff',
        diag: '#98a2b3', danger: '#d92d20',
      },
    }

    function useIsDark() {
      const [dark, setDark] = useState(() => isDarkMode())
      useEffect(() => {
        const onChange = () => setDark(isDarkMode())
        const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
        if (mq) {
          if (mq.addEventListener) mq.addEventListener('change', onChange)
          else if (mq.addListener) mq.addListener(onChange)
        }
        const obs = new MutationObserver(onChange)
        for (const el of [document.documentElement, document.body]) {
          if (el) obs.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
        }
        return () => {
          if (mq) {
            if (mq.removeEventListener) mq.removeEventListener('change', onChange)
            else if (mq.removeListener) mq.removeListener(onChange)
          }
          obs.disconnect()
        }
      }, [])
      return dark
    }

    /* ==================== 样式 ==================== */

    const WRAP_COL = {
      width: '100%',
      maxWidth: 'var(--dsh-composer-card-max-width, 952px)',
      margin: '0 auto',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-end',
      paddingRight: 2,
      marginBottom: 6,
    }

    const barStyle = (C) => ({
      display: 'flex', alignItems: 'center', gap: 8,
      padding: '4px 6px', borderRadius: 10,
      border: `1px solid ${C.barBorder}`,
      background: C.barBg,
      fontSize: 12, lineHeight: '20px', userSelect: 'none', opacity: 0.95,
    })

    const btnStyle = (C, on, disabled = false) => ({
      border: 'none', borderRadius: 7, padding: '3px 12px', fontSize: 12,
      lineHeight: '18px', cursor: disabled ? 'wait' : 'pointer',
      opacity: disabled ? 0.55 : 1,
      ...(on
        ? { fontWeight: 600, background: C.onBg, color: C.onColor }
        : { background: 'transparent', color: C.btnColor }),
    })

    const plusStyle = (C, disabled = false) => ({
      border: `1px solid ${C.barBorder}`, borderRadius: 7,
      width: 22, height: 22, lineHeight: '18px',
      fontSize: 14, cursor: disabled ? 'wait' : 'pointer', opacity: disabled ? 0.55 : 1, padding: 0,
      background: 'transparent', color: C.caption,
    })

    const panelStyle = (C) => ({
      width: 340, marginTop: 6, padding: 10,
      borderRadius: 10, border: `1px solid ${C.barBorder}`,
      background: C.barBg, textAlign: 'left',
    })

    const chipStyle = (C, on) => ({
      border: 'none', borderRadius: 6, padding: '2px 8px',
      fontSize: 11, cursor: 'pointer',
      background: on ? C.onBg : 'transparent',
      color: on ? C.onColor : C.btnColor,
      fontWeight: on ? 600 : 400,
    })

    const inputStyle = (C) => ({
      width: '100%', boxSizing: 'border-box',
      background: C.inputBg, color: C.btnColor,
      border: `1px solid ${C.barBorder}`, borderRadius: 6,
      padding: '4px 8px', fontSize: 12, outline: 'none',
      fontFamily: 'inherit',
    })

    const primaryBtn = (C) => ({
      border: 'none', borderRadius: 6, padding: '4px 12px',
      fontSize: 12, cursor: 'pointer',
      background: C.onBg, color: C.onColor, fontWeight: 600,
    })

    const ghostBtn = (C) => ({
      border: `1px solid ${C.barBorder}`, borderRadius: 6, padding: '4px 12px',
      fontSize: 12, cursor: 'pointer',
      background: 'transparent', color: C.btnColor,
    })

    const dangerBtn = (C) => ({
      border: `1px solid ${C.danger}`, borderRadius: 6, padding: '4px 12px',
      fontSize: 12, cursor: 'pointer',
      background: 'transparent', color: C.danger,
    })

    const labelStyle = (C) => ({ fontSize: 11, color: C.caption, margin: '8px 0 4px' })

    const statusStyle = (C, color = C.caption) => ({
      marginLeft: 'auto', fontSize: 11, whiteSpace: 'nowrap', color,
    })

    const retryStyle = (C) => ({
      ...statusStyle(C, C.danger),
      border: 'none', background: 'transparent', padding: 0,
      cursor: 'pointer', textDecoration: 'underline', fontFamily: 'inherit',
    })

    /* ==================== 工具 ==================== */

    function normalizeModes(list) {
      return (Array.isArray(list) ? list : [])
        .filter((m) => m && typeof m.id === 'string' && m.id)
        .map((m) => ({
          id: m.id,
          label: typeof m.label === 'string' && m.label ? m.label : m.id,
          prompt: typeof m.prompt === 'string' ? m.prompt : '',
        }))
    }

    function normalizeSelection(value, modes) {
      const raw = Array.isArray(value) ? value : (typeof value === 'string' ? [value] : [])
      const selected = new Set(raw)
      return modes.filter((m) => selected.has(m.id)).map((m) => m.id)
    }

    async function fetchConfig() {
      const res = await fetch(CONFIG_ENDPOINT, { credentials: 'same-origin' })
      if (!res.ok) throw new Error('read ' + res.status)
      const data = await res.json()
      const modes = normalizeModes(data.modes)
      const dflt = typeof data.default === 'string' && modes.some((m) => m.id === data.default)
        ? data.default
        : (modes[0] && modes[0].id) || ''
      return { default: dflt, modes }
    }

    async function putConfig(cfg) {
      const res = await fetch(CONFIG_ENDPOINT, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ default: cfg.default, modes: cfg.modes }),
      })
      if (!res.ok) throw new Error('save ' + res.status)
      return res.json()
    }

    /* ==================== 组件 ==================== */

    function QingshenBar(props) {
      const sessionId = (props.session && (props.session.id || props.session.sessionId))
        || props.sessionId
        || ''
      const dark = useIsDark()
      const C = PALETTE[dark ? 'dark' : 'light']

      const [modes, setModes] = useState(FALLBACK_MODES)
      const [selectedIds, setSelectedIds] = useState([])
      const [loadedSessionId, setLoadedSessionId] = useState(null)
      const [savingSelection, setSavingSelection] = useState(false)
      const [diag, setDiag] = useState('加载中…')
      const [loadVersion, setLoadVersion] = useState(0)
      const selectedIdsRef = useRef([])
      const requestSeq = useRef(0)
      const selectionReady = loadedSessionId === sessionId

      const [panelOpen, setPanelOpen] = useState(false)
      const [cfg, setCfg] = useState({ default: '', modes: [] })
      const [selId, setSelId] = useState('')   // '' = 新建
      const [label, setLabel] = useState('')
      const [prompt, setPrompt] = useState('')
      const [busy, setBusy] = useState(false)

      // 挂载时读一次：模式列表 + 当前选择
      useEffect(() => {
        let cancelled = false
        const seq = ++requestSeq.current
        selectedIdsRef.current = []
        setSelectedIds([])
        setLoadedSessionId(null)
        setSavingSelection(false)
        setDiag('加载中…')
        ;(async () => {
          try {
            const res = await fetch(MODE_ENDPOINT, { credentials: 'same-origin' })
            if (cancelled || seq !== requestSeq.current) return
            if (!res.ok) { setDiag('读取失败'); return }
            const data = await res.json()
            if (cancelled || seq !== requestSeq.current) return

            const list = normalizeModes(data.modes)
            const fallback = list.length ? list : FALLBACK_MODES.map((m) => ({ ...m, prompt: '' }))
            setModes(fallback)

            const dflt = data.defaultMode && fallback.some((m) => m.id === data.defaultMode)
              ? data.defaultMode
              : fallback[0].id
            const hasCurrent = !!data.selections && Object.hasOwn(data.selections, sessionId)
            const nextIds = normalizeSelection(hasCurrent ? data.selections[sessionId] : [dflt], fallback)
            selectedIdsRef.current = nextIds
            setSelectedIds(nextIds)
            setLoadedSessionId(sessionId)
            setDiag(nextIds.length ? '已保存' : '未选择（不追加）')
          } catch (e) {
            if (!cancelled && seq === requestSeq.current) setDiag('读取失败')
          }
        })()
        return () => { cancelled = true }
      }, [sessionId, loadVersion])

      const toggle = async (id) => {
        if (savingSelection || !selectionReady) return
        const previousIds = selectedIdsRef.current
        const nextIds = previousIds.includes(id)
          ? previousIds.filter((item) => item !== id)
          : modes.filter((m) => m.id === id || previousIds.includes(m.id)).map((m) => m.id)
        const seq = ++requestSeq.current
        selectedIdsRef.current = nextIds
        setSelectedIds(nextIds)
        setSavingSelection(true)
        setDiag('保存中…')
        try {
          const res = await fetch(MODE_ENDPOINT, {
            method: 'PUT',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, modes: nextIds }),
          })
          if (seq !== requestSeq.current) return
          if (!res.ok) {
            selectedIdsRef.current = previousIds
            setSelectedIds(previousIds)
            setDiag('保存失败，已恢复')
            return
          }
          const data = await res.json().catch(() => null)
          if (seq !== requestSeq.current) return
          const confirmed = normalizeSelection((data && data.applied && data.applied.modes) || nextIds, modes)
          selectedIdsRef.current = confirmed
          setSelectedIds(confirmed)
          setDiag(confirmed.length ? '已保存' : '未选择（不追加）')
        } catch (e) {
          if (seq !== requestSeq.current) return
          selectedIdsRef.current = previousIds
          setSelectedIds(previousIds)
          setDiag('网络错误，已恢复')
        } finally {
          if (seq === requestSeq.current) setSavingSelection(false)
        }
      }

      const startEdit = (m) => {
        setSelId(m.id)
        setLabel(m.label)
        setPrompt(typeof m.prompt === 'string' ? m.prompt : '')
      }
      const startNew = () => { setSelId(''); setLabel(''); setPrompt('') }

      const openPanel = async () => {
        if (!selectionReady || savingSelection) return
        setPanelOpen(true)
        setBusy(false)
        try {
          const c = await fetchConfig()
          setCfg(c)
          if (c.modes.length) {
            const target = c.modes.find((m) => m.id === c.default) || c.modes[0]
            startEdit(target)
          } else {
            startNew()
          }
        } catch (e) {
          setCfg({ default: FALLBACK_MODES[0].id, modes: FALLBACK_MODES.map((m) => ({ ...m, prompt: '' })) })
          startNew()
        }
      }

      /** 用服务端返回的配置刷新条形栏 */
      const applyServerConfig = (data) => {
        const list = normalizeModes(data.modes)
        setCfg({ default: data.default || (list[0] && list[0].id) || '', modes: list })
        setModes(list.map((m) => ({ id: m.id, label: m.label })))
        const nextIds = normalizeSelection(selectedIdsRef.current, list)
        selectedIdsRef.current = nextIds
        setSelectedIds(nextIds)
        setDiag(nextIds.length ? '已保存' : '未选择（不追加）')
      }

      const save = async () => {
        const name = label.trim()
        if (!name) { setDiag('名称不能为空'); return }
        setBusy(true)
        try {
          let nextModes
          if (selId) {
            nextModes = cfg.modes.map((m) => (m.id === selId ? { ...m, label: name, prompt } : m))
          } else {
            if (cfg.modes.some((m) => m.id === name)) { setDiag('已存在同名模式'); setBusy(false); return }
            nextModes = [...cfg.modes, { id: name, label: name, prompt }]
          }
          const data = await putConfig({ default: cfg.default, modes: nextModes })
          applyServerConfig(data)
          setPanelOpen(false)
          setSelId('')
        } catch (e) {
          setDiag('保存失败')
        }
        setBusy(false)
      }

      const remove = async () => {
        if (!selId) return
        if (cfg.modes.length <= 1) { setDiag('至少保留一个模式'); return }
        setBusy(true)
        try {
          const nextModes = cfg.modes.filter((m) => m.id !== selId)
          const dflt = cfg.default === selId ? nextModes[0].id : cfg.default
          const data = await putConfig({ default: dflt, modes: nextModes })
          applyServerConfig(data)
          setPanelOpen(false)
          setSelId('')
        } catch (e) {
          setDiag('删除失败')
        }
        setBusy(false)
      }

      const panel = panelOpen
        ? h('div', { style: panelStyle(C) },
            h('div', { style: { display: 'flex', alignItems: 'center', marginBottom: 6 } },
              h('span', { style: { fontSize: 12, color: C.caption } }, '模式设置'),
              h('button', {
                type: 'button',
                style: { marginLeft: 'auto', border: 'none', background: 'transparent', color: C.caption, cursor: 'pointer', fontSize: 14, lineHeight: 1 },
                onClick: () => setPanelOpen(false),
              }, '×')),

            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 4 } },
              ...cfg.modes.map((m) =>
                h('button', {
                  key: m.id,
                  type: 'button',
                  style: chipStyle(C, selId === m.id),
                  onClick: () => startEdit(m),
                }, m.label)),
              h('button', {
                key: '__new',
                type: 'button',
                style: chipStyle(C, selId === ''),
                onClick: startNew,
              }, '+ 新增')),

            h('div', { style: labelStyle(C) }, '名称'),
            h('input', {
              style: inputStyle(C),
              value: label,
              placeholder: '按钮显示的名字',
              onChange: (e) => setLabel(e.target.value),
            }),

            h('div', { style: labelStyle(C) }, '提示词（留空 = 不追加）'),
            h('textarea', {
              style: { ...inputStyle(C), height: 72, resize: 'vertical', lineHeight: '18px' },
              value: prompt,
              onChange: (e) => setPrompt(e.target.value),
            }),

            h('div', { style: { display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-end' } },
              selId
                ? h('button', { type: 'button', style: dangerBtn(C), disabled: busy, onClick: remove }, '删除')
                : null,
              h('button', { type: 'button', style: ghostBtn(C), disabled: busy, onClick: () => setPanelOpen(false) }, '取消'),
              h('button', { type: 'button', style: primaryBtn(C), disabled: busy, onClick: save }, '保存')),
          )
        : null

      return h('div', { style: WRAP_COL },
        h('div', { style: barStyle(C), title: '可多选：发送时按顺序追加所选模式的指令', 'aria-busy': savingSelection },
          h('span', { style: { marginRight: 2, color: C.caption } }, '请神 · 可多选'),
          ...modes.map((m) => {
            const selected = selectedIds.includes(m.id)
            return h('button', {
              key: m.id,
              type: 'button',
              style: btnStyle(C, selected, !selectionReady || savingSelection),
              'aria-pressed': selected,
              'aria-disabled': !selectionReady || savingSelection || undefined,
              disabled: !selectionReady,
              onClick: () => toggle(m.id),
            }, selected ? m.label + ' ✓' : m.label)
          }),
          h('button', {
            type: 'button',
            style: plusStyle(C, !selectionReady || savingSelection),
            'aria-disabled': !selectionReady || savingSelection || undefined,
            disabled: !selectionReady,
            title: '管理模式（新增/编辑/删除）',
            onClick: openPanel,
          }, '+'),
          selectionReady
            ? h('span', {
                role: 'status',
                'aria-live': 'polite',
                style: statusStyle(C, /失败|错误|不能为空|已存在/.test(diag) ? C.danger : C.caption),
              }, diag)
            : (diag === '读取失败'
                ? h('button', {
                    type: 'button',
                    'aria-live': 'polite',
                    style: retryStyle(C),
                    onClick: () => setLoadVersion((v) => v + 1),
                  }, '读取失败，重试')
                : h('span', { role: 'status', 'aria-live': 'polite', style: statusStyle(C) }, '加载中…')),
        ),
        panel,
      )
    }

    const inject = ['slots']

    function apply(ctx) {
      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'qingshen',
        order: 10,
        inject: () => ({}),
      }, QingshenBar))
    }

    exports.apply = apply
    exports.inject = inject
    exports.name = 'qingshen'
    return module.exports
  },
})
