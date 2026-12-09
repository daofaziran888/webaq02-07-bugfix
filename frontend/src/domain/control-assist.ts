/**
 * 控制点辅助核对 —— 把 GNSS 观测整理成「精度校验凭据」交给控制点分析面板与坐标转换办理。
 *
 * 一条凭据 = 一条 GNSS 观测记录 + 统一口径的实测精度判定 + 实际受理状态 + 所附原坐标。
 * 同一控制点的多次复测（如 H7 的 0.080 / 0.015 / 0.018）各自独立成凭据，
 * 互不覆盖；只有「已确认 + 实测 ≤ 2cm」的凭据可被坐标转换引用。
 */

import type { EntryRow } from '@/data/types'
import { listRows } from '@/data/local-store'
import { assessPrecision, type PrecisionAssessment } from './precision'

export interface AttachedCoord {
  x: number
  y: number
  /** 坐标来源说明（观测记录附带字段 / 附注解析 / 控制点记坐标兜底）。 */
  source: string
}

export interface GnssCredential {
  gnssId: number
  /** GNSS 登记编号，如 GNSS-H7-R1。 */
  recordNo: string
  pointNo: string
  satellites: number | null
  accuracyRaw: string
  meters: number | null
  /** 实际受理状态（草稿/待确认/已确认/已撤回）。 */
  status: string
  /** 观测轮次标签，如「首次观测」「复测第一轮」。 */
  roundLabel: string
  /** 该观测所附的原坐标（两次复测可以不同）。 */
  coord: AttachedCoord | null
  assessment: PrecisionAssessment
  /** 是否为本次可引用的关联记录：已确认且实测满足 2cm。 */
  citable: boolean
  /** 是否为已确认但精度不合格（失败的 H7 结果）。 */
  confirmedFailed: boolean
  row: EntryRow
}

export interface ControlAssistDossier {
  pointNo: string
  controlRow: EntryRow | null
  credentials: GnssCredential[]
  citable: GnssCredential[]
  confirmedFailed: GnssCredential[]
  /** 点级结论：存在可引用凭据 → 可办理；否则给出原因。 */
  pointVerdict: 'citable' | 'failed-only' | 'pending-only' | 'no-confirmed' | 'no-gnss'
  verdictSummary: string
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const n = parseFloat(String(value ?? '').trim())
  return Number.isFinite(n) ? n : null
}

/** 从附注/坐标文本里解析坐标：支持 X=.. Y=..、`x,y`、`(x, y)`、`X：..，Y：..` 等写法。 */
export function parseCoordText(text: string): { x: number; y: number } | null {
  const source = String(text || '')
  // 1) 显式 X/Y 标签
  const xMatch = source.match(/[Xx]\s*[=:：]\s*(-?\d+(?:\.\d+)?)/)
  const yMatch = source.match(/[Yy]\s*[=:：]\s*(-?\d+(?:\.\d+)?)/)
  if (xMatch && yMatch) {
    const x = Number(xMatch[1])
    const y = Number(yMatch[1])
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y }
  }
  // 2) 两个大数逗号/空格分隔（测量坐标通常为 6~8 位/6~7 位整数带小数）
  const pair = source.match(/(-?\d{5,}(?:\.\d+)?)\s*[,，、\s]+(-?\d{5,}(?:\.\d+)?)/)
  if (pair) {
    const x = Number(pair[1])
    const y = Number(pair[2])
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y }
  }
  return null
}

/** 从附注文本里解析 `X=3845678.120 Y=482345.670` 之类的附带坐标。 */
export function parseCoordFromNote(note: string): { x: number; y: number } | null {
  return parseCoordText(note)
}

/**
 * 解析一条 GNSS 观测「所附原坐标」。
 * 优先级：记录上的 X坐标/Y坐标 字段 → 原坐标/坐标/观测坐标 等字段文本 → 附注中的坐标 → 同名控制点记坐标兜底。
 */
