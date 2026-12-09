<template>
  <section class="workflow-panel claim-panel" data-testid="handover-claim-panel">
    <header class="workflow-head">
      <h3>外业交接 · 按坐标转换结果办理本次领取</h3>
      <div class="head-actions">
        <a class="btn ghost handoff-link" data-route-link href="/transform" data-testid="handover-goto-transform">
          返回坐标转换回查成果
        </a>
        <button class="btn ghost" type="button" data-testid="claim-panel-refresh" @click="reloadAll">刷新</button>
      </div>
    </header>
    <p class="workflow-desc">
      交接以坐标转换中<strong>本次实际采用的合格观测快照</strong>为准：实测 ≤ 0.016 m 可正式进入精测放样，但精测领取保持「待核」；
      其他达到 2 cm（&gt; 0.016 m 且 ≤ 0.020 m）的坐标派给粗测。采用 0.015 m 与采用 0.018 m 时，实际能开始的作业不同。
    </p>

    <div v-if="adoptions.length === 0" class="empty-state" data-testid="claim-empty">
      暂无已确认的转换采用成果；请先在「坐标转换」页选定观测轮次并办理转换。
    </div>

    <article
      v-for="a in adoptions"
      :key="`claim-src-${a.id}`"
      class="claim-source-card"
      :data-testid="`claim-source-${a.id}`"
    >
      <div class="claim-source-head">
        <h4>
          {{ String(a['点号']) }} · 成果 {{ String(a['成果编号']) }}
          <span class="source-obs">采用 {{ String(a['采用观测编号']) }}（{{ String(a['观测轮次']) }}）｜实测 {{ String(a['实测精度']) }} m｜用途 {{ String(a['用途']) }}</span>
        </h4>
        <button
          class="btn primary"
          type="button"
          :data-testid="`claim-button-${a.id}`"
          :disabled="processingId === a.id"
          @click="onClaim(a)"
        >
          {{ processingId === a.id ? '办理中…' : '按此转换结果办理本次领取' }}
        </button>
      </div>

      <p v-if="outcomes[a.id]" class="claim-outcome" :data-testid="`claim-outcome-${a.id}`">
        {{ outcomes[a.id] }}
      </p>

      <div v-if="claimsFor(a.id).length" class="claim-table-wrap">
        <table class="data-table claim-table" :data-testid="`claim-table-${a.id}`">
          <thead>
            <tr>
              <th>领取单编号</th>
              <th>作业类型</th>
              <th>点号</th>
              <th>依据观测 / 实测精度</th>
              <th>领取状态</th>
              <th>能否开工</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="c in claimsFor(a.id)"
              :key="`claim-${c.id}`"
              :data-testid="`claim-row-${c.id}`"
              :data-work-type="String(c['作业类型'])"
              :data-claim-status="String(c['领取状态'])"
            >
              <td>{{ String(c['登记编号']) }}</td>
              <td><span class="work-type-tag" :class="c['作业类型'] === '精测放样' ? 'wt-fine' : 'wt-rough'">{{ String(c['作业类型']) }}</span></td>
              <td>{{ String(c['点号']) }}</td>
              <td>{{ String(c['采用观测编号']) }}<br /><span class="muted">{{ String(c['观测轮次']) }}｜{{ String(c['实测精度']) }} m</span></td>
              <td>
                <span class="claim-status-tag" :class="claimStatusClass(String(c['领取状态']))" data-testid="claim-status">
                  {{ String(c['领取状态']) }}
                </span>
              </td>
              <td data-testid="claim-startable">{{ String(c['开工状态']) }}</td>
              <td class="claim-note-cell">{{ String(c['附注']) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </article>

    <section v-if="allClaims.length" class="claim-all-section" data-testid="claim-all-section">
      <h3>本次领取记录总表（含未投入轮次的独立回查入口：卫星定位页按点号筛选）</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>领取单</th><th>点号</th><th>作业类型</th><th>采用观测</th><th>实测精度</th><th>领取状态</th><th>开工状态</th></tr>
          </thead>
          <tbody>
            <tr v-for="c in allClaims" :key="`all-claim-${c.id}`" :data-testid="`claim-all-row-${c.id}`">
              <td>{{ String(c['登记编号']) }}</td>
              <td>{{ String(c['点号']) }}</td>
              <td>{{ String(c['作业类型']) }}</td>
              <td>{{ String(c['采用观测编号']) }}（{{ String(c['观测轮次']) }}）</td>
              <td class="num">{{ String(c['实测精度']) }} m</td>
              <td>{{ String(c['领取状态']) }}</td>
              <td>{{ String(c['开工状态']) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { EntryRow } from '@/data/types'
import { listAdoptions, listClaims, processHandoverClaim } from '@/domain/delivery'

const adoptions = ref<EntryRow[]>(listAdoptions())
const allClaims = ref<EntryRow[]>(listClaims())
const outcomes = ref<Record<number, string>>({})
const processingId = ref<number | null>(null)

function claimsFor(adoptionId: number): EntryRow[] {
  return allClaims.value.filter((c) => Number(c['关联采用记录ID']) === Number(adoptionId))
}

function claimStatusClass(status: string): string {
  if (status === '待核') return 'cs-pending'
  if (status === '已派发') return 'cs-dispatched'
  if (status === '不予派工') return 'cs-blocked'
  return 'cs-other'
}

function onClaim(a: EntryRow) {
  processingId.value = Number(a.id)
  try {
    const pkg = processHandoverClaim(Number(a.id))
    if (pkg) {
      outcomes.value[Number(a.id)] = pkg.outcomeText
      allClaims.value = listClaims()
    }
  } finally {
    processingId.value = null
  }
}

function reloadAll() {
  adoptions.value = listAdoptions()
  allClaims.value = listClaims()
}

defineExpose({ reloadAll })
</script>

<style scoped>
.workflow-panel { margin: 14px 0; border: 1px solid var(--border); border-radius: 10px; background: #fff; padding: 14px 16px; }
.workflow-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.head-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.handoff-link { text-decoration: none; display: inline-flex; align-items: center; }
.workflow-head h3 { margin: 0; font-size: 16px; }
.workflow-desc { margin: 8px 0 12px; font-size: 12.5px; line-height: 1.7; color: var(--muted); }
.claim-source-card { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; margin: 12px 0; background: #fafcf9; }
.claim-source-head { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
.claim-source-head h4 { margin: 0; font-size: 14px; line-height: 1.7; }
.source-obs { display: block; font-weight: 400; font-size: 12px; color: var(--muted); }
.claim-outcome { margin: 10px 0 4px; padding: 9px 12px; border-radius: 8px; background: #eef4ff; border: 1px solid #c7d8f5; font-size: 13px; line-height: 1.7; color: #1e3a5f; }
.claim-table-wrap { margin-top: 10px; overflow-x: auto; }
.claim-table { font-size: 12.5px; }
.claim-table th, .claim-table td { font-size: 12px; white-space: normal; min-width: 8em; }
.claim-note-cell { min-width: 22em; color: #334155; line-height: 1.6; }
.muted { color: var(--muted); font-size: 11px; }
.num { font-family: 'IBM Plex Mono', monospace; text-align: right; }
.work-type-tag, .claim-status-tag { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 700; white-space: nowrap; }
.wt-fine { background: #dcfce7; color: #166534; }
.wt-rough { background: #fef3c7; color: #92400e; }
.cs-pending { background: #fff7ed; color: #c2410c; border: 1px solid #fdba74; }
.cs-dispatched { background: #dcfce7; color: #166534; }
.cs-blocked { background: #fee2e2; color: #991b1b; }
.cs-other { background: #e5e7eb; color: #374151; }
.claim-all-section { margin-top: 18px; border-top: 1px solid var(--border); padding-top: 12px; }
.claim-all-section h3 { font-size: 14px; }
</style>
