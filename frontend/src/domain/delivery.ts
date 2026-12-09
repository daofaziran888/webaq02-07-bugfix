/**
 * 坐标转换办理 / 成果回查 / 外业交接领取 —— 本次交付的核心业务台账。
 *
 * 关键规则（来自任务口径）：
 *  - 同一份未确认转换候选可能有多个已确认观测来源（H7 两次复测 0.015 / 0.018，原坐标不同），
 *    办理时必须显式选定「这次真正采用」的那一条观测；
 *  - 失败观测（H7 0.080 m > 2cm）是硬门禁，任何情况下都不能被采用、不能混入可交付坐标；
 *  - 采用时把观测编号、轮次、实测精度、点号、实际坐标、用途等快照写入只增台账
 *    （transform_adoption）。之后 GNSS 新精度/复测变化不得替换旧成果快照；
 *  - 用途分流：实测 <= 0.016 m → 精测放样（精测领取仍保持「待核」）；
 *    (0.016, 0.020] → 粗测（可派发、可开始）；
 *  - 外业交接按采用快照生成领取清单（handover_claim）：采用 0.015 时存在「精测放样·待核」，
 *    采用 0.018 时精测通道不予派工，只有粗测可开始 —— 两种选择实际能开始的作业不同。
 */

import type { EntryRow } from '@/data/types'
import { listRows, saveRows } from '@/data/local-store'
import { assessPrecision, FINE_STAKE_LIMIT_M } from './precision'
import { toCredential, resolveObservationCoord, candidatePointNos } from './control-assist'
import { executeTransform } from './transform'

/** 转换成果采用快照台账（localStorage 同一个键下的独立集合）。 */
export const ADOPTION_COLLECTION = 'transform_adoption'
/** 外业交接领取清单集合。 */
export const CLAIM_COLLECTION = 'handover_claim'

export type WorkType = '精测放样' | '粗测'

export interface AdoptInput {
  /** 转换候选（transform 模块行）id。 */
  transformId: number
  /** 选定的 GNSS 观测记录 id。 */
  gnssId: number
  /** 办理人（可选）。 */
  operator?: string
}

export interface AdoptResult {
  ok: boolean
  message: string
  adoption?: EntryRow
}

function nextCollectionId(rows: EntryRow[]): number {
  return Math.max(0, ...rows.map((r) => Number(r.id) || 0)) + 1
}

/** 读取全部采用快照（按写入顺序）。 */
export function listAdoptions(): EntryRow[] {
  return listRows(ADOPTION_COLLECTION).slice().sort((a, b) => Number(a.id) - Number(b.id))
}

/** 读取全部交接领取记录。 */
export function listClaims(): EntryRow[] {
  return listRows(CLAIM_COLLECTION).slice().sort((a, b) => Number(a.id) - Number(b.id))
}

/** 某条采用快照已生成的领取记录。 */
export function claimsForAdoption(adoptionId: number): EntryRow[] {
  return listClaims().filter((c) => Number(c['关联采用记录ID']) === Number(adoptionId))
}

/**
 * 办理坐标转换：为指定转换候选选定一条已确认合格观测，生成不可变成果快照，
 * 并把转换候选推进到「已确认」受理状态。
 */