export function resolveObservationCoord(gnss: EntryRow): AttachedCoord | null {
  const directX = toNumber(gnss['X坐标'])
  const directY = toNumber(gnss['Y坐标'])
  if (directX !== null && directY !== null) {
    return { x: directX, y: directY, source: '观测记录所附原坐标（X坐标/Y坐标）' }
  }
  for (const key of ['原坐标', '观测坐标', '坐标']) {
    const parsed = parseCoordText(String(gnss[key] ?? ''))
    if (parsed) return { ...parsed, source: `观测记录${key}字段记载的原坐标` }
  }
  const fromNote = parseCoordText(String(gnss['附注'] ?? ''))
  if (fromNote) {
    return { ...fromNote, source: '观测附注中记载的原坐标' }
  }
  const control = listRows('control').find((c) => String(c['点号']) === String(gnss['点号']))
  if (control) {
    const cx = toNumber(control['X坐标'])
    const cy = toNumber(control['Y坐标'])
    if (cx !== null && cy !== null) {
      return { x: cx, y: cy, source: '控制点记坐标（观测未单独附坐标，兜底）' }
    }
  }
  return null
}

const ROUND_PATTERNS: Array<{ re: RegExp; label: (n: string) => string }> = [
  { re: /第\s*([0-9一二三四五六七八九十]+)\s*[轮次测]/, label: (n) => `第${n}轮复测` },
  { re: /复测\s*([0-9一二三四五六七八九十]+)/, label: (n) => `复测第${n}轮` },
  { re: /[Rr]([1-9])\b/, label: (n) => `复测第${n}轮` },
  { re: /首次|初测|第一次观测|首轮/, label: () => '首次观测' },
]

/** 推断观测轮次标签；无法识别时按同点记录顺序给「第 N 次观测」。 */
export function deriveRoundLabel(gnss: EntryRow, ordinalForPoint: number, samePointCount: number): string {
  const haystack = `${String(gnss['登记编号'] ?? '')} ${String(gnss['附注'] ?? '')}`
  for (const { re, label } of ROUND_PATTERNS) {
    const m = haystack.match(re)
    if (m) return label(m[1] ?? '')
  }
  if (samePointCount > 1) return `第${ordinalForPoint}次观测`
  return '唯一观测'
}

/** 把一条 GNSS 记录转成精度凭据。 */
export function toCredential(gnss: EntryRow, ordinal = 1, samePointCount = 1): GnssCredential {
  const assessment = assessPrecision(gnss['定位精度'])
  const status = String(gnss.status ?? '')
  return {
    gnssId: Number(gnss.id),
    recordNo: String(gnss['登记编号'] ?? `GNSS#${gnss.id}`),
    pointNo: String(gnss['点号'] ?? ''),
    satellites: toNumber(gnss['卫星数量']),
    accuracyRaw: String(gnss['定位精度'] ?? ''),
    meters: assessment.meters,
    status,
    roundLabel: deriveRoundLabel(gnss, ordinal, samePointCount),
    coord: resolveObservationCoord(gnss),
    assessment,
    citable: status === '已确认' && assessment.passes2cm,
    confirmedFailed: status === '已确认' && !assessment.passes2cm && assessment.grade !== 'unknown',
    row: gnss,
  }
}

/** 某控制点的全部 GNSS 凭据（按记录 id 排序，保留复测先后）。 */
export function credentialsForPoint(pointNo: string): GnssCredential[] {
  const rows = listRows('gnss')
    .filter((r) => String(r['点号']) === pointNo)
    .sort((a, b) => Number(a.id) - Number(b.id))
  return rows.map((row, i) => toCredential(row, i + 1, rows.length))
}

