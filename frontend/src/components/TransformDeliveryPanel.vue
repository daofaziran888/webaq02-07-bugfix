<template>
  <section class="workflow-panel" data-testid="transform-delivery-panel">
    <header class="workflow-head">
      <h3>坐标转换办理 · 观测轮次选定与成果回查</h3>
      <p class="workflow-desc">
        同一份转换候选可能有多个已确认观测来源（如 H7 两次复测 0.015 m / 0.018 m，所附原坐标不同）。
        办理时必须选定<strong>本次真正采用的已确认观测</strong>；实测 &gt; 0.020 m 的失败观测（H7 0.080 m）
        硬拦截，不能混入可交付坐标。采用后生成只增的成果快照，供后续回查当时采用的观测、实测精度与点号。
      </p>
      <button class="btn ghost" type="button" data-testid="transform-panel-refresh" @click="reloadAll">刷新</button>
    </header>

    <div v-if="candidates.length === 0" class="empty-state">
      没有可办理的转换候选（转换记录的「转换参数」中需包含控制点号，如 H7）。
    </div>

    <article
      v-for="cand in candidates"
      :key="`cand-${cand.trans.id}`"
      class="candidate-card"
      :data-testid="`candidate-card-${cand.trans.id}`"
    >
      <div class="candidate-head">
        <h4>
          转换候选 {{ String(cand.trans['登记编号'] ?? `TRAN-${cand.trans.id}`) }}
          <span class="candidate-route">{{ String(cand.trans['源坐标系']) }} → {{ String(cand.trans['目标系']) }}</span>
        </h4>
        <span class="status-pill" :data-testid="`candidate-status-${cand.trans.id}`" :data-status="cand.trans.status">
          当前受理状态：{{ cand.trans.status }}
        </span>
      </div>
      <p class="candidate-params">转换参数：{{ String(cand.trans['转换参数']) }}</p>
      <p class="candidate-note" v-if="cand.trans['附注']">附注：{{ String(cand.trans['附注']) }}</p>

      <div class="round-section">
        <h5>本次可引用的已确认合格观测（请选择一个观测轮次）</h5>
        <div v-if="cand.selectable.length === 0" class="empty-state">
          该候选引用的点号没有「已确认且实测 ≤ 0.020 m」的观测，不能办理转换。
        </div>
        <label
          v-for="c in cand.selectable"
          :key="c.gnssId"
          class="round-option"
          :class="{ selected: selected[cand.trans.id] === c.gnssId }"
        >
          <input
            type="radio"
            :name="`adopt-obs-${cand.trans.id}`"
            :value="c.gnssId"
            :checked="selected[cand.trans.id] === c.gnssId"
            data-testid="obs-radio"
            :data-gnss-id="c.gnssId"
            @change="selectRound(cand.trans.id, c.gnssId)"
          />
          <span class="round-option-body" :data-testid="`obs-option-${c.gnssId}`">
            <span class="round-option-title">
              {{ c.pointNo }} · {{ c.roundLabel }} · {{ c.recordNo }}
              <span class="verdict-tag" :class="`tag-${c.assessment.grade}`">{{ c.assessment.label }}</span>
            </span>
            <span class="round-option-meta">
              卫星 {{ c.satellites ?? '—' }} 颗（参考）｜实测精度
              <strong data-testid="obs-accuracy">{{ c.meters?.toFixed(3) }} m</strong>
              ｜受理状态「{{ c.status }}」
              <template v-if="c.coord">
                ｜所附原坐标 <strong>({{ c.coord.x.toFixed(3) }}, {{ c.coord.y.toFixed(3) }})</strong>
                （{{ c.coord.source }}）
              </template>
              ｜交付用途：<strong>{{ c.assessment.fineEligible ? '精测放样（≤0.016m）' : '粗测（≤2cm）' }}</strong>
            </span>
          </span>
        </label>

        <div v-if="cand.blocked.length" class="blocked-list" data-testid="blocked-observations">
          <h5>精度校验未通过 / 未受理的关联记录（不得选择、不得混入交付）</h5>
          <div
            v-for="c in cand.blocked"
            :key="`block-${c.gnssId}`"
            class="blocked-item"
            :data-testid="`obs-blocked-${c.gnssId}`"
            :data-reason="c.assessment.grade"
          >
            <span>{{ c.pointNo }} · {{ c.roundLabel }} · {{ c.recordNo }}</span>
            <span>实测精度 <strong>{{ c.meters !== null ? `${c.meters.toFixed(3)} m` : c.accuracyRaw }}</strong>
              ｜受理状态「{{ c.status }}」｜{{ c.assessment.label }}
            </span>
          </div>
        </div>

        <div class="adopt-actions">
          <button
            class="btn primary"
            type="button"
            :data-testid="`adopt-button-${cand.trans.id}`"
            :disabled="selected[cand.trans.id] === undefined || adoptingId === cand.trans.id"
            @click="onAdopt(cand)"
          >
            {{ adoptingId === cand.trans.id ? '办理中…' : '采用所选观测办理转换' }}
          </button>
          <span v-if="messages[cand.trans.id]" class="adopt-message" :class="{ ok: messages[cand.trans.id]?.ok }" data-testid="adopt-message">
            {{ messages[cand.trans.id]?.text }}
          </span>
        </div>
      </div>
    </article>

    <section class="lookup-section" data-testid="adoption-lookup-section">
      <div class="lookup-head">
        <h3>坐标转换回查 · 已确认成果快照</h3>
        <a class="btn primary handoff-link" data-route-link href="/handover" data-testid="transform-goto-handover">
          按转换结果去外业交接办理领取 →
        </a>
      </div>
      <p class="workflow-desc" data-testid="snapshot-note">
        每条成果固化办理当时采用的观测编号、观测轮次、实测精度、点号与实际坐标；后续复测或新精度不会偷偷替换原成果。
        未投入的复测仍可在「卫星定位」页面按点号独立回查。
      </p>
      <div v-if="adoptions.length === 0" class="empty-state" data-testid="adoption-empty">
        尚未办理任何观测采用；选择上方合格观测后，这里会出现可回查的已确认成果。
      </div>
      <div class="table-scroll">
        <table class="data-table lookup-table" data-testid="adoption-lookup">
          <thead>
            <tr>
              <th>成果编号</th>
              <th>转换候选</th>
              <th>点号</th>
              <th>当时采用观测</th>
              <th>实测精度</th>
              <th>用途</th>
              <th>采用时原坐标 X / Y</th>
              <th>转换后目标坐标 X / Y</th>
              <th>办理时间</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="a in adoptions"
              :key="`adopt-${a.id}`"
              :data-testid="`adoption-row-${a.id}`"
            >
              <td data-testid="adoption-result-no">{{ String(a['成果编号']) }}</td>
              <td>{{ String(a['转换候选编号']) }}</td>
              <td data-testid="adoption-point">{{ String(a['点号']) }}</td>
              <td data-testid="adoption-observation">
                {{ String(a['采用观测编号']) }}<br /><span class="muted">{{ String(a['观测轮次']) }}</span>
              </td>
              <td class="num" data-testid="adoption-accuracy">{{ String(a['实测精度']) }} m</td>
              <td><span class="verdict-tag" :class="a['用途'] === '精测放样' ? 'tag-fine' : 'tag-rough'">{{ String(a['用途']) }}</span></td>
              <td class="num">{{ String(a['源坐标X']) }} / {{ String(a['源坐标Y']) }}</td>
              <td class="num">{{ String(a['目标坐标X']) }} / {{ String(a['目标坐标Y']) }}</td>
              <td class="muted">{{ String(a['办理时间']) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { candidatePointNos, credentialsForPoint, type GnssCredential } from '@/domain/control-assist'
import { adoptObservation, listAdoptions } from '@/domain/delivery'

const emit = defineEmits<{ (e: 'changed'): void }>()

interface Candidate {
  trans: EntryRow
  points: string[]
  selectable: GnssCredential[]
  blocked: GnssCredential[]
}

const transformRows = ref<EntryRow[]>(listRows('transform'))
const adoptions = ref<EntryRow[]>(listAdoptions())
const selected = ref<Record<number, number>>({})
const messages = ref<Record<number, { ok: boolean; text: string } | undefined>>({})
const adoptingId = ref<number | null>(null)

const candidates = computed<Candidate[]>(() => {
  return transformRows.value
    .map((trans) => {
      const points = candidatePointNos(trans)
      const creds = points.flatMap((p) => credentialsForPoint(p))
      // 去重（同一观测可能被多个点 token 命中）。
      const seen = new Set<number>()
      const all = creds.filter((c) => {
        if (seen.has(c.gnssId)) return false
        seen.add(c.gnssId)
        return true
      })
      return {
        trans,
        points,
        selectable: all.filter((c) => c.citable),
        blocked: all.filter((c) => !c.citable),
      }
    })
    // 只展示能关联到控制点/观测的候选；纯样例文本候选不进入办理面板。
    .filter((c) => c.points.length > 0 && (c.selectable.length > 0 || c.blocked.length > 0))
})

function selectRound(transId: number, gnssId: number) {
  selected.value[transId] = gnssId
  messages.value[transId] = undefined
}

function onAdopt(cand: Candidate) {
  const gnssId = selected.value[cand.trans.id]
  if (gnssId === undefined) return
  adoptingId.value = Number(cand.trans.id)
  try {
    const result = adoptObservation({ transformId: Number(cand.trans.id), gnssId })
    messages.value[Number(cand.trans.id)] = { ok: result.ok, text: result.message }
    if (result.ok) {
      adoptions.value = listAdoptions()
      transformRows.value = listRows('transform')
      emit('changed')
    }
  } finally {
    adoptingId.value = null
  }
}

function reloadAll() {
  transformRows.value = listRows('transform')
  adoptions.value = listAdoptions()
}

defineExpose({ reloadAll })
</script>

<style scoped>
.workflow-panel { margin: 14px 0; border: 1px solid var(--border); border-radius: 10px; background: #fff; padding: 14px 16px; }
.workflow-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px; }
.workflow-head h3, .lookup-section h3 { margin: 0 0 6px; font-size: 16px; }
.workflow-desc { margin: 0 0 10px; font-size: 12.5px; line-height: 1.7; color: var(--muted); flex-basis: 100%; }
.candidate-card { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; margin: 12px 0; background: #fafcf9; }
.candidate-head { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; }
.candidate-head h4 { margin: 0; font-size: 14.5px; }
.candidate-route { font-weight: 400; color: var(--muted); font-size: 12.5px; margin-left: 8px; }
.status-pill { font-size: 12px; padding: 3px 10px; border-radius: 999px; background: #e5e7eb; color: #374151; white-space: nowrap; }
.status-pill[data-status='待确认'] { background: #fef3c7; color: #92400e; }
.status-pill[data-status='已确认'] { background: #dcfce7; color: #166534; }
.status-pill[data-status='草稿'] { background: #e0e7ff; color: #3730a3; }
.candidate-params, .candidate-note { font-size: 12.5px; margin: 6px 0; color: #334155; word-break: break-all; }
.round-section h5 { margin: 10px 0 8px; font-size: 13px; color: #192e27; }
.round-option { display: flex; gap: 10px; align-items: flex-start; border: 1px solid var(--border); border-radius: 8px; padding: 10px; margin: 8px 0; background: #fff; cursor: pointer; }
.round-option.selected { border-color: var(--brand); box-shadow: 0 0 0 2px color-mix(in srgb, var(--brand) 22%, transparent); background: #f5f9ff; }
.round-option input { margin-top: 4px; width: 16px; height: 16px; flex-shrink: 0; }
.round-option-body { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; line-height: 1.6; }
.round-option-title { font-weight: 700; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.round-option-meta { color: #334155; }
.blocked-list { margin-top: 10px; border: 1px dashed #f0a89e; border-radius: 8px; padding: 8px 10px; background: #fff7f6; }
.blocked-list h5 { margin: 2px 0 6px; color: #991b1b; }
.blocked-item { display: flex; flex-wrap: wrap; gap: 4px 12px; justify-content: space-between; font-size: 12px; padding: 4px 0; border-bottom: 1px solid #fde2de; }
.blocked-item:last-child { border-bottom: none; }
.adopt-actions { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-top: 12px; }
.adopt-message { font-size: 12.5px; color: #b42318; line-height: 1.6; flex: 1; min-width: 240px; }
.adopt-message.ok { color: #166534; }
.lookup-section { margin-top: 18px; border-top: 1px solid var(--border); padding-top: 12px; }
.lookup-head { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
.lookup-head h3 { margin: 0; }
.handoff-link { text-decoration: none; display: inline-flex; align-items: center; }
.lookup-table { font-size: 12.5px; }
.lookup-table td, .lookup-table th { font-size: 12px; white-space: nowrap; }
.lookup-table .num { text-align: right; font-family: 'IBM Plex Mono', monospace; }
.muted { color: var(--muted); font-size: 11px; }
.verdict-tag { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; white-space: nowrap; font-weight: 600; }
.tag-fine { background: #dcfce7; color: #166534; }
.tag-rough { background: #fef3c7; color: #92400e; }
.tag-rejected { background: #fee2e2; color: #991b1b; }
.tag-unknown { background: #e5e7eb; color: #4b5563; }
</style>