export function adoptObservation(input: AdoptInput): AdoptResult {
  const transformRows = listRows('transform')
  const trans = transformRows.find((r) => Number(r.id) === Number(input.transformId))
  if (!trans) {
    return { ok: false, message: `没有找到编号为 ${input.transformId} 的坐标转换候选` }
  }

  const gnss = listRows('gnss').find((r) => Number(r.id) === Number(input.gnssId))
  if (!gnss) {
    return { ok: false, message: `没有找到 GNSS 观测记录 #${input.gnssId}` }
  }

  const credential = toCredential(gnss)

  // 受理状态门禁：只有已确认观测才能作为本次采用来源。
  if (credential.status !== '已确认') {
    return {
      ok: false,
      message: `观测 ${credential.recordNo} 当前受理状态为「${credential.status}」，只有已确认观测才能办理转换采用。`,
    }
  }

  // 精度硬门禁：统一口径，实测 > 2cm 一律拒绝（H7 0.080 在此被拦截）。
  if (!credential.assessment.passes2cm) {
    return {
      ok: false,
      message: `观测 ${credential.recordNo}（${credential.pointNo}，卫星 ${credential.satellites ?? '—'} 颗）实测精度 ${credential.meters?.toFixed(3) ?? credential.accuracyRaw} m，${credential.assessment.reason}`,
    }
  }

  const coord = credential.coord ?? resolveObservationCoord(gnss)
  if (!coord) {
    return { ok: false, message: `观测 ${credential.recordNo} 缺少可转换的原坐标（X/Y），无法生成可交付坐标。` }
  }

  // 点号必须与转换候选引用的控制点一致（候选未写明点号时退化为观测点号本身）。
  const candidatePoints = candidatePointNos(trans)
  if (candidatePoints.length > 0 && !candidatePoints.includes(credential.pointNo)) {
    return {
      ok: false,
      message: `转换候选 ${String(trans['登记编号'] ?? trans.id)} 引用点号 ${candidatePoints.join('、')}，与所选观测点号 ${credential.pointNo} 不一致。`,
    }
  }

  const transformed = executeTransform(Number(trans.id), { x: coord.x, y: coord.y })
  const workType: WorkType = credential.assessment.fineEligible ? '精测放样' : '粗测'
  const adoptions = listRows(ADOPTION_COLLECTION)
  const adoptionId = nextCollectionId(adoptions)
  const pointNo = credential.pointNo
  const resultNo = `ADOPT-${pointNo}-${String(adoptionId).padStart(4, '0')}`
  const now = new Date()
  const stampedAt = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

  // 快照：把「当时采用了哪条观测、实测精度、点号、实际坐标」原样固化。
  const adoption: EntryRow = {
    id: adoptionId,
    status: '已确认',
    pending: false,
    abnormal: false,
    登记编号: resultNo,
    成果编号: resultNo,
    转换候选编号: String(trans['登记编号'] ?? `TRAN-${trans.id}`),
    转换记录ID: Number(trans.id),
    点号: pointNo,
    采用观测编号: credential.recordNo,
    观测记录ID: credential.gnssId,
    观测轮次: credential.roundLabel,
    卫星数量: credential.satellites ?? '',
    实测精度: credential.meters !== null ? credential.meters.toFixed(3) : credential.accuracyRaw,
    精度原文: credential.accuracyRaw,
    精度标准: '0.020m(2cm)',
    精测门槛: String(FINE_STAKE_LIMIT_M),
    精度判定: credential.assessment.label,
    用途: workType,
    源坐标X: coord.x.toFixed(3),
    源坐标Y: coord.y.toFixed(3),
    坐标来源: coord.source,
    目标坐标X: transformed.x.toFixed(3),
    目标坐标Y: transformed.y.toFixed(3),
    办理人: input.operator?.trim() || String(trans['负责人'] ?? '内业员'),
    办理时间: stampedAt,
    生效版本: `snapshot-${adoptionId}`,
    附注: `转换成果采用快照：固化观测 ${credential.recordNo}（${credential.roundLabel}）的实测精度与原坐标；后续复测或新精度不得替换本成果。`,
  }
  saveRows(ADOPTION_COLLECTION, [...adoptions, adoption])

  // 转换候选本身受理为「已确认」，与采用快照对应。
  const currentTransformRows = listRows('transform')
  const nextTransformRows = currentTransformRows.map((r) =>
    Number(r.id) === Number(trans.id)
      ? { ...r, status: '已确认', pending: false, abnormal: false,
          附注: `${String(r['附注'] ?? '')}｜已采用 ${credential.recordNo}（${credential.roundLabel}，实测 ${adoption['实测精度']} m，用途：${workType}）`.trim() }
      : r,
  )
  saveRows('transform', nextTransformRows)

  return {
    ok: true,
    message: `已采用 ${credential.recordNo}（${credential.roundLabel}，12 颗卫星参考，实测 ${adoption['实测精度']} m）办理 ${pointNo} 转换：用途「${workType}」，目标坐标 (${adoption['目标坐标X']}, ${adoption['目标坐标Y']})；成果快照 ${resultNo} 已归档回查。`,
    adoption,
  }
}

export interface ClaimPackage {
  adoption: EntryRow
  claims: EntryRow[]
  /** 给界面的结论句：两种轮次下实际可开始的作业差异。 */
  outcomeText: string
  roughStartable: boolean
  fine: { available: boolean; claimStatus: string; startable: boolean; reason: string }
}

