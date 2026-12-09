// @ts-nocheck
/**
 * webaq02 场景断言：控制点精度判定口径修正、观测轮次采用台账、
 * 精测/粗测用途分流、外业领取差异与成果快照不可变。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { saveRows, listRows } from '../data/local-store'
import {
  parseAccuracyMeters,
  assessPrecision,
  CONTROL_PRECISION_LIMIT_M,
  FINE_STAKE_LIMIT_M,
} from '../domain/precision'
import { buildDossier, credentialsForPoint, candidatePointNos, parseCoordText } from '../domain/control-assist'
import { getGnssPrecision } from '../domain/control'
import { flowGnssControlAssist } from '../domain/cross-module'
import {
  adoptObservation,
  processHandoverClaim,
  listAdoptions,
  listClaims,
  ADOPTION_COLLECTION,
  CLAIM_COLLECTION,
} from '../domain/delivery'

function h7Scenario() {
  const gnss = [
    {
      id: 1, status: '已确认', pending: false, abnormal: false,
      点号: 'H7', 卫星数量: 12, 定位精度: '0.080',
      登记编号: 'GNSS-H7-000', 负责人: '接收员', 生效版本: 'v1',
      附注: 'H7 首次观测（超限）',
    },
    {
      id: 2, status: '已确认', pending: false, abnormal: false,
      点号: 'H7', 卫星数量: 12, 定位精度: '0.015',
      登记编号: 'GNSS-H7-R1', 负责人: '复测员甲', 生效版本: 'v2',
      X坐标: '3845678.120', Y坐标: '482345.670',
      附注: 'H7 第一次复测，所附原坐标 A',
    },
    {
      id: 3, status: '已确认', pending: false, abnormal: false,
      点号: 'H7', 卫星数量: 12, 定位精度: '0.018',
      登记编号: 'GNSS-H7-R2', 负责人: '复测员乙', 生效版本: 'v2',
      X坐标: '3845678.135', Y坐标: '482345.682',
      附注: 'H7 第二次复测，所附原坐标 B',
    },
  ]
  const control = [
    {
      id: 1, status: '已确认', pending: false, abnormal: false,
      点号: 'H7', X坐标: '3845678.128', Y坐标: '482345.676',
      登记编号: 'CONT-H7', 负责人: '控制点管理员', 生效版本: 'v3', 附注: '北岭测区 H7',
    },
  ]
  const transform = [
    {
      id: 1, status: '待确认', pending: true, abnormal: false,
      源坐标系: 'CGCS2000', 目标系: "Xi'an80",
      转换参数: 'H7 转换计划（七参数，引用 H7；未指定观测轮次）',
      登记编号: 'TRAN-H7-PLAN', 负责人: '内业员', 生效版本: 'draft',
      附注: '同一份未确认转换候选，两个 H7 复测来源',
    },
  ]
  return { gnss, control, transform }
}

function seedScenario() {
  const s = h7Scenario()
  saveRows('gnss', s.gnss)
  saveRows('control', s.control)
  saveRows('transform', s.transform)
  saveRows(ADOPTION_COLLECTION, [])
  saveRows(CLAIM_COLLECTION, [])
}

beforeEach(seedScenario)

describe('精度解析与统一判定口径', () => {
  it('兼容米/厘米/毫米与带单位文本', () => {
    expect(parseAccuracyMeters('0.080')).toBeCloseTo(0.08, 9)
    expect(parseAccuracyMeters('0.015 米')).toBeCloseTo(0.015, 9)
    expect(parseAccuracyMeters('8cm')).toBeCloseTo(0.08, 9)
    expect(parseAccuracyMeters('15mm')).toBeCloseTo(0.015, 9)
    expect(parseAccuracyMeters(0.018)).toBeCloseTo(0.018, 9)
    expect(parseAccuracyMeters('卫星定位样例1')).toBeNull()
  })

  it('同样 12 颗卫星：0.015 通过且为精测级，0.018 为粗测级，0.080 不通过', () => {
    const r15 = assessPrecision('0.015')
    const r18 = assessPrecision('0.018')
    const r80 = assessPrecision('0.080')
    expect(CONTROL_PRECISION_LIMIT_M).toBe(0.02)
    expect(FINE_STAKE_LIMIT_M).toBe(0.016)
    expect(r15.passes2cm).toBe(true)
    expect(r15.fineEligible).toBe(true)
    expect(r15.grade).toBe('fine')
    expect(r18.passes2cm).toBe(true)
    expect(r18.fineEligible).toBe(false)
    expect(r18.grade).toBe('rough')
    expect(r80.passes2cm).toBe(false)
    expect(r80.grade).toBe('rejected')
    expect(r80.label).toContain('不合格')
  })

  it('边界值 0.016 属于精测门槛，0.020 属于 2cm 合格', () => {
    expect(assessPrecision('0.016').fineEligible).toBe(true)
    expect(assessPrecision('0.020').passes2cm).toBe(true)
    expect(assessPrecision('0.020').fineEligible).toBe(false)
    expect(assessPrecision('0.021').passes2cm).toBe(false)
  })
})

describe('控制点辅助核对档案', () => {
  it('H7 三条复测各自独立成凭据，0.080 被隔离为已确认失败', () => {
    const d = buildDossier('H7')
    expect(d.credentials).toHaveLength(3)
    expect(d.citable.map((c) => c.recordNo).sort()).toEqual(['GNSS-H7-R1', 'GNSS-H7-R2'])
    expect(d.confirmedFailed.map((c) => c.recordNo)).toEqual(['GNSS-H7-000'])
    const failed = d.confirmedFailed[0]
    expect(failed.citable).toBe(false)
    expect(failed.status).toBe('已确认')
    expect(failed.assessment.label).not.toContain('高精度')
    // 两次复测所附原坐标不同且被正确解析
    const r1 = credentialsForPoint('H7').find((c) => c.recordNo === 'GNSS-H7-R1')
    const r2 = credentialsForPoint('H7').find((c) => c.recordNo === 'GNSS-H7-R2')
    expect(r1.coord?.x).toBeCloseTo(3845678.12, 3)
    expect(r2.coord?.y).toBeCloseTo(482345.682, 3)
    expect(r1.coord).not.toEqual(r2.coord)
  })

  it('getGnssPrecision 不再按卫星数把 0.080 判成高精度', () => {
    // 最新已确认记录是 R2(0.018)；点级口径返回实测判定而非卫星档
    const g = getGnssPrecision('H7')
    expect(g).not.toBeNull()
    expect(g!.satellites).toBe(12)
    expect(g!.accuracyMeters).toBeCloseTo(0.018, 9)
    expect(g!.precision).toContain('合格')
    // 直接核对 0.080 那条记录的判定
    const failed = credentialsForPoint('H7').find((c) => c.recordNo === 'GNSS-H7-000')!
    expect(failed.assessment.passes2cm).toBe(false)
    expect(failed.assessment.label).toContain('不合格')
  })

  it('转换候选能解析出 H7 点号', () => {
    const trans = listRows('transform')[0]
    expect(candidatePointNos(trans)).toContain('H7')
  })

  it('跨模块 Flow6 摘要包含实测精度与受理状态，失败项挂 pending 且排最前', () => {
    const outputs = flowGnssControlAssist()
    const h7Outputs = outputs.filter((o) => o.summary.includes('H7'))
    const failed = h7Outputs.find((o) => o.summary.includes('0.080'))!
    expect(failed.status).toBe('pending')
    expect(failed.summary).toContain('0.080')
    expect(failed.summary).toContain('已确认')
    expect(failed.summary).toContain('不合格')
    expect(failed.summary).not.toContain('高精度(≤2cm)')
    // 排序后第一条即失败的 H7（或其他 pending）
    expect(outputs[0].status).toBe('pending')
    const r1 = h7Outputs.find((o) => o.summary.includes('0.015'))!
    expect(r1.status).toBe('linked')
    expect(r1.summary).toContain('精测级')
  })
})

describe('坐标转换采用台账与硬门禁', () => {
  it('拒绝采用 0.080 失败观测，且不产生成果快照', () => {
    const r = adoptObservation({ transformId: 1, gnssId: 1 })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('0.080')
    expect(listAdoptions()).toHaveLength(0)
    // 转换候选保持待确认
    expect(listRows('transform')[0].status).toBe('待确认')
  })

  it('采用 0.015：生成精测放样快照，固化观测/精度/点号/实际坐标，并受理候选', () => {
    const r = adoptObservation({ transformId: 1, gnssId: 2, operator: '内业员' })
    expect(r.ok).toBe(true)
    const a = listAdoptions()[0]
    expect(a['点号']).toBe('H7')
    expect(a['采用观测编号']).toBe('GNSS-H7-R1')
    expect(a['观测轮次']).toContain('第一轮')
    expect(String(a['实测精度'])).toBe('0.015')
    expect(a['用途']).toBe('精测放样')
    expect(String(a['源坐标X'])).toBe('3845678.120')
    expect(String(a['源坐标Y'])).toBe('482345.670')
    expect(Number(a['目标坐标X'])).not.toBeCloseTo(3845678.12, 6) // 经过转换模型
    expect(listRows('transform')[0].status).toBe('已确认')
  })

  it('采用 0.018：用途为粗测，坐标取自 R2 所附原坐标', () => {
    const r = adoptObservation({ transformId: 1, gnssId: 3 })
    expect(r.ok).toBe(true)
    const a = listAdoptions()[0]
    expect(a['采用观测编号']).toBe('GNSS-H7-R2')
    expect(String(a['实测精度'])).toBe('0.018')
    expect(a['用途']).toBe('粗测')
    expect(String(a['源坐标X'])).toBe('3845678.135')
    expect(String(a['源坐标Y'])).toBe('482345.682')
  })

  it('成果快照不可变：事后修改 GNSS 新精度，回查仍显示当时采用的 0.015 与原坐标', () => {
    adoptObservation({ transformId: 1, gnssId: 2 })
    // 复测数据后来被改写（新精度替换了原记录值）
    const gnss = listRows('gnss').map((g) =>
      Number(g.id) === 2 ? { ...g, 定位精度: '0.006', X坐标: '3900000.000' } : g,
    )
    saveRows('gnss', gnss)
    const snapshot = listAdoptions()[0]
    expect(String(snapshot['实测精度'])).toBe('0.015')
    expect(String(snapshot['源坐标X'])).toBe('3845678.120')
    expect(String(snapshot['采用观测编号'])).toBe('GNSS-H7-R1')
    // 独立回查当前观测则能看到新值（未投入/后续复测可独立回查）
    const current = credentialsForPoint('H7').find((c) => c.gnssId === 2)!
    expect(current.meters).toBeCloseTo(0.006, 9)
  })
})

describe('外业交接领取分流', () => {
  it('采用 0.015：粗测可开始，精测领取保持待核', () => {
    adoptObservation({ transformId: 1, gnssId: 2 })
    const pkg = processHandoverClaim(1)!
    expect(pkg).not.toBeNull()
    const claims = listClaims()
    const rough = claims.find((c) => c['作业类型'] === '粗测')!
    const fine = claims.find((c) => c['作业类型'] === '精测放样')!
    expect(rough['领取状态']).toBe('已派发')
    expect(rough['开工状态']).toBe('可开始')
    expect(fine['领取状态']).toBe('待核')
    expect(fine['开工状态']).toBe('待核')
    expect(pkg.fine.available).toBe(true)
    expect(pkg.fine.startable).toBe(false)
    expect(pkg.outcomeText).toContain('待核')
    // 重复办理幂等，不产生重复领取单
    processHandoverClaim(1)
    expect(listClaims()).toHaveLength(2)
  })

  it('采用 0.018：只有粗测可开始，精测不予派工', () => {
    adoptObservation({ transformId: 1, gnssId: 3 })
    const pkg = processHandoverClaim(1)!
    const claims = listClaims()
    const rough = claims.find((c) => c['作业类型'] === '粗测')!
    const fine = claims.find((c) => c['作业类型'] === '精测放样')!
    expect(rough['开工状态']).toBe('可开始')
    expect(fine['领取状态']).toBe('不予派工')
    expect(fine['开工状态']).toBe('不可开始')
    expect(pkg.fine.available).toBe(false)
    expect(pkg.outcomeText).toContain('只能开始粗测')
  })

  it('0.080 失败观测根本无法进入交接（无采用快照）', () => {
    const r = adoptObservation({ transformId: 1, gnssId: 1 })
    expect(r.ok).toBe(false)
    expect(processHandoverClaim(999)).toBeNull()
  })

  it('坐标文本兼容 X=/Y= 与 “大数,大数” 两种附带坐标写法', () => {
    expect(parseCoordText('原坐标 X=3845678.120 Y=482345.670')).toEqual({ x: 3845678.12, y: 482345.67 })
    expect(parseCoordText('坐标 (3845678.135, 482345.682)')).toEqual({ x: 3845678.135, y: 482345.682 })
    expect(parseCoordText('无关文本')).toBeNull()
  })

  it('同一候选在同一台账中先后采用 R1、R2：两条快照并存且各自领取分流正确', () => {
    const a1 = adoptObservation({ transformId: 1, gnssId: 2 })
    const a2 = adoptObservation({ transformId: 1, gnssId: 3 })
    expect(a1.ok && a2.ok).toBe(true)
    const all = listAdoptions()
    expect(all).toHaveLength(2)
    expect(all.map((a) => String(a['实测精度']))).toEqual(['0.015', '0.018'])
    const p1 = processHandoverClaim(1)!
    const p2 = processHandoverClaim(2)!
    const fine1 = listClaims().filter((c) => Number(c['关联采用记录ID']) === 1 && c['作业类型'] === '精测放样')[0]
    const fine2 = listClaims().filter((c) => Number(c['关联采用记录ID']) === 2 && c['作业类型'] === '精测放样')[0]
    expect(fine1['领取状态']).toBe('待核')
    expect(fine2['领取状态']).toBe('不予派工')
    expect(p1.outcomeText).toContain('待核')
    expect(p2.outcomeText).toContain('只能开始粗测')
  })
})
