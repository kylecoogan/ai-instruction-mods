import { atom, read, update } from 'claude-code'
import type { Engine, Register, SessionCost, SessionRateLimit } from 'claude-code'

import type { ChatSpend, Level, Pace } from '../types'

const HOUR = 60 * 60 * 1000
const WINDOWS: Record<string, { ms: number; label: string }> = {
  five_hour: { ms: 5 * HOUR, label: '5h' },
  seven_day: { ms: 7 * 24 * HOUR, label: 'wk' },
}

// Ahead of pace by this much is "warm" / "hot".
const WARM = 1.2
const HOT = 1.5
// Early in a window one big turn swings the ratio wildly, so stay quiet until
// there's enough usage to mean something.
const MIN_PERCENT = 8

const paces = atom({ plugin: 'usage-pace', key: 'paces' } as const, [])
const chat = atom({ plugin: 'usage-pace', key: 'chat' } as const, {})
const lastLevels = atom({ plugin: 'usage-pace', key: 'lastLevels' } as const, {})
const isHidden = atom({ plugin: 'usage-pace', key: 'isHidden' } as const, false)

const RANK: Record<Level, number> = { ok: 0, warm: 1, hot: 2 }

function measure(limit: SessionRateLimit, now: number): Pace | null {
  const win = WINDOWS[limit.kind]
  if (!win || !limit.resetsAt) return null
  const resetAt = Date.parse(limit.resetsAt)
  if (Number.isNaN(resetAt)) return null

  const msToReset = Math.max(0, resetAt - now)
  const elapsedMs = Math.min(win.ms, Math.max(win.ms * 0.01, win.ms - msToReset))
  const percentElapsed = (elapsedMs / win.ms) * 100
  const pct = limit.percentUsed
  const ratio = pct / percentElapsed

  const ratePerMs = pct / elapsedMs
  const msLeftAtRate = ratePerMs > 0 ? (100 - pct) / ratePerMs : Infinity
  const msToEmpty = msLeftAtRate < msToReset ? Math.max(0, msLeftAtRate) : null

  let level: Level = 'ok'
  if (pct >= 90) level = 'hot'
  else if (pct >= MIN_PERCENT && ratio >= HOT) level = 'hot'
  else if (pct >= MIN_PERCENT && ratio >= WARM) level = 'warm'

  return {
    kind: limit.kind,
    label: win.label,
    percentUsed: pct,
    percentElapsed,
    ratio,
    level,
    msToReset,
    msToEmpty,
  }
}

