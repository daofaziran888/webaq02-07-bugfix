/**
 * 控制点辅助核对 —— 精度判定统一口径（本次修正后的唯一标准）。
 *
 * 旧口径按「卫星数量」判定精度等级（>=12 颗即“高精度(≤2cm)”），
 * 导致 H7 12 颗卫星但实测 0.080 m 的不合格观测被误判为高精度并可被坐标转换引用。
 *
 * 新口径：
 *  1. 以 GNSS 记录的「定位精度」实测值（米）为准，卫星数量只作观测条件参考；
 *  2. 实测误差 <= CONTROL_PRECISION_LIMIT_M (0.020 m / 2 cm) 才满足本次控制点点位精度要求，
 *     只有「已确认」且达标的观测才是可引用的关联记录（精度校验凭据）；
 *  3. 实测误差 <= FINE_STAKE_LIMIT_M (0.016 m) 的目标坐标可进入「精测放样」用途；
 *     其余达到 2 cm 要求（(0.016, 0.020]）的坐标只能派「粗测」；
 *  4. > 0.020 m（如 0.080 m）判定不合格，不得进入坐标转换可交付坐标。
 */

/** 本次控制点辅助核对 / 坐标转换引用的精度要求：2 厘米（米）。 */
export const CONTROL_PRECISION_LIMIT_M = 0.02

/** 精测放样用途的实测误差门槛：0.016 米（米）。 */
export const FINE_STAKE_LIMIT_M = 0.016

/** 判定结果三档：精测级 / 粗测合格级 / 超限不合格。 */
export type PrecisionGrade = 'fine' | 'rough' | 'rejected' | 'unknown'

export interface PrecisionAssessment {
  /** 解析出的实测精度（米）；无法判读时为 null。 */
  meters: number | null
  /** 原始字段值（字符串形式）。 */
  raw: string
  /** 是否满足 2 cm 精度要求。 */
  passes2cm: boolean
  /** 是否达到精测放样门槛（<= 0.016 m）。 */
  fineEligible: boolean
  /** 档位。 */
  grade: PrecisionGrade
  /** 面向界面的判定标签（含实测口径，不再使用卫星数推断）。 */
  label: string
  /** 判定说明 / 凭据结论。 */
  reason: string
}

const EPS = 1e-9

/**
 * 把「定位精度」字段解析为米。
 * 兼容：0.080、"0.080"、"0.080m"、"0.080 米"、"8cm"、"8 厘米"、"20mm"、"20 毫米"、"≤0.02"。
 * 像「卫星定位样例1」这类含中文说明的非数值文本返回 null，避免把样例编号误当精度。
 */
export function parseAccuracyMeters(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : null
  }
  const text = String(value).trim()
  if (!text) return null

  const lower = text.toLowerCase()
  const numMatch = text.match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)
  if (!numMatch) return null
  const num = Number(numMatch[0])
  if (!Number.isFinite(num) || num < 0) return null

  // 1) 显式单位：按单位换算。
  if (/毫米|mm/.test(lower)) return num / 1000
  if (/厘米|公分|cm/.test(lower)) return num / 100
  if (/米/.test(text) || /(^|[^a-z])m([^a-z]|$)/.test(lower)) return num

  // 2) 无单位时，只有整个字段就是一个数值（允许 ≤/< /≈ 等前缀与空白）才按米处理；
  //    否则视为含说明文字，不可靠判读。
  const bareNumeric = /^[≤<>=≈~±\s]*-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\s*$/.test(text)
  if (bareNumeric) return num

  return null
}

/** 规范化为三位小数的米文字（0.08 -> "0.080"）。 */
export function formatMeters(meters: number | null, digits = 3): string {
  if (meters === null || !Number.isFinite(meters)) return '—'
  return meters.toFixed(digits)
}

/**
 * 按统一口径评估一条 GNSS 观测的实测精度。
 * @param value 记录的「定位精度」字段
 */
export function assessPrecision(value: unknown): PrecisionAssessment {
  const raw = value === null || value === undefined ? '' : String(value)
  const meters = parseAccuracyMeters(value)

  if (meters === null) {
    return {
      meters: null,
      raw,
      passes2cm: false,
      fineEligible: false,
      grade: 'unknown',
      label: '精度无法判读',
      reason: `定位精度「${raw || '空'}」无法解析为米，不能作为精度校验凭据引用。`,
    }
  }

  const measured = formatMeters(meters)
  if (meters > CONTROL_PRECISION_LIMIT_M + EPS) {
    return {
      meters,
      raw,
      passes2cm: false,
      fineEligible: false,
      grade: 'rejected',
      label: `不合格（实测 ${measured} m > 0.020 m）`,
      reason: `实测精度 ${measured} 米超过本次 2 厘米（0.020 m）要求，判定不通过，不得作为可引用观测进入坐标转换。`,
    }
  }

  if (meters <= FINE_STAKE_LIMIT_M + EPS) {
    return {
      meters,
      raw,
      passes2cm: true,
      fineEligible: true,
      grade: 'fine',
      label: `精测级（实测 ${measured} m ≤ 0.016 m）`,
      reason: `实测精度 ${measured} 米满足 2 厘米要求且不超过 0.016 米精测门槛，可作为合格观测引用，目标坐标可正式进入精测放样（领取仍需待核）。`,
    }
  }

  return {
    meters,
    raw,
    passes2cm: true,
    fineEligible: false,
    grade: 'rough',
    label: `合格·粗测级（实测 ${measured} m ≤ 0.020 m）`,
    reason: `实测精度 ${measured} 米满足本次 2 厘米（0.020 m）要求，但大于 0.016 米精测门槛，可引用并派给粗测，不能进入精测放样。`,
  }
}

/** 判定该精度档位对应的交付用途。 */
export function usageForAssessment(a: PrecisionAssessment): '精测放样' | '粗测' | null {
  if (!a.passes2cm) return null
  return a.fineEligible ? '精测放样' : '粗测'
}

/**
 * 从任意文本（如转换参数、附注）中提取疑似控制点号 token。
 * 优先匹配已知控制点号集合；找不到时返回原始 token 候选。
 */
export function extractPointTokens(text: string, knownPointNos: string[] = []): string[] {
  const source = String(text || '')
  const hits = new Set<string>()
  for (const point of knownPointNos) {
    if (point && source.includes(String(point))) hits.add(String(point))
  }
  // 形如 H7、H07、K12 的点号 token（字母+数字），以及中文“点 H7”写法。
  const tokenRe = /[A-Za-z]{1,3}\d{1,4}(?:[-_轮]?[A-Za-z0-9]{0,3})?/g
  for (const m of source.match(tokenRe) ?? []) {
    const token = m.replace(/[轮次]$/, '')
    if (token.length >= 2) hits.add(token)
  }
  return [...hits]
}

/** 判断点号是否指向 H7（兼容 H7 / H7点 / “H7-1” 之外的写法；H70 不算 H7）。 */
export function isH7Point(pointNo: unknown): boolean {
  const text = String(pointNo ?? '').trim().toUpperCase()
  if (!text) return false
  if (text === 'H7') return true
  return /(^|[^A-Z0-9])H7(?![0-9])/.test(text)
}
