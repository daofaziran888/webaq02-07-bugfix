import type { EntryRow } from '@/data/types'
import { listRows } from '@/data/local-store'
import { assessPrecision } from './precision'

export const MODULE = 'control'
export const ENTITY = '控制点记'
export const NAME = '控制点记'
export const OPERATION_TERM = "记录点号"
export const FIELDS = ["点号", "X坐标", "Y坐标", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["点号", "X坐标", "Y坐标"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"记录点号": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

/** 根据点号查询控制点坐标 */
export function getPointCoord(pointNo: string): { x: number; y: number } | null {
  const pt = listRows('control').find(r => String(r['点号']) === pointNo)
  if (!pt) return null
  const x = parseFloat(String(pt['X坐标']))
  const y = parseFloat(String(pt['Y坐标']))
  if (isNaN(x) || isNaN(y)) return null
  return { x, y }
}

/** 批量查询控制点坐标 */
export function batchCoordLookup(pointNos: string[]): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>()
  for (const pn of pointNos) {
    const coord = getPointCoord(pn)
    if (coord) result.set(pn, coord)
  }
  return result
}

/** 计算两控制点间的平面距离(米) */
export function planarDistance(pnA: string, pnB: string): number | null {
  const a = getPointCoord(pnA)
  const b = getPointCoord(pnB)
  if (!a || !b) return null
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2)
}

/** 控制点是否已埋设标石 */
export function hasMonument(pointNo: string): boolean {
  return listRows('monument').some(r =>
    String(r['点号']) === pointNo && r.status === '已确认'
  )
}

/**
 * 控制点关联的 GNSS 精度等级（修正口径）。
 *
 * 旧实现只按卫星数量分档（>=12 即「高精度」），会把 H7 12 颗卫星但实测 0.080 m
 * 的超限观测误判为高精度。现改为以「定位精度」实测米值对照本次 2 cm（0.020 m）要求：
 *  - 取该点最新一条已确认 GNSS 观测作为点级当前判定；每条复测的独立凭据见
 *    `control-assist.buildDossier`，坐标转换办理必须显式选定具体观测轮次。
 * 返回值保留 `{ satellites, precision }` 兼容旧调用，并补充实测判定字段。
 */
export function getGnssPrecision(pointNo: string): {
  satellites: number
  precision: string
  accuracyMeters: number | null
  passes2cm: boolean
  citable: boolean
  gnssId: number | null
  recordNo: string
} | null {
  const confirmed = listRows('gnss')
    .filter(r => String(r['点号']) === pointNo && r.status === '已确认')
    .sort((a, b) => Number(b.id) - Number(a.id))
  const gnss = confirmed[0]
  if (!gnss) return null
  const sats = Number(gnss['卫星数量'])
  const assessment = assessPrecision(gnss['定位精度'])
  // 标签直接表达实测口径；卫星数仅作为参考字段返回。
  const precision = assessment.grade === 'fine'
    ? '精测级(≤1.6cm)'
    : assessment.grade === 'rough'
      ? '合格(≤2cm)'
      : assessment.grade === 'rejected'
        ? '不合格(>2cm)'
        : '精度待判读'
  return {
    satellites: Number.isNaN(sats) ? 0 : sats,
    precision,
    accuracyMeters: assessment.meters,
    passes2cm: assessment.passes2cm,
    citable: assessment.passes2cm,
    gnssId: Number(gnss.id),
    recordNo: String(gnss['登记编号'] ?? ''),
  }
}

/** 控制点归属测区查询 */
export function controlZoneName(pointNo: string): string | null {
  const zones = listRows('zone').filter(r => r.status === '已确认')
  for (const zone of zones) {
    if (String(zone['坐标范围']).includes(pointNo.slice(0, 2))) {
      return String(zone['测区名称'])
    }
  }
  return null
}