function dur(ms: number): string {
  const mins = Math.round(ms / 60000)
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  if (h < 48) return `${h}h ${mins % 60}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

function short(p: Pace, spent: number): string {
  const mark = p.level === 'hot' ? '🔥' : p.level === 'warm' ? '⚠' : ''
  return `${mark}${p.label} ${Math.round(p.percentUsed)}% (${pts(spent)}) ${p.ratio.toFixed(1)}×`
}

function sentence(p: Pace): string {
  const head = `${p.label === 'wk' ? 'Weekly' : '5-hour'} limit is at ${Math.round(p.percentUsed)}% with only ${Math.round(p.percentElapsed)}% of the window gone (${p.ratio.toFixed(1)}× sustainable pace).`
  return p.msToEmpty !== null
    ? `${head} At this rate you run out in ~${dur(p.msToEmpty)}, ${dur(p.msToReset - p.msToEmpty)} before it resets.`
    : `${head} Resets in ${dur(p.msToReset)}.`
}

const TIPS = [
  'Use /clear between unrelated tasks so old context isn\'t resent every turn.',
  'Use /compact when a long session is mostly history.',
  'Pick a lighter model or lower effort for simple edits and questions.',
  'Batch small asks into one prompt instead of many quick back-and-forths.',
  'Point Claude at specific files rather than asking it to explore the whole repo.',
]

function pts(n: number): string {
  return `+${n < 10 ? n.toFixed(1).replace(/\.0$/, '') : Math.round(n)}%`
}

function usd(cost: SessionCost | undefined): string {
  return cost ? `$${cost.usd.toFixed(2)}` : '—'
}

// Adds what each window moved since the last reading; a drop means the window
// reset, so everything on the new reading counts as this chat's.
function track(was: Record<string, ChatSpend>, list: Pace[]): Record<string, ChatSpend> {
  const now: Record<string, ChatSpend> = { ...was }
  for (const p of list) {
    const one = was[p.kind]
    now[p.kind] = !one
      ? { prev: p.percentUsed, spent: 0 }
      : {
          prev: p.percentUsed,
          spent: one.spent + (p.percentUsed >= one.prev ? p.percentUsed - one.prev : p.percentUsed),
        }
  }

  return now
}

async function refresh($: Engine, limits: SessionRateLimit[], cost: SessionCost | undefined) {
    const now = await $.clock.now()
    const list = limits.map(l => measure(l, now)).filter((p): p is Pace => p !== null)
    await update($, paces, () => list)
    const spent = await update($, chat, was => track(was, list))

    const parts = [...list.map(p => short(p, spent[p.kind]?.spent ?? 0)), usd(cost)]
    $.ui.status(parts.join(' · '))

    const before = await read($, lastLevels)
    const after: Record<string, Level> = {}
    for (const p of list) {
      after[p.kind] = p.level
      if (RANK[p.level] > RANK[before[p.kind] ?? 'ok']) {
        $.ui.toast(
          p.level === 'hot'
            ? `🔥 Slow down — ${sentence(p)}`
            : `⚠ Heads up — ${p.label} usage is ${p.ratio.toFixed(1)}× ahead of pace.`,
          { timeoutMs: 9000 },
        )
        if (p.level === 'hot') await update($, isHidden, () => false)
      }
    }
  await update($, lastLevels, () => after)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'pace',
      description: 'Show how fast you are using your 5-hour and weekly limits',
    })
    const usage = await $.session.usage()
    await refresh($, usage.rateLimits, usage.cost)

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits') || e.changed.includes('cost')) {
      await refresh($, e.rateLimits, e.cost)
    }

    return next(e)
  })

  on('command.run', { command: 'pace' }, async $ => {
    const usage = await $.session.usage()
    await refresh($, usage.rateLimits, usage.cost)
    const list = await read($, paces)
    const spent = await read($, chat)
    await update($, isHidden, () => false)

    const chatLines = [
      '',
      'This chat:',
      ...list.map(
        p =>
          `• Used ${pts(spent[p.kind]?.spent ?? 0)} of your ${p.label === 'wk' ? 'weekly' : '5-hour'} limit`,
      ),
      `• API-equivalent cost: ${usd(usage.cost)}`,
    ]

    if (list.length === 0) {
      return {
        text: [
          'No rate-limit reading yet. Limits show up after your first response on a Claude subscription.',
          ...chatLines,
        ].join('\n'),
      }
    }

    const lines = list.map(p => {
      const verdict =
        p.level === 'hot' ? 'TOO FAST' : p.level === 'warm' ? 'a bit fast' : 'healthy'
      return `• ${sentence(p)}  → ${verdict}`
    })
    const anyFast = list.some(p => p.level !== 'ok')

    return {
      text: [
        'Usage pace (1.0× = you finish the window right as it resets):',
        ...lines,
        ...chatLines,
        ...(anyFast ? ['', 'Ways to ease off:', ...TIPS.map(t => `  - ${t}`)] : ['', 'You\'re pacing well. 👍']),
      ].join('\n'),
    }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const hot = (await read($, paces)).filter(p => p.level === 'hot')
    if (e.props.hasSurvey || hot.length === 0 || (await read($, isHidden))) {
      return next(e)
    }

    const { Box, Button, Text } = $.ui.resolve(e)

    return (
      <Box>
        <Text color="yellow">
          🔥 Slow down:{' '}
          {hot
            .map(p => `${p.label} ${p.ratio.toFixed(1)}× pace${p.msToEmpty !== null ? `, out in ~${dur(p.msToEmpty)}` : ''}`)
            .join(' · ')}
        </Text>
        <Text dimColor> /pace </Text>
        <Button key="hide" label="×" onPress={() => update($, isHidden, () => true)} />
      </Box>
    )
  })
}
