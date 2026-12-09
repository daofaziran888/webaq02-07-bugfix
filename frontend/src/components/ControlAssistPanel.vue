<template>
  <div class="assist-body" data-testid="control-assist-body">
    <p class="criteria-banner" data-testid="precision-criteria">
      判定口径（已修正）：以卫星定位记录的<strong>实测定位精度（米）</strong>对照本次
      <strong>2 厘米（≤ 0.020 m）</strong>要求，卫星数量仅作观测条件参考，不再按卫星颗数判定精度等级。
      实测 ≤ 0.016 m 可进入<strong>精测放样</strong>；(0.016, 0.020] m 可派<strong>粗测</strong>；
      &gt; 0.020 m（如 H7 的 0.080 m）判定<strong>不合格</strong>，不得作为可引用记录交坐标转换。
    </p>

    <div v-if="focusDossiers.length" class="focus-list" data-testid="focus-points">
      <article
        v-for="d in focusDossiers"
        :key="`focus-${d.pointNo}`"
        class="focus-card"
        :data-testid="`focus-card-${d.pointNo}`"
        :class="{ 'focus-failed': d.confirmedFailed.length > 0 }"
      >
        <h4>
          重点核对：控制点 {{ d.pointNo }}
          <span class="focus-verdict" :class="`verdict-${d.pointVerdict}`">{{ d.verdictSummary }}</span>
        </h4>
        <ul class="focus-rounds">
          <li
            v-for="c in d.credentials"
            :key="c.gnssId"
            :data-testid="`h7-credential-${c.gnssId}`"
            :data-citable="String(c.citable)"
            :data-verdict="c.assessment.grade"
            class="focus-round"
            :class="{
              'round-fine': c.assessment.grade === 'fine',
              'round-rough': c.assessment.grade === 'rough',
              'round-rejected': c.assessment.grade === 'rejected',
            }"
          >
            <span class="round-title">{{ c.roundLabel }}｜{{ c.recordNo }}</span>
            <span class="round-meta">
              卫星 {{ c.satellites ?? '—' }} 颗（参考）｜
              实测精度 <strong>{{ c.meters !== null ? `${c.meters.toFixed(3)} 米` : c.accuracyRaw }}</strong>
              ｜受理状态：<strong data-testid="credential-status">{{ c.status }}</strong>
              ｜判定：<strong>{{ c.assessment.label }}</strong>
              ｜<span :class="c.citable ? 'cite-yes' : 'cite-no'">{{ c.citable ? '可引用（精度校验凭据）' : '不可引用' }}</span>
              <template v-if="c.coord">｜所附原坐标 ({{ c.coord.x.toFixed(3) }}, {{ c.coord.y.toFixed(3) }})</template>
            </span>
          </li>
        </ul>
      </article>
    </div>

    <div class="assist-toolbar">
      <label class="assist-filter">
        <span>按点号筛选凭据</span>
        <input
          v-model="keyword"
          type="text"
          data-testid="assist-point-filter"
          placeholder="例如 H7"
        />
      </label>
      <button class="btn ghost" type="button" data-testid="assist-quick-h7" @click="keyword = 'H7'">
        只看 H7
      </button>
      <button class="btn ghost" type="button" data-testid="assist-reset-filter" @click="keyword = ''">
        显示全部
      </button>
      <a
        class="btn primary handoff-link"
        data-route-link
        href="/transform"
        data-testid="assist-goto-transform"
      >
        把合格凭据交坐标转换办理 →
      </a>
      <span class="assist-count" data-testid="assist-count">共 {{ filteredCredentials.length }} 条精度校验凭据</span>
    </div>

    <div class="table-scroll assist-table-scroll">
      <table class="data-table assist-table">
        <thead>
          <tr>
            <th>点号</th>
            <th>观测轮次 / 登记编号</th>
            <th>卫星数量</th>
            <th>实测精度(米)</th>
            <th>实际受理状态</th>
            <th>精度判定</th>
            <th>可引用</th>
            <th>所附原坐标 X / Y</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="c in filteredCredentials"
            :key="`cred-${c.gnssId}`"
            :data-testid="`credential-row-${c.gnssId}`"
            :data-point="c.pointNo"
            :data-status="c.status"
            :data-verdict="c.assessment.grade"
            :data-citable="String(c.citable)"
            :class="{
              'row-fine': c.assessment.grade === 'fine',
              'row-rejected': c.assessment.grade === 'rejected',
            }"
          >
            <td data-testid="credential-point">{{ c.pointNo }}</td>
            <td>{{ c.roundLabel }}<br /><span class="muted">{{ c.recordNo }}</span></td>
            <td>{{ c.satellites ?? '—' }}</td>
            <td class="num" data-testid="credential-accuracy">{{ c.meters !== null ? c.meters.toFixed(3) : c.accuracyRaw }}</td>
            <td data-testid="credential-accept-status">{{ c.status }}</td>
            <td>
              <span class="verdict-tag" :class="`tag-${c.assessment.grade}`" data-testid="credential-verdict">
                {{ c.assessment.label }}
              </span>
            </td>
            <td>
              <span :class="c.citable ? 'cite-yes' : 'cite-no'" data-testid="credential-citable">
                {{ c.citable ? '是，已交坐标转换' : '否' }}
              </span>
            </td>
            <td>
              <template v-if="c.coord">{{ c.coord.x.toFixed(3) }} / {{ c.coord.y.toFixed(3) }}<br /><span class="muted">{{ c.coord.source }}</span></template>
              <span v-else class="muted">—</span>
            </td>
          </tr>
          <tr v-if="filteredCredentials.length === 0">
            <td colspan="8" class="empty-state">没有匹配的精度校验凭据</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { buildAllDossiers, type GnssCredential } from '@/domain/control-assist'