/** 构建单个控制点的辅助核对档案。 */
export function buildDossier(pointNo: string): ControlAssistDossier {
  const controlRow = listRows('control').find((c) => String(c['点号']) === pointNo) ?? null
  const credentials = credentialsForPoint(pointNo)
  const citable = credentials.filter((c) => c.citable)
  const confirmedFailed = credentials.filter((c) => c.confirmedFailed)

  let pointVerdict: ControlAssistDossier['pointVerdict']
  let verdictSummary: string
  if (citable.length > 0) {
    const best = citable.reduce((a, b) => (a.meters !== null && (b.meters === null || a.meters <= b.meters) ? a : b))
    pointVerdict = confirmedFailed.length > 0 ? 'citable' : 'citable'
    verdictSummary = `存在 ${citable.length} 份已确认且实测 ≤ 0.020 m 的合格观测（最优 ${best.assessment.label}），可交坐标转换引用；`
      + (confirmedFailed.length > 0 ? `另有 ${confirmedFailed.length} 份已确认但超限的观测（${confirmedFailed.map((c) => `${c.meters?.toFixed(3)}m`).join('、')}），已隔离不得引用。` : '全部已确认观测均满足 2 cm 要求。')
  } else if (confirmedFailed.length > 0) {
    pointVerdict = 'failed-only'
    verdictSummary = `该点已确认观测全部未通过 2 cm 要求（${confirmedFailed.map((c) => `${c.recordNo} 实测 ${c.meters?.toFixed(3)} m`).join('；')}），控制点不得引用 GNSS 辅助结果，坐标转换不得引用该点。`
  } else if (credentials.some((c) => c.status === '待确认' || c.status === '草稿')) {
    pointVerdict = 'pending-only'
    verdictSummary = '该点只有尚未受理确认的观测，需先在卫星定位页面完成确认并核对实测精度。'
  } else {
    pointVerdict = 'no-confirmed'
    verdictSummary = '该点没有已确认的 GNSS 观测，暂无精度校验凭据可供坐标转换引用。'
  }

  return { pointNo, controlRow, credentials, citable, confirmedFailed, pointVerdict, verdictSummary }
}

/**
 * 构建全部控制点（控制点记 + GNSS 中出现的点号并集）的辅助核对档案。
 * 排序：存在超限凭据或多轮复测的重点点号（如 H7）排最前，其余按点号。
 */
export function buildAllDossiers(): ControlAssistDossier[] {
  const pointSet = new Set<string>()
  for (const c of listRows('control')) {
    const p = String(c['点号'] ?? '').trim()
    if (p) pointSet.add(p)
  }
  for (const g of listRows('gnss')) {
    const p = String(g['点号'] ?? '').trim()
    if (p) pointSet.add(p)
  }
  const dossiers = [...pointSet].map(buildDossier)
  const priority = (d: ControlAssistDossier): number => {
    if (d.confirmedFailed.length > 0 && d.citable.length > 0) return 0 // 同点既有失败又有合格复测（H7 场景）
    if (d.confirmedFailed.length > 0) return 1
    if (d.credentials.length > 1) return 2
    if (d.citable.length > 0) return 3
    return 4
  }
  return dossiers.sort((a, b) => priority(a) - priority(b) || a.pointNo.localeCompare(b.pointNo, 'zh-Hans-CN'))
}

/** 解析一条转换候选记录引用了哪些控制点号（扫描该记录全部字段文本，再与已知点号取交集）。 */
export function candidatePointNos(transformRow: EntryRow): string[] {
  const known = listRows('control').map((c) => String(c['点号']))
  const gnssPoints = listRows('gnss').map((g) => String(g['点号']))
  const union = new Set([...known, ...gnssPoints])
  // 扫描整行所有字段（转换参数/附注/登记编号/自定义关联字段等），避免候选通过非标准字段挂点。
  const text = Object.values(transformRow).map((v) => String(v ?? '')).join(' ')
  const tokens = new Set<string>()
  for (const p of known) {
    if (p && text.includes(p)) tokens.add(p)
  }
  // 兜底：抽取 H7 这类「字母+数字」点号 token，且必须确实存在于控制点/GNSS 点号集合。
  const re = /[A-Za-z]{1,3}\d{1,4}/g
  for (const m of text.match(re) ?? []) {
    if (union.has(m)) tokens.add(m)
  }
  return [...tokens]
}