/**
 * 外业交接按某条转换采用快照办理本次领取，生成粗测/精测领取记录。
 * 幂等：同一采用快照 + 作业类型只生成一条领取记录（决策留痕不重复）。
 */
export function processHandoverClaim(adoptionId: number, operator?: string): ClaimPackage | null {
  const adoption = listAdoptions().find((a) => Number(a.id) === Number(adoptionId))
  if (!adoption) return null

  const accuracy = Number(adoption['实测精度'])
  const pointNo = String(adoption['点号'])
  const obsNo = String(adoption['采用观测编号'])
  const round = String(adoption['观测轮次'])
  const fineEligible = Number.isFinite(accuracy) && accuracy <= FINE_STAKE_LIMIT_M + 1e-9

  const claims = listClaims()
  const existing = claimsForAdoption(adoptionId)
  const nextClaims = [...claims]
  const stamp = () => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }

  const ensureClaim = (workType: WorkType, fields: Record<string, string>): EntryRow => {
    const found = nextClaims.find((c) => Number(c['关联采用记录ID']) === Number(adoptionId) && c['作业类型'] === workType)
    if (found) return found
    const id = nextCollectionId(nextClaims)
    const row: EntryRow = {
      id,
      status: fields['领取状态'] === '待核' ? '待确认' : '已确认',
      pending: fields['领取状态'] === '待核',
      abnormal: fields['领取状态'] === '不予派工',
      登记编号: `CLAIM-${pointNo}-${workType === '精测放样' ? 'F' : 'R'}-${String(id).padStart(4, '0')}`,
      作业类型: workType,
      点号: pointNo,
      关联采用记录ID: Number(adoptionId),
      关联成果编号: String(adoption['成果编号'] ?? ''),
      采用观测编号: obsNo,
      观测轮次: round,
      实测精度: String(adoption['实测精度'] ?? ''),
      领取状态: fields['领取状态'],
      开工状态: fields['开工状态'],
      办理人: operator?.trim() || String(adoption['办理人'] ?? '外业交接员'),
      办理时间: stamp(),
      附注: fields['说明'],
    }
    nextClaims.push(row)
    return row
  }

  // 粗测通道：任何满足 2cm 的采用结果都可派粗测、可开始。
  ensureClaim('粗测', {
    领取状态: '已派发',
    开工状态: '可开始',
    说明: `实测 ${adoption['实测精度']} m 满足 2 cm 要求，${pointNo} 粗测作业已按转换结果派发，外业可开始。`,
  })

  // 精测通道：只有 <=0.016m 才具备资格；且精测领取保持「待核」，不自动领取/开工。
  const fine = fineEligible
    ? {
        available: true,
        claimStatus: '待核',
        startable: false,
        reason: `实测 ${adoption['实测精度']} m ≤ 0.016 m，${pointNo} 目标坐标可正式进入精测放样；精测领取凭据保持待核，核验通过前不得开工。`,
      }
    : {
        available: false,
        claimStatus: '不予派工',
        startable: false,
        reason: `实测 ${adoption['实测精度']} m > 0.016 m 精测门槛（但 ≤ 0.020 m），${pointNo} 仅可派粗测，精测放样不予派工、不能开始。`,
      }
  ensureClaim('精测放样', {
    领取状态: fine.claimStatus,
    开工状态: fine.startable ? '可开始' : fine.claimStatus === '待核' ? '待核' : '不可开始',
    说明: fine.reason,
  })

  if (nextClaims.length !== claims.length) {
    saveRows(CLAIM_COLLECTION, nextClaims)
  }

  const savedClaims = claimsForAdoption(adoptionId)
  const outcomeText = fineEligible
    ? `采用 ${obsNo}（${round}，实测 ${adoption['实测精度']} m）：粗测可立即开始；精测放样已具备资格并生成领取单，但领取保持「待核」。`
    : `采用 ${obsNo}（${round}，实测 ${adoption['实测精度']} m）：粗测可立即开始；实测超过 0.016 m 精测门槛，精测放样不予派工，实际只能开始粗测作业。`

  return { adoption, claims: savedClaims, outcomeText, roughStartable: true, fine }
}

/** 回查某条已确认成果快照（坐标转换回查入口）。 */
export function lookupAdoption(adoptionId: number): EntryRow | null {
  return listAdoptions().find((a) => Number(a.id) === Number(adoptionId)) ?? null
}