const keyword = ref('')
const dossiers = ref(buildAllDossiers())

// 重点核对：同点存在超限记录（H7：0.080）或多轮复测的点，置顶卡片展示。
const focusDossiers = computed(() =>
  dossiers.value.filter((d) => d.confirmedFailed.length > 0 || d.credentials.length > 1),
)

const allCredentials = computed<GnssCredential[]>(() =>
  dossiers.value.flatMap((d) => d.credentials),
)

const filteredCredentials = computed(() => {
  const kw = keyword.value.trim().toUpperCase()
  const list = kw
    ? allCredentials.value.filter((c) => c.pointNo.toUpperCase().includes(kw) || c.recordNo.toUpperCase().includes(kw))
    : allCredentials.value
  // 排序：不合格 → 精测 → 粗测 → 未知，同档按点号、记录 id。
  const rank = (c: GnssCredential) =>
    c.assessment.grade === 'rejected' ? 0 : c.assessment.grade === 'fine' ? 1 : c.assessment.grade === 'rough' ? 2 : 3
  return list.slice().sort((a, b) => rank(a) - rank(b) || a.pointNo.localeCompare(b.pointNo, 'zh-Hans-CN') || a.gnssId - b.gnssId)
})

defineExpose({ refresh: () => { dossiers.value = buildAllDossiers() } })
</script>

<style scoped>
.assist-body { padding: 4px 0 8px; }
.criteria-banner {
  margin: 0 0 12px; padding: 10px 12px; border-radius: 8px;
  background: #eef4ff; border: 1px solid #c7d8f5; font-size: 13px; line-height: 1.7; color: #1e3a5f;
}
.focus-list { display: flex; flex-direction: column; gap: 10px; margin-bottom: 12px; }
.focus-card { border: 1px solid var(--border); border-left: 4px solid #b7c4d6; border-radius: 8px; padding: 10px 12px; background: #fafcf9; }
.focus-card.focus-failed { border-left-color: #d92d20; background: #fff7f6; }
.focus-card h4 { margin: 0 0 6px; font-size: 14px; line-height: 1.6; }
.focus-verdict { display: block; font-weight: 400; font-size: 12px; color: var(--muted); margin-top: 2px; }
.verdict-failed-only { color: #b42318; }
.verdict-citable { color: #166534; }
.verdict-pending-only, .verdict-no-confirmed { color: #92400e; }
.focus-rounds { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.focus-round { border-radius: 6px; padding: 8px 10px; font-size: 12.5px; line-height: 1.7; border: 1px solid var(--border); background: #fff; }
.focus-round.round-rejected { border-color: #f3b4ad; background: #fef3f2; }
.focus-round.round-fine { border-color: #a7d7bd; background: #f0faf4; }
.focus-round.round-rough { border-color: #d8c98a; background: #fdf9ec; }
.round-title { display: block; font-weight: 700; }
.round-meta { display: block; color: #334155; }
.assist-toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; margin: 6px 0 10px; }
.assist-filter { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.assist-filter input { min-width: 180px; padding: 7px 10px; border: 1px solid #9eafa4; border-radius: 6px; font: inherit; }
.assist-count { font-size: 12px; color: var(--muted); margin-left: auto; }
.handoff-link { text-decoration: none; display: inline-flex; align-items: center; }
.assist-table-scroll { max-height: 520px; overflow: auto; }
.assist-table td, .assist-table th { font-size: 12.5px; }
.num { font-family: 'IBM Plex Mono', monospace; text-align: right; }
.muted { color: var(--muted); font-size: 11px; }
.verdict-tag { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; white-space: nowrap; }
.tag-fine { background: #dcfce7; color: #166534; }
.tag-rough { background: #fef3c7; color: #92400e; }
.tag-rejected { background: #fee2e2; color: #991b1b; }
.tag-unknown { background: #e5e7eb; color: #4b5563; }
.cite-yes { color: #166534; font-weight: 700; }
.cite-no { color: #b42318; font-weight: 700; }
tr.row-rejected { background: #fff7f6; }
tr.row-fine { background: #f4fbf7; }
</style>
