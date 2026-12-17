<template>
  <div v-loading="perspective === 'production' && loading" class="nb-page" element-loading-background="rgba(4,9,21,.72)">
    <header class="nb-header">
      <div class="nb-brand">
        <div class="nb-logo"><el-icon :size="22"><DataAnalysis /></el-icon></div>
        <div class="nb-title">
          <h1>新看板 · {{ currentScene.label }}</h1>
          <div class="nb-sub">SMART ERP · LIVE BOARD</div>
        </div>
      </div>

      <nav class="nb-tabs">
        <button
          v-for="scene in scenes"
          :key="scene.key"
          class="nb-tab"
          :class="{ 'is-active': perspective === scene.key }"
          @click="perspective = scene.key"
        >
          <el-icon :size="13"><component :is="scene.icon" /></el-icon>
          {{ scene.label }}
        </button>
      </nav>

      <div class="nb-header-right">
        <span class="nb-live"><i />实时</span>
        <div class="nb-clock">
          <b>{{ clockTime }}</b>
          <span>{{ clockDate }}</span>
        </div>
        <button class="nb-icon-btn" :class="{ 'is-spinning': refreshing }" title="刷新" @click="refreshCurrent">
          <el-icon :size="15"><Refresh /></el-icon>
        </button>
        <button class="nb-icon-btn nb-screen-btn" :title="$tt(isFullscreen ? '退出全屏' : '大屏')" @click="toggleFullscreen">
          <el-icon :size="15"><FullScreen /></el-icon>
          <span>{{ isFullscreen ? $tt('退出全屏') : $tt('大屏') }}</span>
        </button>
      </div>
    </header>

    <div class="nb-toolbar">
      <div class="nb-period">
        <button
          v-for="item in periods"
          :key="item.value"
          :class="{ 'is-active': period === item.value }"
          @click="period = item.value"
        >{{ item.label }}</button>
      </div>
      <div class="nb-toolbar-right">
        <span>更新 {{ lastUpdated || '—' }}</span>
        <span v-if="activeErrors.length" class="is-warn">{{ activeErrors.length }} 个数据源延迟</span>
      </div>
    </div>

    <template v-if="perspective === 'production'">
      <div class="nb-hero-grid">
        <div
          v-for="(card, index) in heroCards"
          :key="card.label"
          class="nb-hero"
          :style="{ '--i': index, '--tone': card.tone, '--tone-soft': card.soft }"
        >
          <div class="nb-hero-label">
            <el-icon><component :is="card.icon" /></el-icon>
            {{ card.label }}
          </div>
          <div class="nb-hero-value" :class="card.valueClass">{{ card.display }}</div>
          <div class="nb-hero-foot">{{ card.foot }}</div>
        </div>
      </div>

      <div class="nb-kpi-strip">
        <span v-for="item in kpiMetrics" :key="item.label">
          {{ item.label }} <b :class="item.tone">{{ item.value }}</b>
        </span>
      </div>

      <div class="nb-prod-main">
        <div class="nb-panel nb-floor-panel">
          <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
          <div class="nb-panel-head">
            <div class="nb-panel-title">
              <i />车间现场
              
            </div>
            <div class="nb-panel-extra">
              <span class="nb-tag is-cyan">在制 {{ activeGroups.length }}</span>
              <span class="nb-tag is-rose">超期 {{ delayedGroups.length }}</span>
            </div>
          </div>
          <div class="nb-floor-wrap">
            <svg class="nb-floor-svg" viewBox="0 0 1000 520" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <pattern id="nbFloorGrid" width="38" height="38" patternUnits="userSpaceOnUse">
                  <path d="M38 0H0V38" fill="none" stroke="rgba(90,180,255,.07)" stroke-width="1" />
                </pattern>
                <linearGradient id="nbFloorSlab" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="rgba(22,50,96,.55)" />
                  <stop offset="100%" stop-color="rgba(6,18,42,.7)" />
                </linearGradient>
                <linearGradient id="nbFlowLine" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stop-color="#38e1ff" stop-opacity=".12" />
                  <stop offset="50%" stop-color="#38e1ff" stop-opacity=".7" />
                  <stop offset="100%" stop-color="#54f0c1" stop-opacity=".12" />
                </linearGradient>
                <filter id="nbGlow">
                  <feGaussianBlur stdDeviation="3" result="b" />
                  <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
              </defs>

              <rect width="1000" height="520" fill="url(#nbFloorGrid)" opacity=".65" />
              <polygon points="60,120 920,60 1020,400 190,480" fill="url(#nbFloorSlab)" stroke="rgba(90,180,255,.18)" stroke-width="1.2" />
              <polygon points="60,120 920,60 1020,400 190,480" fill="url(#nbFloorGrid)" opacity=".5" />

              <polygon
                v-for="(zone, index) in floorZones"
                :key="`zone-${index}`"
                :points="zone.points"
                :fill="zone.fill"
                :stroke="zone.stroke"
                stroke-width="1"
                stroke-dasharray="5 5"
              />
              <text
                v-for="(zone, index) in floorZones"
                :key="`zone-label-${index}`"
                :x="zone.labelX"
                :y="zone.labelY"
                :fill="zone.stroke"
                font-size="10"
                font-family="PingFang SC,Microsoft YaHei,sans-serif"
              >{{ zone.name }}</text>

              <path id="nbFlow1" d="M 170 300 C 250 280, 300 250, 360 230" fill="none" stroke="url(#nbFlowLine)" stroke-width="2" stroke-dasharray="7 9" />
              <path id="nbFlow2" d="M 620 230 C 700 220, 760 220, 840 240" fill="none" stroke="url(#nbFlowLine)" stroke-width="2" stroke-dasharray="7 9" />
              <path id="nbFlow3" d="M 420 380 C 520 370, 640 360, 760 370" fill="none" stroke="url(#nbFlowLine)" stroke-width="2" stroke-dasharray="7 9" />

              <circle r="3" fill="#38e1ff" filter="url(#nbGlow)">
                <animateMotion dur="4.2s" repeatCount="indefinite"><mpath href="#nbFlow1" /></animateMotion>
              </circle>
              <circle r="3" fill="#54f0c1" filter="url(#nbGlow)">
                <animateMotion dur="3.6s" repeatCount="indefinite"><mpath href="#nbFlow2" /></animateMotion>
              </circle>
              <circle r="3" fill="#a78bfa" filter="url(#nbGlow)">
                <animateMotion dur="4.8s" repeatCount="indefinite"><mpath href="#nbFlow3" /></animateMotion>
              </circle>
            </svg>

            <div class="nb-zone-tag" style="left: 8%; top: 12%; --tone: #ffb454">
              <b>原料仓</b> · 缺料 {{ shortageSkuCount }} 项
            </div>
            <div class="nb-zone-tag" style="right: 7%; top: 9%; --tone: #54f0c1">
              <b>成品仓</b> · 在制 {{ activeGroups.length }} 单
            </div>
            <div class="nb-zone-tag" style="left: 50%; top: 5%; transform: translateX(-50%); --tone: #38e1ff">
              <b>{{ centerStats.length || 0 }} 个工作中心</b> · 实时工序
            </div>

            <div
              v-for="group in floorGroups"
              :key="group.key"
              class="nb-wo-card"
              :class="{ 'is-alert': group.delayed }"
              :style="{ ...group.position, '--tone': group.delayed ? '#ff5f7a' : '#38e1ff' }"
              @click="selectGroup(group.key)"
            >
              <div class="nb-wo-top">
                <span class="nb-wo-no">{{ group.orderNo }}</span>
                <span class="nb-wo-status" :class="{ 'is-alert': group.delayed }">{{ group.statusText }}</span>
              </div>
              <div class="nb-wo-name">{{ group.productName || group.materialName || '未指定产品' }}</div>
              <div class="nb-rail"><i :style="{ width: group.progress + '%' }" /></div>
              <div class="nb-wo-foot">
                <span>报工 {{ fmtInt(group.reported) }} / 计划 {{ fmtInt(group.plan) }}</span>
                <span>{{ group.progress }}%</span>
              </div>
            </div>

            <div v-if="!floorGroups.length" class="nb-floor-empty">暂无在制工单 / 工序数据</div>

            <div class="nb-floor-legend">
              <span><i style="background: #38e1ff" />在制</span>
              <span><i style="background: #ff5f7a" />超期</span>
              <span><i style="background: #54f0c1" />已完工</span>
            </div>
          </div>
        </div>

        <aside class="nb-prod-side">
          <div class="nb-panel" style="--tone: #38e1ff">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title"><i />车间负载</div>
              <div class="nb-panel-extra">{{ centerStats.length }} 个中心</div>
            </div>
            <div class="nb-panel-body">
              <div v-if="!centerStats.length" class="nb-empty">暂无工序负载</div>
              <div v-else class="nb-load-list">
                <div v-for="(center, index) in centerStats" :key="center.id" class="nb-load-row">
                  <div class="nb-load-main">
                    <div class="nb-load-name">
                      <span>{{ center.name }}</span>
                      <b :style="{ color: center.overdue ? '#ff5f7a' : '#38e1ff' }">{{ center.ops }} 道</b>
                    </div>
                    <div class="nb-rail"><i :style="{ width: center.percent + '%', '--tone': centerColor(index) }" /></div>
                    <div class="nb-load-sub">超期 {{ center.overdue }} · 已完工 {{ center.completed }}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="nb-panel" style="--tone: #ff5f7a">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title"><i />异常呼叫</div>
              <div class="nb-panel-extra">{{ alerts.length }} 条</div>
            </div>
            <div class="nb-panel-body">
              <div v-if="!alerts.length" class="nb-empty">当前无异常</div>
              <div v-else class="nb-alert-list">
                <div
                  v-for="alert in alerts"
                  :key="alert.title"
                  class="nb-alert-row"
                  :class="{ 'is-danger': alert.level === 'danger' }"
                  @click="goWorkOrders"
                >
                  <span class="nb-alert-dot" />
                  <div class="nb-alert-main">
                    <div class="nb-alert-title">{{ alert.title }}</div>
                    <div class="nb-alert-meta">{{ alert.meta }}</div>
                  </div>
                  <span class="nb-alert-value">{{ alert.value }}</span>
                </div>
              </div>
            </div>
          </div>

          <div class="nb-panel" style="--tone: #a78bfa">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title"><i />工单状态</div>
              <div class="nb-panel-extra">共 {{ workOrderDashboard.totalWorkOrders || ordersTotal }} 单</div>
            </div>
            <div class="nb-panel-body">
              <div class="nb-status-list">
                <div v-for="row in orderStatusRows" :key="row.label" class="nb-status-row">
                  <span>{{ row.label }}</span>
                  <div class="nb-rail"><i :style="{ width: row.percent + '%', '--tone': row.color }" /></div>
                  <b>{{ row.value }}</b>
                </div>
              </div>
            </div>
          </div>
        </aside>
      </div>

      <div class="nb-prod-bottom">
        <div class="nb-panel nb-op-panel" style="--tone: #38e1ff">
          <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
          <div class="nb-panel-head">
            <div class="nb-panel-title">
              <i />工序进度
              
            </div>
            <div class="nb-panel-extra">{{ currentGroup ? currentGroup.orderNo : '—' }}</div>
          </div>
          <div class="nb-panel-body">
            <div v-if="!groups.length" class="nb-empty">暂无工序数据：工单还没有配置工艺路线 / 工序</div>
            <template v-else>
              <div class="nb-op-tabs">
                <button
                  v-for="group in groups"
                  :key="group.key"
                  class="nb-op-tab"
                  :class="{ 'is-active': group.key === selectedGroupKey }"
                  :title="`${group.orderNo} · ${group.productName || ''}`"
                  @click="selectGroup(group.key)"
                >{{ group.name || group.orderNo }}</button>
              </div>
              <div class="nb-op-current">
                当前：<b>{{ currentOperation ? currentOperation.operationName : '已完工' }}</b>
                <template v-if="currentOperation">
                  · {{ currentOperation.assigneeName || '未派工' }}
                  · 计划 {{ currentOperation.planEndDate || '—' }}
                </template>
                <span v-if="currentGroup && currentGroup.delayed" class="nb-tag is-rose">超期</span>
              </div>
              <div class="nb-op-flow">
                <div
                  v-for="(op, index) in currentGroupOps"
                  :key="op.id || index"
                  class="nb-op-step"
                  :class="opState(op)"
                >
                  <div class="nb-op-node">
                    <span class="nb-op-dot">{{ opDot(op, index) }}</span>
                    <span class="nb-op-name">{{ op.operationName }}</span>
                    <span class="nb-op-qty">{{ fmtInt(op.reportedQuantity) }}/{{ fmtInt(op.planQuantity) }}</span>
                    <span class="nb-op-tags">
                      <span v-if="op.isCritical" class="is-danger">关键</span>
                      <span v-if="op.isQcRequired" class="is-warning">质检</span>
                      <span :class="`is-${opState(op)}`">{{ op.operationStatus }}</span>
                    </span>
                  </div>
                  <div v-if="index < currentGroupOps.length - 1" class="nb-op-connector" :class="{ done: opState(op) === 'done' }"><i /></div>
                </div>
              </div>
            </template>
          </div>
        </div>

        <div class="nb-panel" style="--tone: #54f0c1">
          <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
          <div class="nb-panel-head">
            <div class="nb-panel-title"><i />车间排行</div>
            <div class="nb-panel-extra">按工序数</div>
          </div>
          <div class="nb-panel-body">
            <div v-if="!centerStats.length" class="nb-empty">暂无工作中心工序</div>
            <div v-else class="nb-rank-list">
              <div v-for="(center, index) in centerStats" :key="center.id" class="nb-rank-row">
                <span class="nb-rank-num" :class="{ 'is-top': index === 0 }">{{ index + 1 }}</span>
                <div class="nb-rank-main">
                  <div class="nb-rank-name"><span>{{ center.name }}</span><b>{{ center.ops }} 道</b></div>
                  <div class="nb-rail"><i :style="{ width: center.percent + '%', '--tone': centerColor(index) }" /></div>
                  <div class="nb-rank-meta"><span>超期 {{ center.overdue }}</span><span>已完工 {{ center.completed }}</span></div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="nb-panel" style="--tone: #a78bfa">
          <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
          <div class="nb-panel-head">
            <div class="nb-panel-title"><i />质量与 SPC</div>
            <div class="nb-panel-extra">Cpk {{ (cpk || 0).toFixed(2) }}</div>
          </div>
          <div class="nb-panel-body">
            <div class="nb-quality-head">
              <span>本月合格率</span>
              <b>{{ fmtRate(passRate || 0) }}</b>
            </div>
            <div class="nb-quality-meta">检验 {{ qc.batchCount || 0 }} 批 · 合格 {{ qc.qualifiedBatchCount || 0 }} · 不良 {{ qc.defectBatchCount || 0 }}</div>
            <div class="nb-hr" />
            <div class="nb-spc-row">
              <span>SPC Cpk</span>
              <b>{{ (cpk || 0).toFixed(2) }}</b>
              <em>{{ cpkLevel || '' }}</em>
            </div>
            <div class="nb-spc-row">
              <span>判异</span>
              <b :class="{ 'is-warn': findings.length }">{{ findings.length }} 条</b>
              <em>{{ spcItem ? spcItem.item : '暂无检验项' }}</em>
            </div>
            <div v-if="topFinding" class="nb-spc-finding">{{ topFinding.ruleName }} · {{ topFinding.label || `第 ${topFinding.idx + 1} 点` }}</div>
            <button class="nb-link" @click="goSpc">进入 SPC 看板 ›</button>
          </div>
        </div>

        <div class="nb-panel" style="--tone: #ffb454">
          <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
          <div class="nb-panel-head">
            <div class="nb-panel-title"><i />物料齐套</div>
            <div class="nb-panel-extra">缺料 {{ shortageSkuCount }} 项</div>
          </div>
          <div class="nb-panel-body">
            <div v-if="!shortageList.length" class="nb-empty">当前无缺料</div>
            <div v-else class="nb-kit-list">
              <div v-for="row in shortageList.slice(0, 4)" :key="`${row.materialCode}-${row.materialName}`" class="nb-kit-row" @click="goInventory">
                <div class="nb-kit-main">
                  <div class="nb-kit-title">{{ row.materialName || row.materialCode }}</div>
                  <div class="nb-kit-meta">{{ row.materialCode }} · 现存 {{ fmtInt(row.quantity) }}</div>
                </div>
                <span class="nb-kit-value">缺口 {{ fmtInt(row.shortageQty ?? row.minStock ?? row.safetyStock) }}</span>
              </div>
            </div>
            <div class="nb-kit-foot">
              <span>库存总额 <b>{{ fmtCompactMoney(inventory.stockTotalAmount) }}</b></span>
              <span>长库龄 <b>{{ fmtCompactMoney(inventory.longAgeAmount) }}</b></span>
            </div>
          </div>
        </div>
      </div>
    </template>

    <template v-else-if="perspective === 'sales'">
      <div v-loading="salesLoading" class="nb-sales-wrap" element-loading-background="rgba(4,9,21,.65)">
        <div class="nb-hero-grid">
          <div
            v-for="(card, index) in salesHeroCards"
            :key="card.label"
            class="nb-hero"
            :style="{ '--i': index, '--tone': card.tone, '--tone-soft': card.soft }"
          >
            <div class="nb-hero-label">
              <el-icon><component :is="card.icon" /></el-icon>
              {{ card.label }}
            </div>
            <div class="nb-hero-value" :class="card.valueClass">{{ card.display }}</div>
            <div class="nb-hero-foot">{{ card.foot }}</div>
            <span
              v-if="card.delta !== null && card.delta !== undefined"
              class="nb-hero-delta"
              :class="card.delta >= 0 ? 'up' : 'down'"
            >{{ card.delta >= 0 ? '▲' : '▼' }} {{ Math.abs(card.delta).toFixed(1) }}%</span>
          </div>
        </div>

        <div class="nb-sales-main">
          <div class="nb-panel nb-city-panel" style="--tone: #38e1ff">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title">
                <i />客户城池
                
              </div>
              <div class="nb-panel-extra">
                <span class="nb-tag is-cyan">{{ customerRows.length }} 家客户</span>
              </div>
            </div>
            <div class="nb-city-wrap">
              <svg class="nb-city-svg" viewBox="0 0 1000 560" preserveAspectRatio="none" aria-hidden="true">
                <defs>
                  <linearGradient id="nbCityGround" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="rgba(18,44,86,.55)" />
                    <stop offset="100%" stop-color="rgba(5,15,34,.7)" />
                  </linearGradient>
                  <linearGradient id="nbCityRoad" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stop-color="#38e1ff" stop-opacity=".1" />
                    <stop offset="50%" stop-color="#38e1ff" stop-opacity=".6" />
                    <stop offset="100%" stop-color="#54f0c1" stop-opacity=".1" />
                  </linearGradient>
                  <linearGradient id="nbTowerFace" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="rgba(30,66,124,.95)" />
                    <stop offset="100%" stop-color="rgba(8,22,48,.98)" />
                  </linearGradient>
                  <filter id="nbCityGlow">
                    <feGaussianBlur stdDeviation="3" result="b" />
                    <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
                  </filter>
                </defs>
                <polygon points="500,60 940,300 500,540 60,300" fill="url(#nbCityGround)" stroke="rgba(90,180,255,.22)" stroke-width="1.2" />
                <g stroke="rgba(90,180,255,.08)" stroke-width="1">
                  <line x1="500" y1="60" x2="500" y2="540" />
                  <line x1="60" y1="300" x2="940" y2="300" />
                  <line x1="281" y1="171" x2="719" y2="429" />
                  <line x1="719" y1="171" x2="281" y2="429" />
                </g>
                <line
                  v-for="tower in customerTowers"
                  :key="`road-${tower.name}`"
                  x1="500"
                  y1="300"
                  :x2="tower.x"
                  :y2="tower.y"
                  stroke="url(#nbCityRoad)"
                  stroke-width="1.4"
                  stroke-dasharray="5 8"
                />
                <g
                  v-for="tower in customerTowers"
                  :key="tower.name"
                  class="nb-tower"
                  @click="selectedCustomerName = tower.name"
                >
                  <rect
                    :x="tower.x - tower.w / 2"
                    :y="tower.y - tower.h"
                    :width="tower.w"
                    :height="tower.h"
                    rx="3"
                    fill="url(#nbTowerFace)"
                    :stroke="tower.color"
                    :stroke-width="selectedCustomerName === tower.name ? 2 : 1"
                  />
                  <polygon :points="tower.sidePoints" fill="rgba(5,15,34,.96)" :stroke="tower.color" stroke-opacity=".3" />
                  <polygon :points="tower.topPoints" fill="rgba(30,70,130,.86)" :stroke="tower.color" stroke-opacity=".55" />
                  <text :x="tower.x" :y="tower.y - tower.h - 18" text-anchor="middle" :fill="tower.color" font-size="10" font-weight="600" stroke="rgba(5,12,28,.92)" stroke-width="2" paint-order="stroke">
                    {{ fmtCompactMoney(tower.amount) }}
                  </text>
                  <text :x="tower.x" :y="tower.y + 18" text-anchor="middle" fill="#9fc4e8" font-size="9" stroke="rgba(5,12,28,.92)" stroke-width="2" paint-order="stroke">
                    {{ shortName(tower.name) }}
                  </text>
                  <circle
                    v-if="tower.overdue"
                    :cx="tower.x"
                    :cy="tower.y - tower.h - 6"
                    r="5"
                    fill="none"
                    :stroke="tower.color"
                  >
                    <animate attributeName="r" values="4;10;4" dur="1.8s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values=".8;0;.8" dur="1.8s" repeatCount="indefinite" />
                  </circle>
                </g>
                <g v-if="customerTowers.length">
                  <rect x="458" y="180" width="84" height="150" rx="4" fill="rgba(18,44,80,.95)" stroke="#54f0c1" stroke-opacity=".65" />
                  <polygon points="458,180 500,164 542,180 500,196" fill="rgba(30,70,130,.9)" stroke="#54f0c1" stroke-opacity=".65" />
                  <text x="500" y="350" text-anchor="middle" fill="#9fc4e8" font-size="9">A公司</text>
                </g>
              </svg>

              <div class="nb-city-structure">
                <span>TOP5 客户占比 <b>{{ fmtRate(top5Share) }}</b></span>
                <span>新客 <b>{{ newCustomerCount }} 家</b></span>
                <span>沉睡 30 天+ <b>{{ dormantCustomerCount }} 家</b></span>
                <span>逾期 <b class="is-rose">{{ overdueCustomerCount }} 家</b></span>
              </div>

              <div v-if="selectedCustomer" class="nb-city-focus">
                <b>{{ selectedCustomer.name }}</b> · {{ fmtCompactMoney(selectedCustomer.amount) }}
                <div>{{ selectedCustomer.orders }} 单 · 逾期 {{ fmtCompactMoney(selectedCustomer.overdue) }}</div>
              </div>
              <div v-if="!customerTowers.length" class="nb-floor-empty">暂无客户订单数据</div>
            </div>
          </div>

          <aside class="nb-sales-side">
            <div class="nb-panel" style="--tone: #ffb454">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />目标与回款</div>
                <div class="nb-panel-extra">本月</div>
              </div>
              <div class="nb-panel-body">
                <div class="nb-target-big">
                  <span>本月目标</span>
                  <b>{{ fmtCompactMoney(sale.targetAmount || 0) }}</b>
                </div>
                <div class="nb-target-track"><i :style="{ width: Math.min(100, num(sale.targetRate)) + '%' }" /></div>
                <div class="nb-target-stats">
                  <span>已签 <b>{{ fmtCompactMoney(sale.periodSale) }}</b></span>
                  <span>缺口 <b>{{ fmtCompactMoney(salesGap) }}</b></span>
                  <span>覆盖 <b>{{ pipelineCoverage == null ? '0.0x' : pipelineCoverage.toFixed(1) + 'x' }}</b></span>
                </div>
              </div>
            </div>

            <div class="nb-panel" style="--tone: #54f0c1">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />销售个人排行</div>
                <div class="nb-panel-extra">按签约金额</div>
              </div>
              <div class="nb-panel-body">
                <div v-if="!rankingRows.length" class="nb-empty">暂无销售排行</div>
                <div v-else class="nb-person-list">
                  <div v-for="(row, index) in rankingRows" :key="row.name" class="nb-person-row">
                    <span class="nb-person-rank" :class="{ 'is-top': row.rank <= 3 }">{{ row.rank }}</span>
                    <div class="nb-person-main">
                      <div class="nb-person-name"><span>{{ row.name }}</span><b>{{ fmtCompactMoney(row.amount) }}</b></div>
                      <div class="nb-rail"><i :style="{ width: row.percent + '%', '--tone': centerColor(index) }" /></div>
                      <div class="nb-person-meta">{{ row.orders }} 单</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>

        <div class="nb-sales-bottom">
          <div class="nb-panel" style="--tone: #a78bfa">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title"><i />商机漏斗</div>
              <div class="nb-panel-extra">{{ funnelTotal }} 个 · {{ fmtCompactMoney(opportunity.totalEstimatedAmount) }}</div>
            </div>
            <div class="nb-panel-body">
              <div class="nb-funnel-list">
                <div v-for="row in funnelRows" :key="row.name" class="nb-funnel-row">
                  <span>{{ row.name }}</span>
                  <div class="nb-funnel-track"><i :style="{ width: row.width + '%' }" /></div>
                  <b>{{ row.count }}</b>
                </div>
              </div>
              <div class="nb-funnel-foot">
                <span>逾期跟进 <b>{{ opportunity.overdueFollowUps || 0 }}</b></span>
                <span>已成交 <b>{{ opportunity.wonCount || 0 }}</b></span>
              </div>
              <div v-if="stuckOpportunities.length" class="nb-stuck-list">
                <div v-for="item in stuckOpportunities" :key="item.opportunityId" class="nb-stuck-row">
                  <span>{{ item.customerName || item.opportunityName }}</span>
                  <b>{{ fmtCompactMoney(item.estimatedAmount) }}</b>
                  <em>{{ item.overdueDays }} 天</em>
                </div>
              </div>
            </div>
          </div>

          <div class="nb-panel" style="--tone: #38e1ff">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title"><i />客户结构</div>
            </div>
            <div class="nb-panel-body">
              <div class="nb-structure-grid">
                <div><span>TOP5 客户占比</span><b>{{ fmtRate(top5Share) }}</b></div>
                <div><span>本月新客</span><b>{{ newCustomerCount }} 家</b></div>
                <div><span>沉睡 30 天+</span><b>{{ dormantCustomerCount }} 家</b></div>
                <div><span>逾期客户</span><b class="is-rose">{{ overdueCustomerCount }} 家</b></div>
              </div>
              <div class="nb-hr" />
              <div v-if="!customerLevelRows.length" class="nb-empty">暂无客户等级分布</div>
              <div v-for="row in customerLevelRows" :key="row.name" class="nb-structure-row">
                <span><i :style="{ background: row.color }" />{{ row.name }}</span>
                <div class="nb-rail"><i :style="{ width: row.percent + '%', '--tone': row.color }" /></div>
                <b>{{ fmtRate(row.percent) }}</b>
              </div>
            </div>
          </div>

          <div class="nb-panel" style="--tone: #ffb454">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title"><i />订单执行链路</div>
              <div class="nb-panel-extra">{{ recentSaleOrders.length }} 单</div>
            </div>
            <div class="nb-panel-body">
              <div v-if="!recentSaleOrders.length" class="nb-empty">暂无销售订单</div>
              <template v-else>
                <div class="nb-op-tabs">
                  <button
                    v-for="order in recentSaleOrders"
                    :key="order.orderId"
                    class="nb-op-tab"
                    :class="{ 'is-active': order.orderId === selectedSaleOrder?.orderId }"
                    @click="selectedSalesOrderId = order.orderId"
                  >{{ order.orderNo }}</button>
                </div>
                <div v-if="selectedSaleOrder" class="nb-chain-current">
                  {{ selectedSaleOrder.customerName }} · {{ fmtCompactMoney(selectedSaleOrder.netAmount ?? selectedSaleOrder.totalAmount) }}
                </div>
                <div class="nb-chain-flow">
                  <div
                    v-for="(step, index) in saleOrderChain"
                    :key="step.name"
                    class="nb-chain-step"
                    :class="step.state"
                  >
                    <span class="nb-chain-dot">{{ step.state === 'done' ? '✓' : (step.state === 'current' ? '●' : index + 1) }}</span>
                    <span class="nb-chain-name">{{ step.name }}</span>
                    <span class="nb-chain-meta">{{ step.meta }}</span>
                    <span class="nb-chain-tag">{{ step.tag }}</span>
                  </div>
                </div>
              </template>
            </div>
          </div>
        </div>

        <div v-if="salesErrors.length" class="nb-error-bar">
          <el-icon><Warning /></el-icon>
          <span>{{ salesErrors.map((item) => item.message).join('；') }}</span>
        </div>
      </div>
    </template>

    <template v-else-if="perspective === 'purchase'">
      <div v-loading="purchaseLoading" class="nb-purchase-wrap" element-loading-background="rgba(4,9,21,.65)">
        <div class="nb-hero-grid">
          <div
            v-for="(card, index) in purchaseHeroCards"
            :key="card.label"
            class="nb-hero"
            :style="{ '--i': index, '--tone': card.tone, '--tone-soft': card.soft }"
          >
            <div class="nb-hero-label">
              <el-icon><component :is="card.icon" /></el-icon>
              {{ card.label }}
            </div>
            <div class="nb-hero-value" :class="card.valueClass">{{ card.display }}</div>
            <div class="nb-hero-foot">{{ card.foot }}</div>
          </div>
        </div>

        <div class="nb-kpi-strip">
          <span v-for="item in purchaseKpis" :key="item.label">
            {{ item.label }} <b :class="item.tone">{{ item.value }}</b>
          </span>
        </div>

        <div class="nb-purchase-main">
          <div class="nb-panel nb-supply-panel" style="--tone: #54f0c1">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title">
                <i />供应链在途
              </div>
              <div class="nb-panel-extra">
                <span class="nb-tag is-cyan">在途 {{ purchaseInTransit.length }}</span>
                <span class="nb-tag is-rose">逾期 {{ purchaseLateOrders.length }}</span>
              </div>
            </div>
            <div class="nb-panel-body nb-supply-body">
              <div class="nb-supply-lane">
                <div class="nb-supply-col">
                  <div class="nb-supply-title">供应商</div>
                  <div v-if="!supplierRows.length" class="nb-empty">暂无供应商采购</div>
                  <div v-for="supplier in supplierRows" :key="supplier.id" class="nb-supplier-node">
                    <div class="nb-supplier-head"><span>{{ supplier.name }}</span><b>{{ fmtCompactMoney(supplier.amount) }}</b></div>
                    <div class="nb-supplier-meta">{{ supplier.orders }} 单 · 逾期 {{ supplier.late }}</div>
                  </div>
                </div>

                <div class="nb-supply-arrow">→</div>

                <div class="nb-supply-col is-wide">
                  <div class="nb-supply-title">
                    在途订单 · {{ purchaseInTransit.length }} 单 / {{ fmtCompactMoney(purchaseInTransitAmount) }}
                  </div>
                  <div v-if="!inTransitRows.length" class="nb-empty">暂无在途订单</div>
                  <div
                    v-for="order in inTransitRows"
                    :key="order.orderId"
                    class="nb-transit-card"
                    :class="{ 'is-late': order.days !== null && order.days < 0 }"
                  >
                    <div class="nb-transit-top">
                      <span>{{ order.orderNo }}</span>
                      <em>{{ order.days === null ? '—' : (order.days < 0 ? `逾期 ${Math.abs(order.days)} 天` : `剩 ${order.days} 天`) }}</em>
                    </div>
                    <div class="nb-transit-name">{{ supplierName(order) }}</div>
                    <div class="nb-transit-foot">
                      <span>交期 {{ order.deliveryDate || '—' }}</span>
                      <b>{{ fmtCompactMoney(order.amount) }}</b>
                    </div>
                  </div>
                </div>

                <div class="nb-supply-arrow">→</div>

                <div class="nb-supply-col">
                  <div class="nb-supply-title">仓库 / 产线</div>
                  <div class="nb-warehouse-card">
                    <span>库存总额</span>
                    <b>{{ fmtCompactMoney(purchaseInventory.stockTotalAmount) }}</b>
                    <div>缺料 SKU {{ purchaseShortageCount }} 项</div>
                  </div>
                  <div class="nb-warehouse-card">
                    <span>本周到货</span>
                    <b>{{ weeklyArrivals.reduce((sum, row) => sum + row.count, 0) }} 单</b>
                    <div>到货逾期 {{ purchaseLateOrders.length }} 单</div>
                  </div>
                </div>
              </div>
              <div class="nb-supply-legend">
                <span><i style="background: #38e1ff" />在途</span>
                <span><i style="background: #ff5f7a" />逾期</span>
                <span><i style="background: #54f0c1" />已到货</span>
              </div>
            </div>
          </div>

          <aside class="nb-purchase-side">
            <div class="nb-panel" style="--tone: #ffb454">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />供应商排行</div>
                <div class="nb-panel-extra">按采购额</div>
              </div>
              <div class="nb-panel-body">
                <div v-if="!supplierRows.length" class="nb-empty">暂无供应商采购</div>
                <div v-else class="nb-supplier-rank-list">
                  <div v-for="(supplier, index) in supplierRows" :key="supplier.id" class="nb-supplier-rank-row">
                    <span class="nb-rank-num" :class="{ 'is-top': index === 0 }">{{ index + 1 }}</span>
                    <div class="nb-rank-main">
                      <div class="nb-rank-name"><span>{{ supplier.name }}</span><b>{{ fmtCompactMoney(supplier.amount) }}</b></div>
                      <div class="nb-rail"><i :style="{ width: supplier.percent + '%', '--tone': centerColor(index) }" /></div>
                      <div class="nb-rank-meta"><span>{{ supplier.orders }} 单</span><span>逾期 {{ supplier.late }}</span></div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div class="nb-panel" style="--tone: #ff5f7a">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />到货风险</div>
                <div class="nb-panel-extra">{{ purchaseLateOrders.length }} 单</div>
              </div>
              <div class="nb-panel-body">
                <div v-if="!arrivalRiskRows.length" class="nb-empty">暂无逾期到货</div>
                <div v-else class="nb-alert-list">
                  <div v-for="order in arrivalRiskRows" :key="order.orderId" class="nb-alert-row is-danger" @click="router.push('/purchase/orders')">
                    <span class="nb-alert-dot" />
                    <div class="nb-alert-main">
                      <div class="nb-alert-title">{{ supplierName(order) }} · {{ order.orderNo }}</div>
                      <div class="nb-alert-meta">交期 {{ order.deliveryDate }} · 逾期 {{ Math.abs(order.days) }} 天</div>
                    </div>
                    <span class="nb-alert-value">{{ fmtCompactMoney(order.netAmount ?? order.totalAmount) }}</span>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>

        <div class="nb-purchase-bottom">
          <div class="nb-panel" style="--tone: #38e1ff">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title"><i />本周到货</div>
              <div class="nb-panel-extra">{{ weeklyArrivals.reduce((sum, row) => sum + row.count, 0) }} 单</div>
            </div>
            <div class="nb-panel-body">
              <div class="nb-arrival-days">
                <div
                  v-for="day in weeklyArrivals"
                  :key="day.label"
                  class="nb-arrival-day"
                  :class="{ 'is-late': day.late }"
                >
                  <span class="nb-arrival-label">{{ day.label }}</span>
                  <span class="nb-arrival-date">{{ day.date }}</span>
                  <span class="nb-arrival-count">{{ day.count }}</span>
                  <span class="nb-arrival-amount">{{ fmtCompactMoney(day.amount) }}</span>
                </div>
              </div>
            </div>
          </div>

          <div class="nb-panel" style="--tone: #a78bfa">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title"><i />物料采购</div>
            </div>
            <div class="nb-panel-body">
              <div v-if="!materialRows.length" class="nb-empty">暂无采购明细（订单明细为空）</div>
              <div v-else class="nb-material-list">
                <div v-for="row in materialRows" :key="row.code || row.name" class="nb-material-row">
                  <span class="nb-material-name">{{ row.name }}</span>
                  <span class="nb-material-code">{{ row.code }}</span>
                  <b>{{ fmtCompactMoney(row.amount) }}</b>
                  <em :class="{ 'is-up': row.change > 0, 'is-down': row.change < 0 }">
                    {{ fmtCompactMoney(row.latest || 0) }}
                    {{ row.change == null ? '0.0%' : (row.change > 0 ? `▲${row.change.toFixed(1)}%` : `▼${Math.abs(row.change).toFixed(1)}%`) }}
                  </em>
                </div>
              </div>
            </div>
          </div>

          <div class="nb-panel" style="--tone: #ffb454">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title"><i />缺料影响</div>
              <div class="nb-panel-extra">{{ purchaseShortageCount }} 项</div>
            </div>
            <div class="nb-panel-body">
              <div v-if="!purchaseShortageRows.length" class="nb-empty">当前无缺料</div>
              <div v-else class="nb-kit-list">
                <div v-for="row in purchaseShortageRows.slice(0, 4)" :key="`${row.materialCode}-${row.materialName}`" class="nb-kit-row" @click="goInventory">
                  <div class="nb-kit-main">
                    <div class="nb-kit-title">{{ row.materialName || row.materialCode }}</div>
                    <div class="nb-kit-meta">{{ row.materialCode }} · 现存 {{ fmtInt(row.quantity) }}</div>
                  </div>
                  <span class="nb-kit-value">缺口 {{ fmtInt(row.shortageQty ?? row.minStock ?? row.safetyStock) }}</span>
                </div>
              </div>
              <div class="nb-kit-foot">
                <span>库存总额 <b>{{ fmtCompactMoney(purchaseInventory.stockTotalAmount) }}</b></span>
                <span>长库龄 <b>{{ fmtCompactMoney(purchaseInventory.longAgeAmount) }}</b></span>
              </div>
            </div>
          </div>
        </div>

        <div v-if="purchaseErrors.length" class="nb-error-bar">
          <el-icon><Warning /></el-icon>
          <span>{{ purchaseErrors.map((item) => item.message).join('；') }}</span>
        </div>
      </div>
    </template>

    <template v-else-if="perspective === 'finance'">
      <div v-loading="financeLoading" class="nb-finance-wrap" element-loading-background="rgba(4,9,21,.65)">
        <div class="nb-hero-grid">
          <div
            v-for="(card, index) in financeHeroCards"
            :key="card.label"
            class="nb-hero"
            :style="{ '--i': index, '--tone': card.tone, '--tone-soft': card.soft }"
          >
            <div class="nb-hero-label">
              <el-icon><component :is="card.icon" /></el-icon>
              {{ card.label }}
            </div>
            <div class="nb-hero-value" :class="card.valueClass">{{ card.display }}</div>
            <div class="nb-hero-foot">{{ card.foot }}</div>
          </div>
        </div>

        <div class="nb-kpi-strip">
          <span v-for="item in financeKpis" :key="item.label">
            {{ item.label }} <b :class="item.tone">{{ item.value }}</b>
          </span>
        </div>

        <div class="nb-finance-main">
          <div class="nb-finance-left">
            <div class="nb-panel nb-cash-panel" style="--tone: #38e1ff">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />资金河道</div>
                <div class="nb-panel-extra">
                  <span class="nb-tag" :class="num(finance.cashFlowNet) < 0 ? 'is-rose' : 'is-mint'">
                    净流入 {{ fmtCompactMoney(finance.cashFlowNet) }}
                  </span>
                  <span class="nb-tag is-rose">逾期 {{ fmtCompactMoney(finance.arOverdue) }}</span>
                </div>
              </div>
              <div class="nb-panel-body nb-cash-body">
                <div class="nb-cash-col">
                  <div class="nb-cash-lane-title">回款流入</div>
                  <div class="nb-cash-card is-in">
                    <span>客户回款</span>
                    <b>{{ fmtCompactMoney(finance.cashIn) }}</b>
                  </div>
                  <div class="nb-account-mini">
                    <div class="nb-account-head">收款账户</div>
                    <div v-for="account in financeAccounts" :key="account.name" class="nb-account-row">
                      <span>{{ account.name }}</span>
                      <b>{{ fmtCompactMoney(account.amount) }}</b>
                    </div>
                    <div v-if="!financeAccounts.length" class="nb-account-row">
                      <span>未指定账户</span>
                      <b>{{ fmtCompactMoney(0) }}</b>
                    </div>
                  </div>
                </div>

                <div class="nb-cash-pool">
                  <span class="nb-pool-label">本期净流入</span>
                  <b class="nb-pool-value" :class="{ 'is-rose': num(finance.cashFlowNet) < 0 }">
                    {{ fmtCompactMoney(finance.cashFlowNet) }}
                  </b>
                  <span class="nb-pool-sub">
                    流入 {{ fmtCompactMoney(finance.cashIn) }} · 流出 {{ fmtCompactMoney(finance.cashOut) }}
                  </span>
                </div>

                <div class="nb-cash-col is-out">
                  <div class="nb-cash-lane-title">付款流出</div>
                  <div class="nb-cash-card is-out">
                    <span>供应商付款</span>
                    <b>{{ fmtCompactMoney(finance.cashOut) }}</b>
                  </div>
                  <div class="nb-cash-accrual">
                    <div class="nb-cash-accrual-head">本期计提</div>
                    <div class="nb-account-row">
                      <span>费用</span>
                      <b>{{ fmtCompactMoney(finance.expenseTotal) }}</b>
                    </div>
                    <div class="nb-account-row">
                      <span>税金</span>
                      <b>{{ fmtCompactMoney(finance.taxAmount) }}</b>
                    </div>
                  </div>
                </div>
              </div>
              <div class="nb-cash-tanks">
                <div class="nb-cash-tank is-danger">
                  <span>应收池</span>
                  <b>{{ fmtCompactMoney(finance.arBalance) }} · 逾期 {{ fmtCompactMoney(finance.arOverdue) }}</b>
                </div>
                <div class="nb-cash-tank">
                  <span>应付池</span>
                  <b>{{ fmtCompactMoney(financeApBalance) }} · 本周到期 {{ fmtCompactMoney(financeApDueWeek) }}</b>
                </div>
              </div>
            </div>

            <div class="nb-finance-left-bottom">
              <div class="nb-panel" style="--tone: #ffb454">
                <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
                <div class="nb-panel-head">
                  <div class="nb-panel-title"><i />应收账龄</div>
                  <div class="nb-panel-extra">逾期率 {{ fmtRate(financeOverdueRate) }}</div>
                </div>
                <div class="nb-panel-body">
                  <div class="nb-aging-list">
                    <div v-for="row in financeAgingRows" :key="row.name" class="nb-aging-row">
                      <span class="nb-aging-name">{{ row.name }}</span>
                      <div class="nb-aging-rail"><i :style="{ width: row.percent + '%', '--tone': row.color }" /></div>
                      <b class="nb-aging-value">{{ fmtCompactMoney(row.value) }}</b>
                    </div>
                  </div>
                </div>
              </div>

              <div class="nb-panel" style="--tone: #ff5f7a">
                <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
                <div class="nb-panel-head">
                  <div class="nb-panel-title"><i />风险客户</div>
                  <div class="nb-panel-extra">按逾期金额</div>
                </div>
                <div class="nb-panel-body">
                  <div v-if="financeRiskRows.length" class="nb-fin-risk-list">
                    <div v-for="row in financeRiskRows" :key="row.name" class="nb-fin-risk-row">
                      <div class="nb-fin-risk-main">
                        <div class="nb-fin-risk-name">{{ row.name }}</div>
                        <div class="nb-fin-risk-meta">逾期 {{ row.days }} 天</div>
                      </div>
                      <span class="nb-fin-risk-value">{{ fmtCompactMoney(row.amount) }}</span>
                    </div>
                  </div>
                  <div v-else class="nb-empty">当前无逾期客户</div>
                </div>
              </div>

              <div class="nb-panel" style="--tone: #54f0c1">
                <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
                <div class="nb-panel-head">
                  <div class="nb-panel-title"><i />30 天资金预测</div>
                  <div class="nb-panel-extra">
                    净流入 {{ fmtCompactMoney(financeForecast.net) }}
                  </div>
                </div>
                <div class="nb-panel-body nb-forecast-body">
                  <svg class="nb-forecast-svg" viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden="true">
                    <defs>
                      <linearGradient id="nbForecastFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stop-color="#54f0c1" stop-opacity=".3" />
                        <stop offset="100%" stop-color="#54f0c1" stop-opacity="0" />
                      </linearGradient>
                    </defs>
                    <polygon :points="financeForecast.area" fill="url(#nbForecastFill)" />
                    <polyline :points="financeForecast.line" fill="none" stroke="#54f0c1" stroke-width="2" />
                  </svg>
                  <div class="nb-forecast-labels"><span>今天</span><span>7 天</span><span>14 天</span><span>21 天</span><span>30 天</span></div>
                  <div class="nb-forecast-stats">
                    <div><span>预计回款</span><b>{{ fmtCompactMoney(financeForecast.inflow) }}</b></div>
                    <div><span>预计付款</span><b>{{ fmtCompactMoney(financeForecast.outflow) }}</b></div>
                    <div><span>净流入</span><b :class="{ 'is-rose': financeForecast.net < 0 }">{{ fmtCompactMoney(financeForecast.net) }}</b></div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="nb-finance-right">
            <div class="nb-panel" style="--tone: #38e1ff">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />往来与资金占用</div>
              </div>
              <div class="nb-panel-body">
                <div class="nb-bs-grid">
                  <div class="nb-bs-col">
                    <div class="nb-bs-title">资金占用</div>
                    <div class="nb-bs-row"><span>应收账款</span><b>{{ fmtCompactMoney(finance.arBalance) }}</b></div>
                    <div class="nb-bs-row"><span>预付账款</span><b>{{ fmtCompactMoney(financePurchasePreBalance) }}</b></div>
                    <div class="nb-bs-row"><span>存货</span><b>{{ fmtCompactMoney(financeInventory.stockTotalAmount) }}</b></div>
                    <div class="nb-bs-total"><span>占用合计</span><b>{{ fmtCompactMoney(financeWorkingCapital.occupation) }}</b></div>
                  </div>
                  <div class="nb-bs-col">
                    <div class="nb-bs-title">资金来源</div>
                    <div class="nb-bs-row"><span>应付账款</span><b>{{ fmtCompactMoney(financeApBalance) }}</b></div>
                    <div class="nb-bs-row"><span>预收账款</span><b>{{ fmtCompactMoney(financeSalePreBalance) }}</b></div>
                    <div class="nb-bs-row"><span>其他</span><b>{{ fmtCompactMoney(0) }}</b></div>
                    <div class="nb-bs-total"><span>来源合计</span><b>{{ fmtCompactMoney(financeWorkingCapital.source) }}</b></div>
                  </div>
                </div>
                <div class="nb-bs-net">
                  <span>资金净占用</span>
                  <b>{{ fmtCompactMoney(financeWorkingCapital.net) }}</b>
                </div>
                <div class="nb-bs-bar">
                  <i
                    v-for="item in financeWorkingCapital.segments"
                    :key="item.name"
                    :style="{ width: item.percent + '%', background: item.color }"
                  />
                </div>
              </div>
            </div>

            <div class="nb-panel" style="--tone: #54f0c1">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />利润构成</div>
                <div class="nb-panel-extra">{{ financeCostPeriodLabel }}</div>
              </div>
              <div class="nb-panel-body">
                <div class="nb-profit-bridge">
                  <div class="nb-pb-row is-gross"><span>毛利</span><b>{{ fmtCompactMoney(financeProfit.gross) }}</b></div>
                  <div class="nb-pb-row is-cost"><span>− 销售费用</span><b>{{ fmtCompactMoney(financeProfit.saleExpense) }}</b></div>
                  <div class="nb-pb-row is-cost"><span>− 采购费用</span><b>{{ fmtCompactMoney(financeProfit.purchaseExpense) }}</b></div>
                  <div class="nb-pb-row is-cost"><span>− 税金</span><b>{{ fmtCompactMoney(financeProfit.tax) }}</b></div>
                  <div class="nb-pb-row is-net"><span>净利润</span><b>{{ fmtCompactMoney(financeProfit.net) }}</b></div>
                </div>
                <div class="nb-cost-strip">
                  <div class="nb-cost-head">
                    <span>成本构成</span>
                    <b>材料 {{ fmtRate(financeCostTotals.materialRate) }}</b>
                  </div>
                  <div class="nb-cost-bar">
                    <i
                      v-for="item in financeCostTotals.segments"
                      :key="item.name"
                      :style="{ width: item.percent + '%', background: item.color }"
                    />
                  </div>
                  <div class="nb-cost-legend">
                    <span v-for="item in financeCostTotals.segments" :key="item.name">
                      <i :style="{ background: item.color }" />{{ item.name }} {{ item.percent.toFixed(0) }}%
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div class="nb-panel" style="--tone: #ffb454">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />费用分摊</div>
                <div class="nb-panel-extra">{{ fmtCompactMoney(financeAlloc.totalExpense) }}</div>
              </div>
              <div class="nb-panel-body">
                <div class="nb-expense-wrap">
                  <div class="nb-fin-donut" :style="{ background: financeExpenseDonut }">
                    <div>
                      <b>{{ fmtCompactMoney(financeAlloc.totalExpense) }}</b>
                      <span>费用合计</span>
                    </div>
                  </div>
                  <div class="nb-expense-legend">
                    <div v-for="row in financeExpenseRows" :key="row.name" class="nb-expense-row">
                      <i :style="{ background: row.color }" />
                      <span>{{ row.name }}</span>
                      <b>{{ fmtCompactMoney(row.value) }}</b>
                      <small>{{ row.percent.toFixed(0) }}%</small>
                    </div>
                  </div>
                </div>
                <div class="nb-alloc-summary">
                  <span>已分摊 <b>{{ fmtCompactMoney(financeAllocSummary.allocated) }}</b> · {{ fmtRate(financeAllocSummary.rate) }}</span>
                  <span>未分摊 <b class="is-rose">{{ fmtCompactMoney(financeAllocSummary.unallocated) }}</b></span>
                </div>
                <div class="nb-alloc-list">
                  <div v-for="row in financeAllocDestinations" :key="row.orderNo" class="nb-alloc-row">
                    <span>{{ row.orderType || '未分类' }} · {{ row.orderNo }}</span>
                    <b>{{ fmtCompactMoney(row.amount) }}</b>
                  </div>
                  <div v-if="!financeAllocDestinations.length" class="nb-alloc-row">
                    <span>暂无分摊去向</span>
                    <b>{{ fmtCompactMoney(0) }}</b>
                  </div>
                </div>
              </div>
            </div>

            <div class="nb-panel" style="--tone: #a78bfa">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />发票与待办</div>
              </div>
              <div class="nb-panel-body">
                <div class="nb-tax-grid">
                  <div><span>销项税</span><b>{{ fmtCompactMoney(financeInvoiceStats.outputTax) }}</b></div>
                  <div><span>进项税</span><b>{{ fmtCompactMoney(financeInvoiceStats.inputTax) }}</b></div>
                  <div><span>税额差</span><b>{{ fmtCompactMoney(financeInvoiceStats.taxDiff) }}</b></div>
                  <div><span>未开票销售</span><b>{{ fmtCompactMoney(financeInvoiceStats.uninvoiced) }}</b></div>
                  <div><span>待审发票</span><b>{{ fmtInt(financeInvoiceStats.pendingInvoices) }} 张</b></div>
                  <div><span>待审批付款</span><b>{{ fmtInt(financePendingPayment.count) }} 单</b></div>
                </div>
                <div class="nb-invoice-summary">
                  <span>销售发票 <b>{{ fmtInt(financeInvoiceStats.saleCount) }} 张 {{ fmtCompactMoney(financeInvoiceStats.saleAmount) }}</b></span>
                  <span>采购发票 <b>{{ fmtInt(financeInvoiceStats.purchaseCount) }} 张 {{ fmtCompactMoney(financeInvoiceStats.purchaseAmount) }}</b></span>
                </div>
                <div class="nb-todo-line">
                  待审批费用 <b>{{ fmtInt(financePendingExpense.count) }} 单 {{ fmtCompactMoney(financePendingExpense.amount) }}</b>
                  · 待审批收款 <b>{{ fmtInt(financePendingReceipt) }} 单</b>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div v-if="financeErrors.length" class="nb-error-bar">
          <el-icon><Warning /></el-icon>
          <span>{{ financeErrors.map((item) => item.message).join('；') }}</span>
        </div>
      </div>
    </template>

    <template v-else-if="perspective === 'sandbox'">
      <div v-loading="sandboxLoading" class="nb-sandbox-wrap" element-loading-background="rgba(4,9,21,.65)">
        <div class="nb-hero-grid">
          <div
            v-for="(card, index) in sandboxHeroCards"
            :key="card.label"
            class="nb-hero"
            :style="{ '--i': index, '--tone': card.tone, '--tone-soft': card.soft }"
          >
            <div class="nb-hero-label">
              <el-icon><component :is="card.icon" /></el-icon>
              {{ card.label }}
            </div>
            <div class="nb-hero-value" :class="card.valueClass">{{ card.display }}</div>
            <div class="nb-hero-foot">{{ card.foot }}</div>
          </div>
        </div>

        <div class="nb-kpi-strip">
          <span v-for="item in sandboxKpis" :key="item.label">
            {{ item.label }} <b :class="item.tone">{{ item.value }}</b>
          </span>
        </div>

        <div class="nb-sandbox-main">
          <div class="nb-panel nb-sandbox-panel" style="--tone: #38e1ff">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title"><i />公司沙盘</div>
              <div class="nb-panel-extra"><span class="nb-tag is-cyan">实时</span></div>
            </div>
            <div class="nb-sandbox-stage">
              <svg class="nb-sandbox-svg" viewBox="0 0 1000 560" preserveAspectRatio="none" aria-hidden="true">
                <defs>
                  <linearGradient id="nbSandLine" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stop-color="#38e1ff" stop-opacity=".12" />
                    <stop offset="50%" stop-color="#38e1ff" stop-opacity=".7" />
                    <stop offset="100%" stop-color="#a78bfa" stop-opacity=".12" />
                  </linearGradient>
                  <filter id="nbSandGlow">
                    <feGaussianBlur stdDeviation="3" result="b" />
                    <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
                  </filter>
                </defs>
                <path id="nbSand1" d="M 500 300 C 500 240, 500 200, 500 156" fill="none" stroke="url(#nbSandLine)" stroke-width="1.6" stroke-dasharray="6 8" />
                <path id="nbSand2" d="M 500 320 C 410 300, 320 260, 238 208" fill="none" stroke="url(#nbSandLine)" stroke-width="1.6" stroke-dasharray="6 8" />
                <path id="nbSand3" d="M 500 320 C 410 350, 320 390, 238 438" fill="none" stroke="url(#nbSandLine)" stroke-width="1.6" stroke-dasharray="6 8" />
                <path id="nbSand4" d="M 500 320 C 590 300, 680 260, 762 208" fill="none" stroke="url(#nbSandLine)" stroke-width="1.6" stroke-dasharray="6 8" />
                <path id="nbSand5" d="M 500 320 C 590 350, 680 390, 762 438" fill="none" stroke="url(#nbSandLine)" stroke-width="1.6" stroke-dasharray="6 8" />
                <circle cx="500" cy="280" r="110" fill="none" stroke="rgba(56,225,255,.1)" stroke-dasharray="3 8" />
                <text x="512" y="218" fill="rgba(56,225,255,.72)" font-size="9">在制 {{ fmtCompactMoney(sandboxWipAmount) }}</text>
                <text x="352" y="238" fill="rgba(84,240,193,.72)" font-size="9">回款 {{ fmtCompactMoney(sandboxFinance.cashIn) }}</text>
                <text x="348" y="392" fill="rgba(255,180,84,.72)" font-size="9">付款 {{ fmtCompactMoney(sandboxFinance.cashOut) }}</text>
                <text x="646" y="238" fill="rgba(167,139,250,.72)" font-size="9">费用+税金 {{ fmtCompactMoney(num(sandboxFinance.expenseTotal) + num(sandboxFinance.taxAmount)) }}</text>
                <text x="646" y="392" fill="rgba(91,156,255,.72)" font-size="9">库存 {{ fmtCompactMoney(sandboxInventory.stockTotalAmount) }}</text>
                <circle r="3" fill="#38e1ff" filter="url(#nbSandGlow)">
                  <animateMotion dur="5s" repeatCount="indefinite"><mpath href="#nbSand1" /></animateMotion>
                </circle>
              </svg>

              <div class="nb-zone is-sales" style="--tone: #38e1ff">
                <div class="nb-zone-head">
                  <span class="nb-zone-name"><i />销售战区</span>
                  <span class="nb-tag" :class="sandboxZones.sales.tagTone">{{ sandboxZones.sales.tag }}</span>
                </div>
                <div class="nb-zone-value">{{ sandboxZones.sales.value }}<small>{{ sandboxZones.sales.unit }}</small></div>
                <div class="nb-zone-sub">{{ sandboxZones.sales.lines[0] }}</div>
                <div class="nb-zone-sub" :class="{ 'is-danger': sandboxZones.sales.danger }">{{ sandboxZones.sales.lines[1] }}</div>
              </div>

              <div class="nb-zone is-purchase" style="--tone: #ffb454">
                <div class="nb-zone-head">
                  <span class="nb-zone-name"><i />采购战区</span>
                  <span class="nb-tag" :class="sandboxZones.purchase.tagTone">{{ sandboxZones.purchase.tag }}</span>
                </div>
                <div class="nb-zone-value">{{ sandboxZones.purchase.value }}<small>{{ sandboxZones.purchase.unit }}</small></div>
                <div class="nb-zone-sub">{{ sandboxZones.purchase.lines[0] }}</div>
                <div class="nb-zone-sub" :class="{ 'is-warn': sandboxZones.purchase.danger }">{{ sandboxZones.purchase.lines[1] }}</div>
              </div>

              <div class="nb-zone is-production" style="--tone: #a78bfa">
                <div class="nb-zone-head">
                  <span class="nb-zone-name"><i />生产战区</span>
                  <span class="nb-tag" :class="sandboxZones.production.tagTone">{{ sandboxZones.production.tag }}</span>
                </div>
                <div class="nb-zone-value">{{ sandboxZones.production.value }}<small>{{ sandboxZones.production.unit }}</small></div>
                <div class="nb-zone-sub">{{ sandboxZones.production.lines[0] }}</div>
                <div class="nb-zone-sub" :class="{ 'is-warn': sandboxZones.production.danger }">
                  {{ sandboxZones.production.lines[1] }}
                  <span class="nb-zone-link" @click.stop="openSandboxDrawer('wip')">明细 ›</span>
                </div>
              </div>

              <div class="nb-zone is-inventory" style="--tone: #54f0c1">
                <div class="nb-zone-head">
                  <span class="nb-zone-name"><i />库存战区</span>
                  <span class="nb-tag" :class="sandboxZones.inventory.tagTone">{{ sandboxZones.inventory.tag }}</span>
                </div>
                <div class="nb-zone-value">{{ sandboxZones.inventory.value }}<small>{{ sandboxZones.inventory.unit }}</small></div>
                <div class="nb-zone-sub">{{ sandboxZones.inventory.lines[0] }}</div>
                <div class="nb-zone-sub" :class="{ 'is-warn': sandboxZones.inventory.danger }">{{ sandboxZones.inventory.lines[1] }}</div>
              </div>

              <div class="nb-zone is-finance" style="--tone: #5b9cff">
                <div class="nb-zone-head">
                  <span class="nb-zone-name"><i />财务战区</span>
                  <span class="nb-tag" :class="sandboxZones.finance.tagTone">{{ sandboxZones.finance.tag }}</span>
                </div>
                <div class="nb-zone-value">{{ sandboxZones.finance.value }}<small>{{ sandboxZones.finance.unit }}</small></div>
                <div class="nb-zone-sub">{{ sandboxZones.finance.lines[0] }}</div>
                <div class="nb-zone-sub" :class="{ 'is-danger': sandboxZones.finance.danger }">{{ sandboxZones.finance.lines[1] }}</div>
              </div>

              <div class="nb-sandbox-hub">
                <span>净利润</span>
                <b>{{ fmtCompactMoney(sandboxNet) }}</b>
                <em>净利率 {{ fmtRate(sandboxNetMargin) }} · 现金净流入 {{ fmtCompactMoney(sandboxFinance.cashFlowNet) }}</em>
              </div>
            </div>
          </div>

          <aside class="nb-sandbox-side">
            <div class="nb-panel" style="--tone: #ff5f7a">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />今日异常热点</div>
                <div class="nb-panel-extra">{{ sandboxHotspots.length }} 条</div>
              </div>
              <div class="nb-panel-body">
                <div class="nb-hot-list">
                  <div v-for="row in sandboxHotspots" :key="row.title" class="nb-hot-row">
                    <span class="nb-hot-dot" :class="row.tone" />
                    <div class="nb-hot-main">
                      <div class="nb-hot-title">{{ row.title }}</div>
                      <div class="nb-hot-meta">{{ row.meta }}</div>
                    </div>
                    <span class="nb-hot-value">{{ row.value }}</span>
                  </div>
                </div>
              </div>
            </div>

            <div class="nb-panel" style="--tone: #54f0c1">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head"><div class="nb-panel-title"><i />战区指标</div></div>
              <div class="nb-panel-body">
                <div class="nb-pulse-list">
                  <div v-for="row in sandboxPulseRows" :key="row.name" class="nb-pulse-row">
                    <span>{{ row.name }}</span>
                    <div class="nb-pulse-bar"><i :style="{ width: row.percent + '%', '--tone': row.tone }" /></div>
                    <b>{{ row.value }}</b>
                  </div>
                </div>
              </div>
            </div>

            <div class="nb-panel" style="--tone: #a78bfa">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />链路堵点</div>
                <div class="nb-panel-extra">订单 / 资金 / 物料</div>
              </div>
              <div class="nb-panel-body">
                <div class="nb-chain-list">
                  <div v-for="chain in sandboxChains" :key="chain.name" class="nb-chain-line">
                    <span class="nb-chain-label">{{ chain.name }}</span>
                    <template v-for="(step, index) in chain.steps" :key="`${chain.name}-${index}`">
                      <span class="nb-chain-step" :class="{ 'is-warn': step.warn }">{{ step.text }}</span>
                      <span v-if="index < chain.steps.length - 1" class="nb-chain-arrow">›</span>
                    </template>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>

        <div class="nb-result-band">
          <div class="nb-result-title"><b>经营结果</b><span>本期 / 年累计</span></div>
          <button
            v-for="cell in sandboxResultCells"
            :key="cell.key"
            class="nb-result-cell"
            :class="cell.tone"
            @click="openSandboxDrawer(cell.key)"
          >
            <span class="nb-rc-label">{{ cell.label }}</span>
            <b class="nb-rc-value">{{ cell.value }}</b>
            <span class="nb-rc-foot">{{ cell.foot }}</span>
          </button>
        </div>

        <div v-if="sandboxErrors.length" class="nb-error-bar">
          <el-icon><Warning /></el-icon>
          <span>{{ sandboxErrors.map((item) => item.message).join('；') }}</span>
        </div>
      </div>

      <el-drawer
        v-model="sandboxDrawerVisible"
        :title="sandboxDrawer.title"
        size="560px"
        class="nb-sandbox-drawer"
        append-to-body
      >
        <div class="nb-drawer-sub">{{ sandboxDrawer.sub }}</div>
        <el-table :data="sandboxDrawer.rows" size="small" class="nb-drawer-table">
          <el-table-column
            v-for="col in sandboxDrawer.columns"
            :key="col.key"
            :prop="col.key"
            :label="col.label"
            :align="col.num ? 'right' : 'left'"
            show-overflow-tooltip
          >
            <template v-if="col.num" #default="{ row }">{{ fmtDrawerCell(col, row) }}</template>
          </el-table-column>
        </el-table>
        <div class="nb-drawer-total">{{ sandboxDrawer.total }}</div>
      </el-drawer>
    </template>

    <template v-else-if="perspective === 'flow'">
      <div v-loading="flowLoading" class="nb-flow-wrap" element-loading-background="rgba(4,9,21,.65)">
        <div class="nb-hero-grid">
          <div
            v-for="(card, index) in flowHeroCards"
            :key="card.label"
            class="nb-hero"
            :style="{ '--i': index, '--tone': card.tone, '--tone-soft': card.soft }"
          >
            <div class="nb-hero-label">
              <el-icon><component :is="card.icon" /></el-icon>
              {{ card.label }}
            </div>
            <div class="nb-hero-value" :class="card.valueClass">{{ card.display }}</div>
            <div class="nb-hero-foot">{{ card.foot }}</div>
          </div>
        </div>

        <div class="nb-flow-main">
          <div class="nb-panel nb-flow-panel" style="--tone: #38e1ff">
            <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
            <div class="nb-panel-head">
              <div class="nb-panel-title"><i />订单流转墙</div>
              <div class="nb-panel-extra">
                <span class="nb-tag is-rose">卡单 {{ flowStuckRows.length }}</span>
                <span class="nb-tag is-amber">超 7 天 {{ flowStuckRows.length }}</span>
              </div>
            </div>
            <div class="nb-panel-body nb-flow-body">
              <div class="nb-flow-board">
                <div v-for="stage in flowStages" :key="stage.key" class="nb-flow-col" :style="{ '--tone': stage.tone }">
                  <div class="nb-flow-col-head">
                    <span class="nb-flow-col-name"><i />{{ stage.label }}</span>
                    <span class="nb-flow-col-count">{{ stage.count }}</span>
                  </div>
                  <div class="nb-flow-col-amount">{{ fmtCompactMoney(stage.amount) }}</div>
                  <div class="nb-flow-col-body">
                    <div
                      v-for="row in stage.rows"
                      :key="`${stage.key}-${row.id}`"
                      class="nb-flow-card"
                      :class="{ 'is-stuck': row.days > 7 }"
                    >
                      <div class="nb-flow-card-top">
                        <span class="nb-flow-name">{{ row.name }}</span>
                        <span class="nb-flow-amount">{{ fmtCompactMoney(row.amount) }}</span>
                      </div>
                      <div class="nb-flow-card-meta">
                        <span>{{ row.days }} 天</span>
                        <span>{{ row.status }}</span>
                      </div>
                    </div>
                    <div v-if="!stage.rows.length" class="nb-empty">暂无{{ stage.label }}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <aside class="nb-flow-side">
            <div class="nb-panel" style="--tone: #ff5f7a">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />卡单 TOP5</div>
                <div class="nb-panel-extra">超 7 天</div>
              </div>
              <div class="nb-panel-body">
                <div v-if="flowStuckRows.length" class="nb-flow-stuck-list">
                  <div
                    v-for="row in flowStuckRows.slice(0, 5)"
                    :key="`${row.stage}-${row.id}`"
                    class="nb-flow-stuck-row"
                    @click="router.push(row.route)"
                  >
                    <span class="nb-flow-stuck-stage" :style="{ color: row.tone }">{{ row.stage }}</span>
                    <div class="nb-flow-stuck-main">
                      <div class="nb-flow-stuck-name">{{ row.name }}</div>
                      <div class="nb-flow-stuck-meta">{{ row.no }} · {{ fmtCompactMoney(row.amount) }}</div>
                    </div>
                    <span class="nb-flow-stuck-days">{{ row.days }} 天</span>
                  </div>
                </div>
                <div v-else class="nb-empty">当前无卡单</div>
              </div>
            </div>

            <div class="nb-panel" style="--tone: #54f0c1">
              <i class="nb-corner tl" /><i class="nb-corner tr" /><i class="nb-corner bl" /><i class="nb-corner br" />
              <div class="nb-panel-head">
                <div class="nb-panel-title"><i />阶段汇总</div>
                <div class="nb-panel-extra">数量 / 金额 / 停留</div>
              </div>
              <div class="nb-panel-body">
                <div class="nb-flow-summary-list">
                  <div v-for="stage in flowStageSummary" :key="stage.key" class="nb-flow-summary-row">
                    <span class="nb-flow-summary-name"><i :style="{ background: stage.tone }" />{{ stage.label }}</span>
                    <span class="nb-flow-summary-count">{{ stage.count }}</span>
                    <b>{{ fmtCompactMoney(stage.amount) }}</b>
                    <small>{{ stage.avgDays.toFixed(1) }} 天</small>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>

        <div v-if="flowErrors.length" class="nb-error-bar">
          <el-icon><Warning /></el-icon>
          <span>{{ flowErrors.map((item) => item.message).join('；') }}</span>
        </div>
      </div>
    </template>

    <div v-else class="nb-placeholder">
      <el-icon :size="34"><Connection /></el-icon>
      <b>{{ currentScene.label }} · 暂未开放</b>
      <span>请选择其他场景。</span>
      <button class="nb-link" @click="perspective = 'production'">返回生产现场</button>
    </div>

    <div v-if="errors.length" class="nb-error-bar">
      <el-icon><Warning /></el-icon>
      <span>{{ errors.map((item) => item.message).join('；') }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import dayjs from 'dayjs'
import {
  Aim, Box, CircleCheck, Coin, Connection, DataAnalysis, DocumentChecked, FullScreen, Monitor, OfficeBuilding, PieChart,
  Refresh, ShoppingCart, Tickets, Timer, TrendCharts, Van, Warning
} from '@element-plus/icons-vue'
import { isRouteVisible } from '@/utils/versionGate'
import { fetchProductionBoard } from '@/api/newBoard'
import { getSaleBoard, getFinanceBoard, getInventoryBoard, getWipValuation } from '@/api/dashboard/dataBoard'
import { opportunityDashboard, listOpportunity } from '@/api/crm/opportunity'
import { listLead } from '@/api/crm/lead'
import { listSaleQuote } from '@/api/sale/saleQuote'
import { listSaleContract } from '@/api/sale/saleContract'
import { listSaleDelivery } from '@/api/sale/saleDelivery'
import { getEmployeeRanking, getMyPendingApprovals } from '@/api/dashboard'
import { listSaleOrder } from '@/api/sale/saleOrder'
import { listAllEmployee } from '@/api/basedata/employee'
import { listCrmCustomer } from '@/api/crm/customer'
import { getPurchaseOrderDashboard, listPurchaseOrder, getPurchaseOrder } from '@/api/purchase/purchaseOrder'
import { listAllSupplier } from '@/api/basedata/supplier'
import { listAllPaymentTerm } from '@/api/basedata/payment-term'
import { pageAp } from '@/api/finance/accountsPayable'
import { listReceipt, getPaymentReceiptDashboard } from '@/api/finance/paymentReceipt'
import { listPayment } from '@/api/finance/paymentVoucher'
import { pageExpense } from '@/api/finance/operationExpense'
import { listSalePreReceipt } from '@/api/finance/salePreReceipt'
import { listPurchasePrePayment } from '@/api/finance/purchasePrePayment'
import { getCostReport } from '@/api/finance/costCalculation'
import { getSaleInvoiceDashboard } from '@/api/sale/saleInvoice'
import { listPurchaseInvoice } from '@/api/purchase/invoice'
import {
  financeExpenseAllocation, financeMonthlyInvoiceSummary
} from '@/api/report'
import { fmtCompactMoney, fmtInt, fmtRate, num } from '@/utils/cockpitFormat'

defineOptions({ name: 'NewBoard' })

const router = useRouter()
const userStore = useUserStore()

const SCENES = [
  { key: 'production', label: '生产现场', icon: Monitor },
  { key: 'sales', label: '销售看板', icon: TrendCharts },
  { key: 'purchase', label: '采购看板', icon: ShoppingCart },
  { key: 'finance', label: '财务看板', icon: Coin },
  { key: 'flow', label: '订单流转', icon: Connection },
  { key: 'sandbox', label: '公司沙盘', icon: DataAnalysis }
]
const PERIODS = [
  { value: 'day', label: '今日' },
  { value: 'week', label: '本周' },
  { value: 'month', label: '本月' },
  { value: 'quarter', label: '本季' },
  { value: 'year', label: '本年' }
]
const FLOOR_CARD_POSITIONS = [
  { left: '27%', top: '25%' },
  { left: '53%', top: '22%' },
  { left: '70%', top: '37%' },
  { left: '47%', top: '58%' }
]
const FLOOR_ZONE_POSITIONS = [
  { points: '120,150 430,105 500,240 195,295', labelX: 300, labelY: 140, stroke: 'rgba(56,225,255,.55)', fill: 'rgba(56,225,255,.065)' },
  { points: '470,100 820,125 860,255 520,240', labelX: 660, labelY: 130, stroke: 'rgba(167,139,250,.55)', fill: 'rgba(167,139,250,.065)' },
  { points: '230,335 620,305 790,435 380,485', labelX: 500, labelY: 350, stroke: 'rgba(84,240,193,.55)', fill: 'rgba(84,240,193,.065)' }
]
const CENTER_COLORS = ['#38e1ff', '#54f0c1', '#ffb454', '#a78bfa', '#ff5f7a']

// 2026-12-17 版本划分重构：新看板按勾选的菜单/版本显示场景——
// 生产现场只给能看到「生产管理」菜单的账号（生产管理=旗舰版专属）；销售/采购/财务/订单流转/公司沙盘 三档都可看
const scenes = computed(() => SCENES.filter((item) => item.key !== 'production'
  || isRouteVisible('/production', userStore.menuRoutePaths || [])))
const periods = PERIODS

function defaultScene() {
  const keys = scenes.value.map((item) => item.key)
  const roles = (userStore.roles || []).map((role) => String(role).toUpperCase())
  let preferred = 'production'
  if (userStore.isAdmin || roles.some((role) => ['ADMIN', 'SUPER_ADMIN'].includes(role))) preferred = 'sandbox'
  else if (roles.some((role) => role.startsWith('FINANCE'))) preferred = 'finance'
  else if (roles.some((role) => role.startsWith('PURCHASE') || role.startsWith('WAREHOUSE'))) preferred = 'purchase'
  else if (roles.some((role) => role.startsWith('PRODUCTION') || role.startsWith('QC'))) preferred = 'production'
  else if (roles.some((role) => role.startsWith('SALES') || role.startsWith('CRM'))) preferred = 'sales'
  if (keys.includes(preferred)) return preferred
  return keys[0] || preferred
}

const perspective = ref(defaultScene())
// 可见场景变化（如登录信息刷新）时，当前场景不在可见列表则切到第一个可用场景
watch(scenes, (list) => {
  if (list.length && !list.some((item) => item.key === perspective.value)) {
    perspective.value = list[0].key
  }
})

// 大屏：整页进入浏览器全屏，再点退出
const isFullscreen = ref(false)
function toggleFullscreen() {
  if (!document.fullscreenElement) {
    const el = document.documentElement
    if (el && el.requestFullscreen) {
      el.requestFullscreen().then(() => { isFullscreen.value = true }).catch(() => {})
    }
  } else if (document.exitFullscreen) {
    document.exitFullscreen().then(() => { isFullscreen.value = false }).catch(() => {})
  }
}
function onFullscreenChange() {
  isFullscreen.value = !!document.fullscreenElement
}
const period = ref('month')
const loading = ref(true)
const productionLoaded = ref(false)
const refreshing = ref(false)
const errors = ref([])
const lastUpdated = ref('')
const payload = ref({})
const now = ref(dayjs())
const selectedGroupKey = ref('')
const salesPayload = ref({})
const salesErrors = ref([])
const salesLoading = ref(false)
const salesLoaded = ref(false)
const selectedSalesOrderId = ref(null)
const selectedCustomerName = ref('')
const purchasePayload = ref({})
const purchaseErrors = ref([])
const purchaseLoading = ref(false)
const purchaseLoaded = ref(false)
const financePayload = ref({})
const financeErrors = ref([])
const financeLoading = ref(false)
const financeLoaded = ref(false)
const sandboxPayload = ref({})
const sandboxErrors = ref([])
const sandboxLoading = ref(false)
const sandboxLoaded = ref(false)
const sandboxDrawerVisible = ref(false)
const sandboxDrawer = ref({ title: '', sub: '', columns: [], rows: [], total: '' })
const flowPayload = ref({})
const flowErrors = ref([])
const flowLoading = ref(false)
const flowLoaded = ref(false)
let clockTimer = 0

const currentScene = computed(() => SCENES.find((item) => item.key === perspective.value) || SCENES[0])
const activeErrors = computed(() => {
  if (perspective.value === 'sales') return salesErrors.value
  if (perspective.value === 'purchase') return purchaseErrors.value
  if (perspective.value === 'finance') return financeErrors.value
  if (perspective.value === 'sandbox') return sandboxErrors.value
  if (perspective.value === 'flow') return flowErrors.value
  return errors.value
})
const clockTime = computed(() => now.value.format('HH:mm:ss'))
const clockDate = computed(() => {
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  return `${now.value.format('YYYY-MM-DD')} ${weekdays[now.value.day()]}`
})

const orders = computed(() => payload.value.orders?.records || [])
const ordersTotal = computed(() => num(payload.value.orders?.total))
const groups = computed(() => (Array.isArray(payload.value.groups) ? payload.value.groups : []))
const qc = computed(() => payload.value.qc || {})
const centers = computed(() => (Array.isArray(payload.value.centers) ? payload.value.centers : []))
const inventory = computed(() => payload.value.inventory || {})
const reportDashboard = computed(() => payload.value.reportDashboard || {})
const workOrderDashboard = computed(() => payload.value.workOrderDashboard || {})
const reports = computed(() => payload.value.reports?.records || [])
const spc = computed(() => payload.value.spc || null)
const spcItem = computed(() => payload.value.spcItem || null)
const allOps = computed(() => groups.value.flatMap((group) => (Array.isArray(group.ops) ? group.ops : [])))

const todayStr = dayjs().format('YYYY-MM-DD')
const monthKey = dayjs().format('YYYY-MM')

const activeGroups = computed(() => groups.value.filter((group) => (group.ops || []).some((op) => !['已完工', '已取消'].includes(op.operationStatus))))
const delayedGroups = computed(() => groups.value.filter((group) => (group.ops || []).some((op) => num(op.overdueDays) > 0 && !['已完工', '已取消'].includes(op.operationStatus))))
const todayOutput = computed(() => reports.value
  .filter((row) => String(row.reportDate || '') === todayStr)
  .reduce((sum, row) => sum + num(row.qualifiedQuantity), 0))
const monthOutput = computed(() => reports.value
  .filter((row) => String(row.reportDate || '').startsWith(monthKey))
  .reduce((sum, row) => sum + num(row.qualifiedQuantity), 0))
const finishedOps = computed(() => allOps.value.filter((op) => op.operationStatus === '已完工' && op.actualEndDate && op.planEndDate))
const onTimeRate = computed(() => {
  if (!finishedOps.value.length) return null
  const onTime = finishedOps.value.filter((op) => String(op.actualEndDate) <= String(op.planEndDate)).length
  return (onTime / finishedOps.value.length) * 100
})
const passRate = computed(() => (num(qc.value.batchCount) > 0 ? num(qc.value.passRate) : null))
const cpk = computed(() => (spc.value && spc.value.cpk != null ? num(spc.value.cpk) : null))
const cpkLevel = computed(() => spc.value?.cpkLevel || '')
const findings = computed(() => (Array.isArray(spc.value?.findings) ? spc.value.findings : []))
const topFinding = computed(() => findings.value[0] || null)
const shortageList = computed(() => (Array.isArray(inventory.value.shortageList) ? inventory.value.shortageList : []))
const shortageSkuCount = computed(() => num(inventory.value.shortageSkuCount) || shortageList.value.length)

const heroCards = computed(() => [
  {
    label: '在制工单',
    display: String(activeGroups.value.length || groups.value.length),
    foot: `已生效 ${workOrderDashboard.value.approved ?? 0} · 草稿 ${workOrderDashboard.value.draft ?? 0}`,
    icon: Tickets,
    tone: '#38e1ff',
    soft: 'rgba(56,225,255,.16)'
  },
  {
    label: '超期工单',
    display: String(delayedGroups.value.length),
    foot: '工序计划完工日已过',
    icon: Timer,
    tone: '#ff5f7a',
    soft: 'rgba(255,95,122,.16)',
    valueClass: delayedGroups.value.length ? 'is-rose' : ''
  },
  {
    label: '今日产出',
    display: fmtInt(todayOutput.value),
    foot: `本月 ${fmtInt(monthOutput.value)} 件`,
    icon: Monitor,
    tone: '#54f0c1',
    soft: 'rgba(84,240,193,.16)'
  },
  {
    label: '完工准时率',
    display: fmtRate(onTimeRate.value || 0),
    foot: `已完工工序 ${finishedOps.value.length} 道`,
    icon: CircleCheck,
    tone: '#ffb454',
    soft: 'rgba(255,180,84,.16)'
  },
  {
    label: '一次合格率',
    display: fmtRate(passRate.value || 0),
    foot: `检验 ${qc.value.batchCount || 0} 批 · 不良 ${qc.value.defectBatchCount || 0} 批`,
    icon: Box,
    tone: '#a78bfa',
    soft: 'rgba(167,139,250,.16)',
    valueClass: passRate.value != null && passRate.value < 95 ? 'is-warn' : ''
  }
])

const kpiMetrics = computed(() => [
  { label: '工单总数', value: workOrderDashboard.value.totalWorkOrders ?? ordersTotal.value },
  { label: '已生效', value: workOrderDashboard.value.approved ?? 0 },
  { label: '草稿', value: workOrderDashboard.value.draft ?? 0 },
  { label: '在制工序', value: allOps.value.filter((op) => ['进行中', '完工待检'].includes(op.operationStatus)).length },
  { label: '待派工工序', value: allOps.value.filter((op) => op.operationStatus === '待派工' || op.unassigned).length },
  { label: '本月报工', value: reportDashboard.value.monthCount ?? 0 },
  { label: '缺料 SKU', value: shortageSkuCount.value, tone: shortageSkuCount.value ? 'is-rose' : '' },
  { label: 'SPC Cpk', value: (cpk.value || 0).toFixed(2), tone: cpk.value != null && cpk.value < 1 ? 'is-rose' : '' }
])

const centerStats = computed(() => {
  const map = new Map()
  centers.value.forEach((center) => {
    map.set(center.workCenterId, {
      id: center.workCenterId,
      name: center.workCenterName || `工作中心 ${center.workCenterId}`,
      ops: 0,
      overdue: 0,
      completed: 0
    })
  })
  allOps.value.forEach((op) => {
    if (op.workCenterId == null) return
    if (!map.has(op.workCenterId)) {
      map.set(op.workCenterId, {
        id: op.workCenterId,
        name: op.workCenterName || `工作中心 ${op.workCenterId}`,
        ops: 0,
        overdue: 0,
        completed: 0
      })
    }
    const row = map.get(op.workCenterId)
    row.ops += 1
    if (op.operationStatus === '已完工') row.completed += 1
    if (num(op.overdueDays) > 0 && !['已完工', '已取消'].includes(op.operationStatus)) row.overdue += 1
  })
  const rows = [...map.values()].filter((row) => row.ops > 0)
  const max = Math.max(1, ...rows.map((row) => row.ops))
  return rows
    .map((row) => ({ ...row, percent: Math.max(6, (row.ops / max) * 100) }))
    .sort((a, b) => b.ops - a.ops)
})

const alerts = computed(() => {
  const list = []
  if (delayedGroups.value.length) {
    list.push({ level: 'danger', title: `${delayedGroups.value.length} 张工单工序超期`, meta: '生产 · 计划完工日已过', value: `${delayedGroups.value.length} 单` })
  }
  if (num(qc.value.defectBatchCount) > 0) {
    list.push({ level: 'danger', title: '本期检验不合格批次', meta: '质量 · 质检记录', value: `${qc.value.defectBatchCount} 批` })
  }
  if (shortageSkuCount.value > 0) {
    list.push({ level: 'warn', title: '库存低于安全库存', meta: '库存 · 缺料', value: `${shortageSkuCount.value} 项` })
  }
  const unassigned = allOps.value.filter((op) => op.unassigned || op.operationStatus === '待派工').length
  if (unassigned) {
    list.push({ level: 'warn', title: '待派工工序', meta: '生产 · 需要派工', value: `${unassigned} 道` })
  }
  return list
})

const orderStatusRows = computed(() => {
  const rows = [
    { label: '草稿', value: num(workOrderDashboard.value.draft), color: '#38e1ff' },
    { label: '待审核', value: num(workOrderDashboard.value.pending), color: '#ffb454' },
    { label: '已生效', value: num(workOrderDashboard.value.approved), color: '#54f0c1' },
    { label: '已关闭', value: num(workOrderDashboard.value.closed), color: '#a78bfa' }
  ]
  const max = Math.max(1, ...rows.map((row) => row.value))
  return rows.map((row) => ({ ...row, percent: (row.value / max) * 100 }))
})

function groupProgress(group) {
  const ops = group.ops || []
  const plan = ops.reduce((sum, op) => sum + num(op.planQuantity), 0)
  const reported = ops.reduce((sum, op) => sum + num(op.reportedQuantity), 0)
  return plan > 0 ? Math.min(100, Math.round((reported / plan) * 100)) : 0
}
function groupDelayed(group) {
  return (group.ops || []).some((op) => num(op.overdueDays) > 0 && !['已完工', '已取消'].includes(op.operationStatus))
}
function groupStatusText(group) {
  if (groupDelayed(group)) return '超期'
  const ops = group.ops || []
  if (ops.length && ops.every((op) => op.operationStatus === '已完工')) return '已完工'
  if (ops.some((op) => ['进行中', '完工待检'].includes(op.operationStatus))) return '进行中'
  return '待派工'
}
const floorGroups = computed(() => groups.value.slice(0, FLOOR_CARD_POSITIONS.length).map((group, index) => ({
  ...group,
  position: FLOOR_CARD_POSITIONS[index],
  progress: groupProgress(group),
  reported: (group.ops || []).reduce((sum, op) => sum + num(op.reportedQuantity), 0),
  plan: (group.ops || []).reduce((sum, op) => sum + num(op.planQuantity), 0),
  delayed: groupDelayed(group),
  statusText: groupStatusText(group)
})))

const floorZones = computed(() => {
  const rows = centerStats.value.slice(0, FLOOR_ZONE_POSITIONS.length)
  if (!rows.length) return [{ name: '生产现场', ...FLOOR_ZONE_POSITIONS[0] }]
  return rows.map((row, index) => ({ ...row, ...FLOOR_ZONE_POSITIONS[index] }))
})

const currentGroup = computed(() => groups.value.find((group) => group.key === selectedGroupKey.value) || groups.value[0] || null)
const currentGroupOps = computed(() => (currentGroup.value?.ops || []).slice().sort((a, b) => num(a.lineNo) - num(b.lineNo)))
const currentOperation = computed(() => currentGroupOps.value.find((op) => !['已完工', '已取消'].includes(op.operationStatus)) || null)

function opState(op) {
  if (op.operationStatus === '已完工') return 'done'
  if (num(op.overdueDays) > 0) return 'blocked'
  if (['进行中', '完工待检'].includes(op.operationStatus)) return 'current'
  return 'waiting'
}
function opDot(op, index) {
  const state = opState(op)
  if (state === 'done') return '✓'
  if (state === 'blocked') return '!'
  if (state === 'current') return '●'
  return index + 1
}
function centerColor(index) {
  return CENTER_COLORS[index % CENTER_COLORS.length]
}
function selectGroup(key) {
  selectedGroupKey.value = key
}
function shortName(name) {
  const text = String(name || '未命名客户').replace(/^【[^】]+】/, '')
  return text.length > 7 ? text.slice(0, 7) + '…' : text
}
function goWorkOrders() {
  router.push('/production/workorders')
}
function goSpc() {
  router.push('/databoard/spc')
}
function goInventory() {
  router.push('/inventory/current?belowMinStock=1')
}

// ==================== 销售场景 ====================
const sale = computed(() => salesPayload.value.sale || {})
const opportunity = computed(() => salesPayload.value.opportunity || {})
const opportunityList = computed(() => salesPayload.value.oppList?.records || [])
const saleOrders = computed(() => salesPayload.value.saleOrders?.records || [])
const customers = computed(() => salesPayload.value.customers?.records || [])
const employees = computed(() => salesPayload.value.employees || [])
const employeeRanking = computed(() => salesPayload.value.ranking || [])
const pendingSales = computed(() => (salesPayload.value.pending || []).filter((item) => (
  /SALE|QUOTE|CRM/.test(String(item.type || '')) || /销售|报价/.test(String(item.typeName || ''))
)))

const hasSalesTarget = computed(() => num(sale.value.targetAmount) > 0)
const salesGap = computed(() => Math.max(0, num(sale.value.targetAmount) - num(sale.value.periodSale)))
const pipelineCoverage = computed(() => (salesGap.value > 0 ? num(sale.value.pipelineAmount) / salesGap.value : null))
const saleTrend = computed(() => (sale.value.saleTrend || []).map((row) => ({ month: row.month, amount: num(row.amount) })))
const saleDelta = computed(() => {
  const rows = saleTrend.value
  if (rows.length < 2) return null
  const last = rows[rows.length - 1].amount
  const prev = rows[rows.length - 2].amount
  return prev ? ((last - prev) / prev) * 100 : null
})
const paybackRate = computed(() => num(sale.value.paybackRate))

const salesHeroCards = computed(() => [
  {
    label: '本月签约',
    display: fmtCompactMoney(sale.value.periodSale),
    foot: `今日 ${fmtCompactMoney(sale.value.todaySale)} · ${fmtInt(sale.value.orderCount)} 笔`,
    delta: saleDelta.value,
    icon: TrendCharts,
    tone: '#38e1ff',
    soft: 'rgba(56,225,255,.16)'
  },
  {
    label: '目标达成',
    display: fmtRate(hasSalesTarget.value ? sale.value.targetRate : 0),
    foot: hasSalesTarget.value
      ? `目标 ${fmtCompactMoney(sale.value.targetAmount)} · 缺口 ${fmtCompactMoney(salesGap.value)}`
      : '目标 ¥0.00',
    icon: Aim,
    tone: '#ffb454',
    soft: 'rgba(255,180,84,.16)',
    valueClass: hasSalesTarget.value && num(sale.value.targetWarn) ? 'is-warn' : 'is-muted'
  },
  {
    label: '商机储备',
    display: fmtCompactMoney(sale.value.pipelineAmount),
    foot: `在手 ${fmtInt(sale.value.pipelineCount)} 个 · 逾期跟进 ${fmtInt(opportunity.value.overdueFollowUps)}`,
    icon: Connection,
    tone: '#a78bfa',
    soft: 'rgba(167,139,250,.16)'
  },
  {
    label: '回款率',
    display: fmtRate(paybackRate.value),
    foot: `逾期应收 ${fmtCompactMoney(sale.value.arOverdue)}`,
    icon: Coin,
    tone: '#54f0c1',
    soft: 'rgba(84,240,193,.16)'
  },
  {
    label: '逾期应收',
    display: fmtCompactMoney(sale.value.arOverdue),
    foot: `${fmtInt((sale.value.overdueByCustomer || []).length)} 家客户`,
    icon: Warning,
    tone: '#ff5f7a',
    soft: 'rgba(255,95,122,.16)',
    valueClass: num(sale.value.arOverdue) > 0 ? 'is-rose' : ''
  }
])

const customerRows = computed(() => {
  const map = new Map()
  for (const order of saleOrders.value) {
    const name = order.customerName || order.customerShortName || (order.customerId ? `客户 ${order.customerId}` : '未指定客户')
    const amount = num(order.netAmount ?? order.totalAmount)
    const row = map.get(name) || { name, amount: 0, orders: 0, overdue: 0, overdueDays: 0, customerId: order.customerId }
    row.amount += amount
    row.orders += 1
    row.customerId = row.customerId || order.customerId
    map.set(name, row)
  }
  for (const item of sale.value.overdueByCustomer || []) {
    const name = item.customerName || '未指定客户'
    const row = map.get(name) || { name, amount: 0, orders: 0, overdue: 0, overdueDays: 0, customerId: null }
    row.overdue = num(item.overdueAmount)
    row.overdueDays = num(item.overdueDays)
    map.set(name, row)
  }
  return [...map.values()]
    .filter((row) => row.amount > 0 || row.overdue > 0)
    .sort((a, b) => (b.amount + b.overdue) - (a.amount + a.overdue))
})
const customerTotal = computed(() => customerRows.value.reduce((sum, row) => sum + row.amount, 0))
const top5Share = computed(() => {
  if (!customerTotal.value) return 0
  const top = customerRows.value.slice(0, 5).reduce((sum, row) => sum + row.amount, 0)
  return (top / customerTotal.value) * 100
})
const newCustomerCount = computed(() => customers.value.filter((row) => (
  row.createdAt && dayjs(row.createdAt).isAfter(dayjs().startOf('month'))
)).length)
const dormantCustomerCount = computed(() => customers.value.filter((row) => (
  row.lastContactDate && dayjs(row.lastContactDate).isBefore(dayjs().subtract(30, 'day'))
)).length)
const overdueCustomerCount = computed(() => (sale.value.overdueByCustomer || []).length)

const TOWER_POSITIONS = [
  { x: 280, y: 235, w: 58 },
  { x: 700, y: 220, w: 56 },
  { x: 370, y: 400, w: 54 },
  { x: 630, y: 390, w: 52 },
  { x: 770, y: 310, w: 50 },
  { x: 240, y: 330, w: 48 }
]
const TOWER_COLORS = ['#38e1ff', '#54f0c1', '#a78bfa', '#5b9cff', '#ffb454', '#ff5f7a']
const customerTowers = computed(() => {
  const rows = customerRows.value.slice(0, 5)
  const max = Math.max(1, ...rows.map((row) => row.amount))
  return rows.map((row, index) => {
    const pos = TOWER_POSITIONS[index]
    const height = 58 + (row.amount / max) * 92
    const top = pos.y - height
    const overdue = row.overdue > 0
    return {
      ...row,
      ...pos,
      h: height,
      top,
      color: overdue ? '#ff5f7a' : TOWER_COLORS[index % TOWER_COLORS.length],
      sidePoints: `${pos.x + pos.w / 2},${top} ${pos.x + pos.w / 2 + 12},${top - 8} ${pos.x + pos.w / 2 + 12},${pos.y - 8} ${pos.x + pos.w / 2},${pos.y}`,
      topPoints: `${pos.x - pos.w / 2},${top} ${pos.x},${top - 12} ${pos.x + pos.w / 2},${top} ${pos.x},${top + 12}`
    }
  })
})
const selectedCustomer = computed(() => customerRows.value.find((row) => row.name === selectedCustomerName.value) || null)

const employeeNameMap = computed(() => new Map((employees.value || []).map((row) => [row.employeeId, row.employeeName])))
const rankingRows = computed(() => {
  let rows = employeeRanking.value
    .map((row) => ({
      name: row.employeeName || employeeNameMap.value.get(row.employeeId) || `员工 ${row.employeeId}`,
      amount: num(row.amount),
      orders: num(row.orderCount),
      dept: row.departmentName || ''
    }))
    .filter((row) => row.amount > 0 || row.orders > 0)
  if (!rows.length) {
    const map = new Map()
    for (const order of saleOrders.value) {
      const name = order.salerName || `销售 ${order.salerId ?? '-'}`
      const row = map.get(name) || { name, amount: 0, orders: 0, dept: '' }
      row.amount += num(order.netAmount ?? order.totalAmount)
      row.orders += 1
      map.set(name, row)
    }
    rows = [...map.values()]
  }
  rows.sort((a, b) => b.amount - a.amount)
  const max = Math.max(1, ...rows.map((row) => row.amount))
  return rows.slice(0, 5).map((row, index) => ({ ...row, rank: index + 1, percent: (row.amount / max) * 100 }))
})

const FUNNEL_STAGES = ['初步接触', '需求确认', '方案报价', '商务谈判', '成交']
const funnelRows = computed(() => {
  const dist = opportunity.value.stageDist || {}
  let rows = FUNNEL_STAGES.map((name) => ({ name, count: num(dist[name]) }))
  const max = Math.max(1, ...rows.map((row) => row.count))
  return rows.map((row) => ({ ...row, width: Math.max(6, (row.count / max) * 100) }))
})
const funnelTotal = computed(() => funnelRows.value.reduce((sum, row) => sum + row.count, 0))
const stuckOpportunities = computed(() => {
  const today = dayjs()
  return opportunityList.value
    .filter((row) => !row.isClosed)
    .map((row) => {
      const base = row.nextFollowUpDate || row.expectedCloseDate
      return { ...row, overdueDays: base ? today.diff(dayjs(base), 'day') : 0 }
    })
    .filter((row) => row.overdueDays > 0)
    .sort((a, b) => num(b.estimatedAmount) - num(a.estimatedAmount))
    .slice(0, 3)
})

const customerLevelRows = computed(() => {
  const rows = (sale.value.customerLevelDist || []).filter((row) => num(row.value) > 0)
  const total = rows.reduce((sum, row) => sum + num(row.value), 0)
  const colors = ['#38e1ff', '#54f0c1', '#ffb454', '#a78bfa', '#ff5f7a']
  return rows.slice(0, 4).map((row, index) => ({
    name: row.name || '未分级',
    value: num(row.value),
    percent: total ? (num(row.value) / total) * 100 : 0,
    color: colors[index % colors.length]
  }))
})

const recentSaleOrders = computed(() => {
  const rows = [...saleOrders.value]
  rows.sort((a, b) => String(b.createdAt || b.orderDate || '').localeCompare(String(a.createdAt || a.orderDate || '')))
  return rows.slice(0, 5)
})
const selectedSaleOrder = computed(() => (
  recentSaleOrders.value.find((row) => row.orderId === selectedSalesOrderId.value) || recentSaleOrders.value[0] || null
))
const saleOrderChain = computed(() => {
  const order = selectedSaleOrder.value
  if (!order) return []
  const total = num(order.netAmount ?? order.totalAmount)
  const received = num(order.receivedAmount)
  return [
    {
      name: '下单',
      state: order.status && order.status !== '草稿' ? 'done' : 'current',
      meta: order.orderDate || '—',
      tag: order.status || '草稿'
    },
    {
      name: '审核',
      state: ['已生效', '已关闭'].includes(order.status) || order.approvalStatus === '已生效'
        ? 'done'
        : (order.approvalStatus === '待审核' ? 'current' : 'waiting'),
      meta: order.approvalStatus || '—',
      tag: order.approvalStatus || '—'
    },
    {
      name: '发货',
      state: order.hasEffectiveDelivery ? 'done' : 'waiting',
      meta: order.deliveryDate || '—',
      tag: order.hasEffectiveDelivery ? '已发货' : '未发货'
    },
    {
      name: '开票',
      state: order.isInvoiced === '是' ? 'done' : 'waiting',
      meta: order.invoiceType || '—',
      tag: order.isInvoiced === '是' ? '已开票' : '未开票'
    },
    {
      name: '回款',
      state: total > 0 && received >= total ? 'done' : (received > 0 ? 'current' : 'waiting'),
      meta: `${fmtCompactMoney(received)} / ${fmtCompactMoney(total)}`,
      tag: total > 0 && received >= total ? '已收齐' : '未收齐'
    }
  ]
})

async function loadSales() {
  salesLoading.value = true
  const tasks = [
    ['sale', () => getSaleBoard(period.value)],
    ['opportunity', () => opportunityDashboard()],
    ['oppList', () => listOpportunity({ current: 1, size: 100, isClosed: 0 })],
    ['ranking', () => getEmployeeRanking(dayjs().format('YYYY-MM'))],
    ['employees', () => listAllEmployee()],
    ['saleOrders', () => listSaleOrder({ current: 1, size: 200 })],
    ['customers', () => listCrmCustomer({ current: 1, size: 500 })],
    ['pending', () => getMyPendingApprovals()]
  ]
  const results = await Promise.allSettled(tasks.map(([, fn]) => fn()))
  const data = {}
  const nextErrors = []
  tasks.forEach(([key], index) => {
    const result = results[index]
    if (result.status === 'fulfilled') data[key] = result.value
    else nextErrors.push({ key, message: toErrorMessage(result.reason) })
  })
  salesPayload.value = data
  salesErrors.value = nextErrors
  if (!selectedSalesOrderId.value) selectedSalesOrderId.value = (data.saleOrders?.records || [])[0]?.orderId || null
  if (!selectedCustomerName.value) selectedCustomerName.value = customerRows.value[0]?.name || ''
  salesLoading.value = false
  salesLoaded.value = true
}
function toErrorMessage(reason) {
  if (!reason) return '数据暂不可用'
  if (typeof reason === 'string') return reason
  return reason.message || '数据暂不可用'
}

// ==================== 采购场景 ====================
const purchaseDashboard = computed(() => purchasePayload.value.dashboard || {})
const purchaseOrders = computed(() => purchasePayload.value.orders?.records || [])
const supplierList = computed(() => purchasePayload.value.suppliers || [])
const purchaseInventory = computed(() => purchasePayload.value.inventory || {})
const purchaseDetails = computed(() => purchasePayload.value.details || [])
const supplierNameMap = computed(() => new Map((supplierList.value || []).map((row) => [row.supplierId, row.supplierName || row.supplierCode])))
const purchaseShortageRows = computed(() => (Array.isArray(purchaseInventory.value.shortageList) ? purchaseInventory.value.shortageList : []))
const purchaseShortageCount = computed(() => num(purchaseInventory.value.shortageSkuCount) || purchaseShortageRows.value.length)

function supplierName(order) {
  return supplierNameMap.value.get(order.supplierId) || order.supplierName || (order.supplierId ? `供应商 ${order.supplierId}` : '未指定供应商')
}
function daysUntil(date) {
  if (!date) return null
  return dayjs(String(date).slice(0, 10)).startOf('day').diff(dayjs().startOf('day'), 'day')
}
const purchaseInTransit = computed(() => purchaseOrders.value.filter((order) => (
  order.status === '已生效' && order.inboundStatus !== '已入库'
)))
const purchaseLateOrders = computed(() => purchaseInTransit.value
  .map((order) => ({ ...order, days: daysUntil(order.deliveryDate) }))
  .filter((order) => order.days !== null && order.days < 0)
  .sort((a, b) => a.days - b.days))
const purchaseMonthAmount = computed(() => purchaseOrders.value
  .filter((order) => String(order.orderDate || '').startsWith(monthKey) && !['已取消', '已作废'].includes(order.status))
  .reduce((sum, order) => sum + num(order.netAmount ?? order.totalAmount), 0))
const purchaseInTransitAmount = computed(() => purchaseInTransit.value
  .reduce((sum, order) => sum + num(order.netAmount ?? order.totalAmount), 0))

const supplierRows = computed(() => {
  const map = new Map()
  for (const order of purchaseOrders.value) {
    const name = supplierName(order)
    const key = name || String(order.supplierId ?? 'unknown')
    const row = map.get(key) || { id: key, name, amount: 0, orders: 0, late: 0 }
    row.amount += num(order.netAmount ?? order.totalAmount)
    row.orders += 1
    if (order.deliveryDate && daysUntil(order.deliveryDate) < 0 && order.status === '已生效' && order.inboundStatus !== '已入库') row.late += 1
    map.set(key, row)
  }
  const rows = [...map.values()].sort((a, b) => b.amount - a.amount)
  const max = Math.max(1, ...rows.map((row) => row.amount))
  return rows.slice(0, 5).map((row) => ({ ...row, percent: (row.amount / max) * 100 }))
})

const inTransitRows = computed(() => purchaseInTransit.value
  .map((order) => ({ ...order, days: daysUntil(order.deliveryDate), amount: num(order.netAmount ?? order.totalAmount) }))
  .sort((a, b) => (a.days ?? 999) - (b.days ?? 999))
  .slice(0, 5))
const arrivalRiskRows = computed(() => purchaseLateOrders.value.slice(0, 5))

const weekStart = dayjs().subtract((dayjs().day() + 6) % 7, 'day').startOf('day')
const WEEK_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const weeklyArrivals = computed(() => Array.from({ length: 7 }, (_, index) => {
  const date = weekStart.add(index, 'day')
  const key = date.format('YYYY-MM-DD')
  const rows = purchaseOrders.value.filter((order) => String(order.deliveryDate || '').slice(0, 10) === key)
  return {
    label: WEEK_LABELS[index],
    date: date.format('MM-DD'),
    count: rows.length,
    amount: rows.reduce((sum, order) => sum + num(order.netAmount ?? order.totalAmount), 0),
    late: date.isBefore(dayjs().startOf('day')) && rows.some((order) => order.status === '已生效' && order.inboundStatus !== '已入库')
  }
}))

const materialRows = computed(() => {
  const map = new Map()
  for (const detail of purchaseDetails.value) {
    const date = String(detail.orderDate || detail.createdAt || '').slice(0, 10)
    for (const item of detail.items || []) {
      const key = item.materialId ?? item.materialName ?? item.materialCode
      const row = map.get(key) || {
        name: item.materialName || item.materialCode || '未命名物料',
        code: item.materialCode || '',
        amount: 0,
        qty: 0,
        prices: []
      }
      row.amount += num(item.netAmount ?? item.amount)
      row.qty += num(item.quantity)
      if (num(item.unitPrice) > 0) row.prices.push({ date, price: num(item.unitPrice) })
      map.set(key, row)
    }
  }
  return [...map.values()]
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5)
    .map((row) => {
      const prices = [...row.prices].sort((a, b) => String(b.date).localeCompare(String(a.date)))
      const latest = prices[0]?.price ?? null
      const previous = prices.find((item, index) => index > 0 && item.price !== latest)?.price ?? null
      return {
        ...row,
        latest,
        change: latest != null && previous ? ((latest - previous) / previous) * 100 : null
      }
    })
})

const purchaseHeroCards = computed(() => [
  {
    label: '本月采购额',
    display: fmtCompactMoney(purchaseMonthAmount.value),
    foot: `${purchaseDashboard.value.monthOrders || 0} 单 · 已生效 ${purchaseDashboard.value.approvedOrders || 0}`,
    icon: ShoppingCart,
    tone: '#ffb454',
    soft: 'rgba(255,180,84,.16)'
  },
  {
    label: '采购订单',
    display: fmtInt(purchaseDashboard.value.totalOrders ?? purchaseOrders.value.length),
    foot: `草稿 ${purchaseDashboard.value.draftOrders || 0} · 已关闭 ${purchaseDashboard.value.closedOrders || 0}`,
    icon: Tickets,
    tone: '#38e1ff',
    soft: 'rgba(56,225,255,.16)'
  },
  {
    label: '待审核',
    display: fmtInt(purchaseDashboard.value.pendingOrders || 0),
    foot: `草稿 ${purchaseDashboard.value.draftOrders || 0} 单待提交`,
    icon: DocumentChecked,
    tone: '#a78bfa',
    soft: 'rgba(167,139,250,.16)',
    valueClass: num(purchaseDashboard.value.pendingOrders) > 0 ? 'is-warn' : ''
  },
  {
    label: '在途金额',
    display: fmtCompactMoney(purchaseInTransitAmount.value),
    foot: `在途 ${purchaseInTransit.value.length} 单 · 逾期 ${purchaseLateOrders.value.length} 单`,
    icon: Van,
    tone: '#54f0c1',
    soft: 'rgba(84,240,193,.16)'
  },
  {
    label: '缺料 SKU',
    display: fmtInt(purchaseShortageCount.value),
    foot: `库存总额 ${fmtCompactMoney(purchaseInventory.value.stockTotalAmount)}`,
    icon: Warning,
    tone: '#ff5f7a',
    soft: 'rgba(255,95,122,.16)',
    valueClass: purchaseShortageCount.value > 0 ? 'is-rose' : ''
  }
])

const purchaseKpis = computed(() => [
  { label: '草稿', value: purchaseDashboard.value.draftOrders ?? 0 },
  { label: '本月新增', value: purchaseDashboard.value.monthOrders ?? 0 },
  { label: '已生效', value: purchaseDashboard.value.approvedOrders ?? 0 },
  { label: '已关闭', value: purchaseDashboard.value.closedOrders ?? 0 },
  { label: '在途单', value: purchaseInTransit.value.length },
  { label: '到货逾期', value: purchaseLateOrders.value.length, tone: purchaseLateOrders.value.length ? 'is-rose' : '' },
  { label: '供应商数', value: supplierList.value.length },
  { label: '缺料 SKU', value: purchaseShortageCount.value, tone: purchaseShortageCount.value ? 'is-rose' : '' }
])

async function loadPurchase() {
  purchaseLoading.value = true
  const tasks = [
    ['dashboard', () => getPurchaseOrderDashboard()],
    ['orders', () => listPurchaseOrder({ current: 1, size: 200 })],
    ['suppliers', () => listAllSupplier()],
    ['inventory', () => getInventoryBoard(period.value)]
  ]
  const results = await Promise.allSettled(tasks.map(([, fn]) => fn()))
  const data = {}
  const nextErrors = []
  tasks.forEach(([key], index) => {
    const result = results[index]
    if (result.status === 'fulfilled') data[key] = result.value
    else nextErrors.push({ key, message: toErrorMessage(result.reason) })
  })
  const detailOrders = (data.orders?.records || []).slice(0, 12)
  const detailResults = await Promise.allSettled(detailOrders.map((order) => getPurchaseOrder(order.orderId)))
  data.details = detailResults.filter((result) => result.status === 'fulfilled').map((result) => result.value)
  purchasePayload.value = data
  purchaseErrors.value = nextErrors
  purchaseLoading.value = false
  purchaseLoaded.value = true
}

// ==================== 财务场景 ====================
const FINANCE_COLORS = ['#38e1ff', '#54f0c1', '#ffb454', '#a78bfa', '#ff5f7a']
const AGING_COLORS = ['#54f0c1', '#ffb454', '#ff8f5f', '#ff5f7a', '#c4456a']

function buildPeriodRange(value) {
  const today = dayjs()
  let start = today.startOf('day')
  let end = today.endOf('day')
  if (value === 'week') {
    start = today.subtract((today.day() + 6) % 7, 'day').startOf('day')
    end = start.add(6, 'day').endOf('day')
  } else if (value === 'month') {
    start = today.startOf('month')
    end = today.endOf('month')
  } else if (value === 'quarter') {
    const qs = Math.floor(today.month() / 3) * 3
    start = today.month(qs).startOf('month')
    end = start.add(2, 'month').endOf('month')
  } else if (value === 'year') {
    start = today.startOf('year')
    end = today.endOf('year')
  }
  return { startDate: start.format('YYYY-MM-DD'), endDate: end.format('YYYY-MM-DD') }
}

const financeRange = computed(() => buildPeriodRange(period.value))
const finance = computed(() => financePayload.value.finance || {})
const financeOverdueRate = computed(() => {
  const balance = num(finance.value.arBalance)
  return balance ? (num(finance.value.arOverdue) / balance) * 100 : 0
})
const financeAlloc = computed(() => financePayload.value.allocation || {})
const financeInvoice = computed(() => financePayload.value.invoice || {})
const financeInventory = computed(() => financePayload.value.inventory || {})
const financeApRows = computed(() => financePayload.value.ap?.records || [])
const financeReceiptRows = computed(() => financePayload.value.receipts?.records || [])
const financeSaleOrders = computed(() => financePayload.value.saleOrders?.records || [])
const financePurchaseInvoices = computed(() => financePayload.value.purchaseInvoices?.records || [])
const financeCostRows = computed(() => (Array.isArray(financePayload.value.costReport) ? financePayload.value.costReport : []))
const financeCostPeriodLabel = computed(() => financePayload.value.costPeriod || '本期')
const financeVouchersPending = computed(() => financePayload.value.vouchersPending?.records || [])
const financeExpensesPending = computed(() => financePayload.value.expensesPending?.records || [])

const financePaymentDays = computed(() => new Map(
  (Array.isArray(financePayload.value.paymentTerms) ? financePayload.value.paymentTerms : [])
    .map((term) => [term.paymentTermId, num(term.paymentDays)])
))

const financeApBalance = computed(() => financeApRows.value
  .reduce((sum, row) => sum + (num(row.balanceAmount) > 0 ? num(row.balanceAmount) : 0), 0))
const financeApDueWeek = computed(() => {
  const end = dayjs().add(7, 'day').endOf('day')
  return financeApRows.value.reduce((sum, row) => {
    const balance = num(row.balanceAmount) > 0 ? num(row.balanceAmount) : 0
    const due = row.dueDate || row.apDate
    if (!balance || !due) return sum
    const d = dayjs(String(due).slice(0, 10))
    return d.isValid() && !d.isAfter(end) ? sum + balance : sum
  }, 0)
})

const financeSalePreBalance = computed(() => {
  const rows = financePayload.value.preReceipts?.records || []
  return rows.filter((row) => Number(row.status) === 2).reduce((sum, row) => sum + num(row.remainAmount), 0)
})
const financePurchasePreBalance = computed(() => {
  const rows = financePayload.value.prePayments?.records || []
  return rows.filter((row) => Number(row.status) === 2).reduce((sum, row) => sum + num(row.remainAmount), 0)
})

const financeArOpenRows = computed(() => financeSaleOrders.value
  .filter((order) => order.status === '已生效')
  .map((order) => {
    const balance = num(order.netAmount) - num(order.receivedAmount)
    const base = order.deliveryDate || order.orderDate
    const termDays = num(financePaymentDays.value.get(order.paymentTermId))
    const due = base && dayjs(String(base).slice(0, 10)).isValid()
      ? dayjs(String(base).slice(0, 10)).add(termDays, 'day')
      : null
    const overdueDays = due ? dayjs().startOf('day').diff(due.startOf('day'), 'day') : 0
    return {
      ...order,
      balance,
      due,
      overdueDays,
      customer: order.customerName || (order.customerId ? `客户 ${order.customerId}` : '未指定客户')
    }
  })
  .filter((row) => row.balance > 0))

const financeAgingRows = computed(() => {
  const rows = Array.isArray(finance.value.arAging) ? finance.value.arAging : []
  const fallback = ['未到期', '逾期 1-30 天', '逾期 31-60 天', '逾期 61-180 天', '逾期 180 天+']
  const list = rows.length
    ? rows
    : fallback.map((name) => ({ name, value: 0 }))
  const total = list.reduce((sum, row) => sum + num(row.value), 0)
  return list.map((row, index) => ({
    name: row.name,
    value: num(row.value),
    percent: total ? (num(row.value) / total) * 100 : 0,
    color: AGING_COLORS[index % AGING_COLORS.length]
  }))
})

const financeRiskRows = computed(() => {
  const map = new Map()
  for (const row of financeArOpenRows.value) {
    if (row.overdueDays <= 0) continue
    const item = map.get(row.customer) || { name: row.customer, amount: 0, days: 0 }
    item.amount += row.balance
    item.days = Math.max(item.days, row.overdueDays)
    map.set(row.customer, item)
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount).slice(0, 5)
})

const financeForecast = computed(() => {
  const days = [0, 7, 14, 21, 30]
  const today = dayjs().startOf('day')
  const arDue = (day) => financeArOpenRows.value.reduce((sum, row) => {
    if (!row.due) return sum
    return row.due.startOf('day').diff(today, 'day') <= day ? sum + row.balance : sum
  }, 0)
  const apDue = (day) => financeApRows.value.reduce((sum, row) => {
    const balance = num(row.balanceAmount) > 0 ? num(row.balanceAmount) : 0
    const due = row.dueDate || row.apDate
    if (!balance || !due) return sum
    const d = dayjs(String(due).slice(0, 10)).startOf('day')
    return d.diff(today, 'day') <= day ? sum + balance : sum
  }, 0)
  const cumulative = days.map((day) => arDue(day) - apDue(day))
  const min = Math.min(0, ...cumulative)
  const max = Math.max(0, ...cumulative)
  const span = max - min || 1
  const y = (value) => 88 - ((value - min) / span) * 68
  const points = cumulative.map((value, index) => `${index * 100},${y(value)}`)
  return {
    inflow: arDue(30),
    outflow: apDue(30),
    net: cumulative[cumulative.length - 1],
    line: points.join(' '),
    area: `0,100 ${points.join(' ')} 400,100`
  }
})

const financeAccounts = computed(() => {
  const map = new Map()
  for (const row of financeReceiptRows.value) {
    const name = row.bankAccount || '未指定账户'
    map.set(name, (map.get(name) || 0) + num(row.totalAmount ?? row.amount))
  }
  return [...map.entries()]
    .map(([name, amount]) => ({ name, amount }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 4)
})

const financeWorkingCapital = computed(() => {
  const ar = num(finance.value.arBalance)
  const prepay = financePurchasePreBalance.value
  const stock = num(financeInventory.value.stockTotalAmount)
  const ap = financeApBalance.value
  const preReceive = financeSalePreBalance.value
  const occupation = ar + prepay + stock
  const source = ap + preReceive
  const segments = [
    { name: '应收', value: ar, color: '#38e1ff' },
    { name: '预付', value: prepay, color: '#54f0c1' },
    { name: '存货', value: stock, color: '#ffb454' }
  ].map((item) => ({ ...item, percent: occupation ? (item.value / occupation) * 100 : 0 }))
  return { occupation, source, net: occupation - source, segments }
})

const financeProfit = computed(() => {
  const detail = finance.value.netProfitDetail || {}
  return {
    gross: num(detail.grossProfit ?? finance.value.grossProfit),
    saleExpense: num(detail.saleExpense),
    purchaseExpense: num(detail.purchaseExpense),
    tax: num(detail.taxAmount),
    net: num(finance.value.netProfit)
  }
})

const financeCostTotals = computed(() => {
  const rows = financeCostRows.value
  const material = rows.reduce((sum, row) => sum + num(row.directMaterialCost), 0)
  const labor = rows.reduce((sum, row) => sum + num(row.directLaborCost), 0)
  const overhead = rows.reduce((sum, row) => sum + num(row.manufacturingOverhead), 0)
  const total = material + labor + overhead
  const segments = [
    { name: '材料', value: material, color: '#38e1ff' },
    { name: '人工', value: labor, color: '#54f0c1' },
    { name: '制造', value: overhead, color: '#ffb454' }
  ].map((item) => ({ ...item, percent: total ? (item.value / total) * 100 : 0 }))
  return { material, labor, overhead, total, materialRate: total ? (material / total) * 100 : 0, segments }
})

const financeExpenseRows = computed(() => {
  const rows = Array.isArray(financeAlloc.value.byType) ? financeAlloc.value.byType : []
  const total = num(financeAlloc.value.totalExpense)
  return rows
    .filter((row) => num(row.amount) > 0)
    .slice(0, 4)
    .map((row, index) => ({
      name: row.expenseType === '标准' ? '运营费用' : (row.expenseType || '未分类'),
      value: num(row.amount),
      percent: total ? (num(row.amount) / total) * 100 : 0,
      color: FINANCE_COLORS[index % FINANCE_COLORS.length]
    }))
})

const financeExpenseDonut = computed(() => {
  const rows = financeExpenseRows.value
  if (!rows.length) return 'conic-gradient(rgba(120,170,230,.16) 0 100%)'
  let cursor = 0
  const stops = rows.map((row) => {
    const start = cursor
    cursor += row.percent
    return `${row.color} ${start}% ${cursor}%`
  })
  if (cursor < 100) stops.push(`rgba(120,170,230,.12) ${cursor}% 100%`)
  return `conic-gradient(${stops.join(', ')})`
})

const financeAllocSummary = computed(() => {
  const total = num(financeAlloc.value.totalExpense)
  const rows = Array.isArray(financeAlloc.value.byOrder) ? financeAlloc.value.byOrder : []
  const allocated = rows.reduce((sum, row) => sum + num(row.amount), 0)
  return {
    allocated,
    unallocated: Math.max(0, total - allocated),
    rate: total ? (allocated / total) * 100 : 0
  }
})
const financeAllocDestinations = computed(() => {
  const rows = Array.isArray(financeAlloc.value.byOrder) ? financeAlloc.value.byOrder : []
  return [...rows].sort((a, b) => num(b.amount) - num(a.amount)).slice(0, 3)
})

const financeInvoiceStats = computed(() => {
  const range = financeRange.value
  const startMonth = range.startDate.slice(0, 7)
  const endMonth = range.endDate.slice(0, 7)
  const monthRows = (financeInvoice.value.byMonth || [])
    .filter((row) => row.month >= startMonth && row.month <= endMonth)
  const saleAmount = monthRows.reduce((sum, row) => sum + num(row.invoiceAmount), 0)
  const saleCount = monthRows.reduce((sum, row) => sum + num(row.invoiceCount), 0)
  const uninvoiced = monthRows.reduce((sum, row) => sum + num(row.uninvoicedAmount), 0)
  const outputTax = monthRows.reduce((sum, row) => sum + num(row.invoiceTaxAmount), 0)

  const purchaseRows = financePurchaseInvoices.value
  const approvedPurchase = purchaseRows.filter((row) => row.status === '已生效')
  const periodPurchase = approvedPurchase.filter((row) => {
    const date = String(row.invoiceDate || '').slice(0, 10)
    return date >= range.startDate && date <= range.endDate
  })
  const purchaseAmount = periodPurchase.reduce((sum, row) => sum + num(row.taxTotalAmount ?? row.amount), 0)
  const inputTax = periodPurchase.reduce((sum, row) => sum + num(row.taxAmount), 0)
  const purchaseCount = periodPurchase.length
  const pendingPurchase = purchaseRows.filter((row) => row.status === '待审核').length
  const pendingSale = num(financePayload.value.saleInvoiceDash?.pendingInvoices)

  return {
    saleAmount,
    saleCount,
    uninvoiced,
    outputTax,
    inputTax,
    taxDiff: outputTax - inputTax,
    purchaseAmount,
    purchaseCount,
    pendingInvoices: pendingSale + pendingPurchase
  }
})

const financePendingPayment = computed(() => {
  const rows = financeVouchersPending.value.filter((row) => row.status === '待审核')
  return { count: rows.length, amount: rows.reduce((sum, row) => sum + num(row.totalAmount), 0) }
})
const financePendingExpense = computed(() => {
  const rows = financeExpensesPending.value.filter((row) => row.status === '待审核')
  return { count: rows.length, amount: rows.reduce((sum, row) => sum + num(row.amount), 0) }
})
const financePendingReceipt = computed(() => num(financePayload.value.receiptDash?.pendingCount))

const financeHeroCards = computed(() => {
  const f = finance.value
  const netMargin = num(f.periodRevenue) ? (num(f.netProfit) / num(f.periodRevenue)) * 100 : 0
  const expenseRate = num(f.periodRevenue) ? (num(f.expenseTotal) / num(f.periodRevenue)) * 100 : 0
  return [
    {
      label: '本期营收',
      display: fmtCompactMoney(f.periodRevenue),
      foot: `今日 ${fmtCompactMoney(f.todayRevenue)} · 含税 ${fmtCompactMoney(f.periodNetRevenue)}`,
      icon: Coin,
      tone: '#38e1ff',
      soft: 'rgba(56,225,255,.16)'
    },
    {
      label: '净利润',
      display: fmtCompactMoney(f.netProfit),
      foot: `净利率 ${fmtRate(netMargin)} · 毛利率 ${fmtRate(f.grossMarginRate)}`,
      icon: TrendCharts,
      tone: '#54f0c1',
      soft: 'rgba(84,240,193,.16)',
      valueClass: num(f.netProfit) < 0 ? 'is-rose' : ''
    },
    {
      label: '毛利率',
      display: fmtRate(f.grossMarginRate),
      foot: `毛利 ${fmtCompactMoney(f.grossProfit)} · 成本 ${fmtCompactMoney(f.periodCost)}`,
      icon: PieChart,
      tone: '#a78bfa',
      soft: 'rgba(167,139,250,.16)'
    },
    {
      label: '应收余额',
      display: fmtCompactMoney(f.arBalance),
      foot: `逾期 ${fmtCompactMoney(f.arOverdue)} · 逾期率 ${fmtRate(financeOverdueRate.value)}`,
      icon: Tickets,
      tone: '#ff5f7a',
      soft: 'rgba(255,95,122,.16)',
      valueClass: num(f.arOverdue) > 0 ? 'is-rose' : ''
    },
    {
      label: '现金净流入',
      display: fmtCompactMoney(f.cashFlowNet),
      foot: `流入 ${fmtCompactMoney(f.cashIn)} · 流出 ${fmtCompactMoney(f.cashOut)}`,
      icon: Aim,
      tone: '#54f0c1',
      soft: 'rgba(84,240,193,.16)',
      valueClass: num(f.cashFlowNet) < 0 ? 'is-rose' : ''
    },
    {
      label: '费用总额',
      display: fmtCompactMoney(f.expenseTotal),
      foot: `费用率 ${fmtRate(expenseRate)} · 销售 ${fmtCompactMoney(f.expenseSale)}`,
      icon: ShoppingCart,
      tone: '#ffb454',
      soft: 'rgba(255,180,84,.16)'
    }
  ]
})

const financeKpis = computed(() => [
  { label: '应付余额', value: fmtCompactMoney(financeApBalance.value) },
  { label: '存货金额', value: fmtCompactMoney(financeInventory.value.stockTotalAmount) },
  { label: '预收款', value: fmtCompactMoney(financeSalePreBalance.value) },
  { label: '预付款', value: fmtCompactMoney(financePurchasePreBalance.value) },
  { label: '应收逾期率', value: fmtRate(financeOverdueRate.value), tone: financeOverdueRate.value > 0 ? 'is-rose' : '' },
  { label: '应付本周到期', value: fmtCompactMoney(financeApDueWeek.value) },
  { label: '未开票销售', value: fmtCompactMoney(financeInvoiceStats.value.uninvoiced) },
  { label: '待审批付款', value: `${fmtInt(financePendingPayment.value.count)} 单`, tone: financePendingPayment.value.count > 0 ? 'is-rose' : '' }
])

async function fetchCostRowsWithFallback() {
  const month = dayjs().format('YYYY-MM')
  const hasCost = (rows) => Array.isArray(rows) && rows.some((row) => (
    num(row.directMaterialCost) + num(row.directLaborCost) + num(row.manufacturingOverhead)
  ) > 0)
  try {
    const rows = await getCostReport(month)
    if (hasCost(rows)) return { rows, period: month }
  } catch (error) {
    // 当月无核算数据时继续往前找
  }
  for (let offset = 1; offset <= 3; offset += 1) {
    const previous = dayjs().subtract(offset, 'month').format('YYYY-MM')
    try {
      const rows = await getCostReport(previous)
      if (hasCost(rows)) return { rows, period: previous }
    } catch (error) {
      // 上一核算期没有数据时继续往前找
    }
  }
  return { rows: [], period: '' }
}

async function loadFinance() {
  financeLoading.value = true
  const { startDate, endDate } = financeRange.value
  const year = dayjs().year()
  const tasks = [
    ['finance', () => getFinanceBoard(period.value)],
    ['allocation', () => financeExpenseAllocation({ startDate, endDate })],
    ['invoice', () => financeMonthlyInvoiceSummary({ year })],
    ['ap', () => pageAp({ current: 1, size: 500 })],
    ['receipts', () => listReceipt({ current: 1, size: 500, status: '已确认', startDate, endDate })],
    ['saleOrders', () => listSaleOrder({ current: 1, size: 500 })],
    ['paymentTerms', () => listAllPaymentTerm()],
    ['preReceipts', () => listSalePreReceipt({ current: 1, size: 500 })],
    ['prePayments', () => listPurchasePrePayment({ current: 1, size: 500 })],
    ['inventory', () => getInventoryBoard(period.value)],
    ['purchaseInvoices', () => listPurchaseInvoice({ current: 1, size: 500 })],
    ['saleInvoiceDash', () => getSaleInvoiceDashboard()],
    ['vouchersPending', () => listPayment({ current: 1, size: 200, status: '待审核' })],
    ['expensesPending', () => pageExpense({ current: 1, size: 200, status: '待审核' })],
    ['receiptDash', () => getPaymentReceiptDashboard()]
  ]
  const results = await Promise.allSettled(tasks.map(([, fn]) => fn()))
  const data = {}
  const nextErrors = []
  tasks.forEach(([key], index) => {
    const result = results[index]
    if (result.status === 'fulfilled') data[key] = result.value
    else nextErrors.push({ key, message: toErrorMessage(result.reason) })
  })
  const cost = await fetchCostRowsWithFallback()
  data.costReport = cost.rows
  data.costPeriod = cost.period
  financePayload.value = data
  financeErrors.value = nextErrors
  financeLoading.value = false
  financeLoaded.value = true
  lastUpdated.value = dayjs().format('HH:mm:ss')
}

async function load() {
  refreshing.value = true
  const result = await fetchProductionBoard(period.value)
  payload.value = result.data || {}
  errors.value = result.errors || []
  const list = groups.value
  if (!selectedGroupKey.value || !list.some((group) => group.key === selectedGroupKey.value)) {
    selectedGroupKey.value = list[0]?.key || ''
  }
  lastUpdated.value = dayjs().format('HH:mm:ss')
  loading.value = false
  productionLoaded.value = true
  refreshing.value = false
}

// ==================== 公司沙盘 ====================
const sandboxFinance = computed(() => sandboxPayload.value.finance || {})
const sandboxSale = computed(() => sandboxPayload.value.sale || {})
const sandboxProduction = computed(() => sandboxPayload.value.production || {})
const sandboxPurchaseDashboard = computed(() => sandboxPayload.value.purchaseDashboard || {})
const sandboxPurchaseOrders = computed(() => sandboxPayload.value.purchaseOrders?.records || [])
const sandboxApRows = computed(() => sandboxPayload.value.ap?.records || [])
const sandboxSaleOrders = computed(() => sandboxPayload.value.saleOrders?.records || [])
const sandboxCostRows = computed(() => (Array.isArray(sandboxPayload.value.costReport) ? sandboxPayload.value.costReport : []))
const sandboxCostPeriod = computed(() => sandboxPayload.value.costPeriod || '')
const sandboxPendingApprovals = computed(() => (Array.isArray(sandboxPayload.value.pendingApprovals) ? sandboxPayload.value.pendingApprovals.length : 0))

const sandboxInventory = computed(() => sandboxProduction.value.inventory || {})
const sandboxQc = computed(() => sandboxProduction.value.qc || {})
const sandboxShortageRows = computed(() => (Array.isArray(sandboxInventory.value.shortageList) ? sandboxInventory.value.shortageList : []))
const sandboxShortageCount = computed(() => num(sandboxInventory.value.shortageSkuCount) || sandboxShortageRows.value.length)
const sandboxLongAgeAmount = computed(() => num(sandboxInventory.value.longAgeAmount))
const sandboxLongAgeCount = computed(() => num(sandboxInventory.value.longAgeCount))

const sandboxRange = computed(() => buildPeriodRange(period.value))
function inRange(date, range) {
  const value = String(date || '').slice(0, 10)
  return !!value && value >= range.startDate && value <= range.endDate
}

const sandboxPeriodSaleOrders = computed(() => sandboxSaleOrders.value
  .filter((order) => order.status === '已生效' && inRange(order.orderDate, sandboxRange.value)))
const sandboxYearSaleOrders = computed(() => {
  const year = dayjs().format('YYYY')
  return sandboxSaleOrders.value.filter((order) => order.status === '已生效' && String(order.orderDate || '').startsWith(year))
})
const sandboxPeriodPurchaseOrders = computed(() => sandboxPurchaseOrders.value
  .filter((order) => !['已取消', '已作废'].includes(order.status) && inRange(order.orderDate, sandboxRange.value)))
const sandboxYearPurchaseOrders = computed(() => {
  const year = dayjs().format('YYYY')
  return sandboxPurchaseOrders.value.filter((order) => !['已取消', '已作废'].includes(order.status) && String(order.orderDate || '').startsWith(year))
})
const purchaseOrderAmount = (order) => num(order.netAmount ?? order.totalAmount)

const sandboxRevenue = computed(() => num(sandboxFinance.value.periodRevenue))
const sandboxCost = computed(() => num(sandboxFinance.value.periodCost))
const sandboxGross = computed(() => num(sandboxFinance.value.grossProfit))
const sandboxNet = computed(() => num(sandboxFinance.value.netProfit))
const sandboxNetMargin = computed(() => (sandboxRevenue.value ? (sandboxNet.value / sandboxRevenue.value) * 100 : 0))
const sandboxPurchaseAmount = computed(() => sandboxPeriodPurchaseOrders.value
  .reduce((sum, order) => sum + purchaseOrderAmount(order), 0))
const sandboxYearRevenue = computed(() => sandboxYearSaleOrders.value
  .reduce((sum, order) => sum + num(order.totalAmount), 0))
const sandboxYearPurchase = computed(() => sandboxYearPurchaseOrders.value
  .reduce((sum, order) => sum + purchaseOrderAmount(order), 0))
const sandboxApBalance = computed(() => sandboxApRows.value
  .reduce((sum, row) => sum + (num(row.balanceAmount) > 0 ? num(row.balanceAmount) : 0), 0))

const sandboxInTransitOrders = computed(() => sandboxPurchaseOrders.value
  .filter((order) => order.status === '已生效' && order.inboundStatus !== '已入库'))
const sandboxLateOrders = computed(() => sandboxInTransitOrders.value
  .filter((order) => order.deliveryDate && daysUntil(order.deliveryDate) < 0))
const sandboxInTransitAmount = computed(() => sandboxInTransitOrders.value
  .reduce((sum, order) => sum + purchaseOrderAmount(order), 0))

const sandboxWip = computed(() => sandboxPayload.value.wip || {})
const sandboxWipRows = computed(() => (Array.isArray(sandboxWip.value.rows) ? sandboxWip.value.rows : []))
const sandboxWipAmount = computed(() => num(sandboxWip.value.amount))
const sandboxWipCount = computed(() => num(sandboxWip.value.orderCount))
const sandboxWipCoverage = computed(() => num(sandboxWip.value.coverageRate))
const sandboxWipMissing = computed(() => num(sandboxWip.value.missingCostOrderCount))
const sandboxDelayedCount = computed(() => num(sandboxWip.value.delayedOrderCount))

const sandboxOnTimeRate = computed(() => {
  const finished = (sandboxProduction.value.groups || [])
    .flatMap((group) => (Array.isArray(group.ops) ? group.ops : []))
    .filter((op) => op.operationStatus === '已完工' && op.actualEndDate && op.planEndDate)
  if (!finished.length) return 0
  return (finished.filter((op) => String(op.actualEndDate) <= String(op.planEndDate)).length / finished.length) * 100
})
const sandboxPassRate = computed(() => (num(sandboxQc.value.batchCount) > 0 ? num(sandboxQc.value.passRate) : 0))
const sandboxOverdueRate = computed(() => {
  const balance = num(sandboxFinance.value.arBalance)
  return balance ? (num(sandboxFinance.value.arOverdue) / balance) * 100 : 0
})
const sandboxExpenseRate = computed(() => (sandboxRevenue.value ? (num(sandboxFinance.value.expenseTotal) / sandboxRevenue.value) * 100 : 0))
const sandboxPurchaseOnTimeRate = computed(() => {
  const total = sandboxInTransitOrders.value.length
  return total ? ((total - sandboxLateOrders.value.length) / total) * 100 : 0
})
const sandboxLongAgeRate = computed(() => {
  const stock = num(sandboxInventory.value.stockTotalAmount)
  return stock ? (sandboxLongAgeAmount.value / stock) * 100 : 0
})

const sandboxAffectedOrders = computed(() => {
  if (!sandboxShortageRows.value.length) return 0
  const keys = new Set(sandboxShortageRows.value.map((row) => row.materialCode || row.materialName).filter(Boolean))
  return sandboxWipRows.value.filter((row) => keys.has(row.materialCode) || keys.has(row.materialName)).length
})

const sandboxTopMaterials = computed(() => [...sandboxWipRows.value]
  .filter((row) => num(row.unitCost) > 0)
  .sort((a, b) => num(b.amount) - num(a.amount))
  .slice(0, 2))

const sandboxHeroCards = computed(() => [
  {
    label: '本期营收',
    display: fmtCompactMoney(sandboxRevenue.value),
    foot: `今日 ${fmtCompactMoney(sandboxFinance.value.todayRevenue)} · 年累计 ${fmtCompactMoney(sandboxYearRevenue.value)}`,
    icon: Coin,
    tone: '#38e1ff',
    soft: 'rgba(56,225,255,.16)'
  },
  {
    label: '净利润',
    display: fmtCompactMoney(sandboxNet.value),
    foot: `毛利率 ${fmtRate(sandboxFinance.value.grossMarginRate)} · 净利率 ${fmtRate(sandboxNetMargin.value)}`,
    icon: TrendCharts,
    tone: '#54f0c1',
    soft: 'rgba(84,240,193,.16)',
    valueClass: sandboxNet.value < 0 ? 'is-rose' : ''
  },
  {
    label: '现金净流入',
    display: fmtCompactMoney(sandboxFinance.value.cashFlowNet),
    foot: `流入 ${fmtCompactMoney(sandboxFinance.value.cashIn)} · 流出 ${fmtCompactMoney(sandboxFinance.value.cashOut)}`,
    icon: Aim,
    tone: '#54f0c1',
    soft: 'rgba(84,240,193,.16)',
    valueClass: num(sandboxFinance.value.cashFlowNet) < 0 ? 'is-rose' : ''
  },
  {
    label: '逾期应收',
    display: fmtCompactMoney(sandboxFinance.value.arOverdue),
    foot: `应收余额 ${fmtCompactMoney(sandboxFinance.value.arBalance)} · 逾期率 ${fmtRate(sandboxOverdueRate.value)}`,
    icon: Tickets,
    tone: '#ffb454',
    soft: 'rgba(255,180,84,.16)',
    valueClass: num(sandboxFinance.value.arOverdue) > 0 ? 'is-rose' : ''
  },
  {
    label: '在制工单',
    display: fmtInt(sandboxWipCount.value),
    foot: `延期 ${sandboxDelayedCount.value} · 在制金额 ${fmtCompactMoney(sandboxWipAmount.value)}`,
    icon: Monitor,
    tone: '#a78bfa',
    soft: 'rgba(167,139,250,.16)'
  },
  {
    label: '缺料 SKU',
    display: fmtInt(sandboxShortageCount.value),
    foot: `影响 ${sandboxAffectedOrders.value} 张工单 · 库存 ${fmtCompactMoney(sandboxInventory.value.stockTotalAmount)}`,
    icon: Warning,
    tone: '#ff5f7a',
    soft: 'rgba(255,95,122,.16)',
    valueClass: sandboxShortageCount.value > 0 ? 'is-rose' : ''
  }
])

const sandboxKpis = computed(() => [
  { label: '毛利率', value: fmtRate(sandboxFinance.value.grossMarginRate) },
  { label: '费用率', value: fmtRate(sandboxExpenseRate.value) },
  { label: '应收逾期率', value: fmtRate(sandboxOverdueRate.value), tone: sandboxOverdueRate.value > 0 ? 'is-rose' : '' },
  { label: '应付余额', value: fmtCompactMoney(sandboxApBalance.value) },
  { label: '库存金额', value: fmtCompactMoney(sandboxInventory.value.stockTotalAmount) },
  { label: '完工准时率', value: fmtRate(sandboxOnTimeRate.value) },
  { label: '一次合格率', value: fmtRate(sandboxPassRate.value) },
  { label: '待审批', value: `${fmtInt(sandboxPendingApprovals.value)} 单` }
])

const sandboxZones = computed(() => {
  const finance = sandboxFinance.value
  return {
    sales: {
      tag: num(sandboxSale.value.targetRate) >= 100 ? '目标达成' : '回款压力',
      tagTone: num(sandboxSale.value.targetRate) >= 100 ? 'is-mint' : 'is-amber',
      value: fmtCompactMoney(sandboxRevenue.value),
      unit: '本期销售',
      lines: [
        `回款 ${fmtCompactMoney(finance.cashIn)} · 应收 ${fmtCompactMoney(finance.arBalance)} · 目标 ${fmtRate(sandboxSale.value.targetRate)}`,
        `逾期 ${fmtCompactMoney(finance.arOverdue)} · ${fmtInt(sandboxSale.value.orderCount)} 单`
      ],
      danger: num(finance.arOverdue) > 0
    },
    purchase: {
      tag: `待审 ${fmtInt(sandboxPurchaseDashboard.value.pendingOrders)}`,
      tagTone: num(sandboxPurchaseDashboard.value.pendingOrders) > 0 ? 'is-amber' : 'is-mint',
      value: fmtCompactMoney(sandboxPurchaseAmount.value),
      unit: '本期采购',
      lines: [
        `付款 ${fmtCompactMoney(finance.cashOut)} · 应付 ${fmtCompactMoney(sandboxApBalance.value)}`,
        `待审 ${fmtInt(sandboxPurchaseDashboard.value.pendingOrders)} · 在途 ${sandboxInTransitOrders.value.length} · 缺料 ${sandboxShortageCount.value}`
      ],
      danger: sandboxLateOrders.value.length > 0
    },
    production: {
      tag: `延期 ${sandboxDelayedCount.value}`,
      tagTone: sandboxDelayedCount.value > 0 ? 'is-rose' : 'is-mint',
      value: fmtCompactMoney(sandboxWipAmount.value),
      unit: '在制金额',
      lines: [
        `在制 ${sandboxWipCount.value} 单 · 延期 ${sandboxDelayedCount.value} · 覆盖 ${fmtRate(sandboxWipCoverage.value)}${sandboxWipMissing.value ? ` · 缺成本 ${sandboxWipMissing.value} 单` : ''}`,
        sandboxTopMaterials.value.length
          ? `物料成本：${sandboxTopMaterials.value.map((row) => `${row.materialName} ${num(row.unitCost).toFixed(2)}`).join(' · ')}`
          : '物料成本：0.00'
      ],
      link: true,
      danger: sandboxDelayedCount.value > 0
    },
    inventory: {
      tag: sandboxLongAgeAmount.value > 0 ? '长库龄' : '正常',
      tagTone: sandboxLongAgeAmount.value > 0 ? 'is-amber' : 'is-mint',
      value: fmtCompactMoney(sandboxInventory.value.stockTotalAmount),
      unit: '库存',
      lines: [
        `在途 ${fmtCompactMoney(sandboxInTransitAmount.value)} · 缺料 ${sandboxShortageCount.value}`,
        `长库龄 ${fmtCompactMoney(sandboxLongAgeAmount.value)} · ${sandboxLongAgeCount.value} 种`
      ],
      danger: sandboxLongAgeAmount.value > 0
    },
    finance: {
      tag: sandboxOverdueRate.value > 30 ? '逾期率高' : '正常',
      tagTone: sandboxOverdueRate.value > 30 ? 'is-rose' : 'is-mint',
      value: fmtCompactMoney(sandboxNet.value),
      unit: '净利润',
      lines: [
        `毛利率 ${fmtRate(finance.grossMarginRate)} · 毛利 ${fmtCompactMoney(finance.grossProfit)}`,
        `费用 ${fmtCompactMoney(finance.expenseTotal)} · 税金 ${fmtCompactMoney(finance.taxAmount)} · 现金 ${fmtCompactMoney(finance.cashFlowNet)}`
      ],
      danger: sandboxNet.value < 0
    }
  }
})

const sandboxHotspots = computed(() => [
  {
    title: `${sandboxDelayedCount.value} 张生产工单已延期`,
    meta: '生产战区',
    value: `${sandboxDelayedCount.value} 单`,
    tone: sandboxDelayedCount.value > 0 ? 'is-danger' : ''
  },
  {
    title: `逾期应收 ${fmtCompactMoney(sandboxFinance.value.arOverdue)}`,
    meta: '财务战区',
    value: fmtRate(sandboxOverdueRate.value),
    tone: num(sandboxFinance.value.arOverdue) > 0 ? 'is-danger' : ''
  },
  {
    title: '采购订单待审核',
    meta: '采购战区',
    value: `${fmtInt(sandboxPurchaseDashboard.value.pendingOrders)} 单`,
    tone: num(sandboxPurchaseDashboard.value.pendingOrders) > 0 ? 'is-warn' : ''
  },
  {
    title: `缺料 ${sandboxShortageCount.value} 项`,
    meta: '库存战区',
    value: `影响 ${sandboxAffectedOrders.value} 单`,
    tone: sandboxShortageCount.value > 0 ? 'is-warn' : ''
  },
  {
    title: `长库龄库存 ${fmtCompactMoney(sandboxLongAgeAmount.value)}`,
    meta: '库存战区',
    value: `${sandboxLongAgeCount.value} 种`,
    tone: sandboxLongAgeAmount.value > 0 ? 'is-warn' : ''
  },
  {
    title: '待审批事项',
    meta: '全公司',
    value: `${fmtInt(sandboxPendingApprovals.value)} 单`,
    tone: sandboxPendingApprovals.value > 0 ? 'is-warn' : ''
  }
])

const sandboxPulseRows = computed(() => [
  { name: '销售', value: fmtRate(sandboxSale.value.targetRate), percent: Math.min(100, num(sandboxSale.value.targetRate)), tone: '#38e1ff' },
  { name: '采购', value: fmtRate(sandboxPurchaseOnTimeRate.value), percent: sandboxPurchaseOnTimeRate.value, tone: '#ffb454' },
  { name: '生产', value: fmtRate(sandboxOnTimeRate.value), percent: sandboxOnTimeRate.value, tone: '#a78bfa' },
  { name: '库存', value: fmtCompactMoney(sandboxLongAgeAmount.value), percent: Math.min(100, sandboxLongAgeRate.value), tone: '#54f0c1' },
  { name: '财务', value: fmtRate(sandboxOverdueRate.value), percent: Math.min(100, sandboxOverdueRate.value), tone: '#ff5f7a' }
])

const sandboxChains = computed(() => [
  {
    name: '订单',
    steps: [
      { text: `${fmtInt(sandboxSale.value.orderCount)} 单` },
      { text: `在制 ${sandboxWipCount.value}` },
      { text: `延期 ${sandboxDelayedCount.value}`, warn: sandboxDelayedCount.value > 0 }
    ]
  },
  {
    name: '资金',
    steps: [
      { text: `应收 ${fmtCompactMoney(sandboxFinance.value.arBalance)}` },
      { text: `逾期 ${fmtCompactMoney(sandboxFinance.value.arOverdue)}`, warn: num(sandboxFinance.value.arOverdue) > 0 },
      { text: `净流入 ${fmtCompactMoney(sandboxFinance.value.cashFlowNet)}` }
    ]
  },
  {
    name: '物料',
    steps: [
      { text: `在途 ${sandboxInTransitOrders.value.length}` },
      { text: `缺料 ${sandboxShortageCount.value}`, warn: sandboxShortageCount.value > 0 },
      { text: `影响 ${sandboxAffectedOrders.value} 单`, warn: sandboxAffectedOrders.value > 0 }
    ]
  }
])

const sandboxResultCells = computed(() => [
  {
    key: 'sales',
    label: '销售收入',
    value: fmtCompactMoney(sandboxRevenue.value),
    foot: `年累计 ${fmtCompactMoney(sandboxYearRevenue.value)} · ${fmtInt(sandboxSale.value.orderCount)} 单`,
    tone: 'is-cyan'
  },
  {
    key: 'purchase',
    label: '采购金额',
    value: fmtCompactMoney(sandboxPurchaseAmount.value),
    foot: `年累计 ${fmtCompactMoney(sandboxYearPurchase.value)} · ${sandboxPeriodPurchaseOrders.value.length} 单`,
    tone: 'is-amber'
  },
  {
    key: 'cost',
    label: '销售成本',
    value: fmtCompactMoney(sandboxCost.value),
    foot: `成本率 ${fmtRatio(sandboxCost.value, sandboxRevenue.value)}`,
    tone: 'is-violet'
  },
  {
    key: 'gross',
    label: '毛利',
    value: fmtCompactMoney(sandboxGross.value),
    foot: `毛利率 ${fmtRate(sandboxFinance.value.grossMarginRate)}`,
    tone: 'is-mint'
  },
  {
    key: 'net',
    label: '净利润',
    value: fmtCompactMoney(sandboxNet.value),
    foot: `净利率 ${fmtRate(sandboxNetMargin.value)}`,
    tone: sandboxNet.value < 0 ? 'is-rose' : 'is-mint'
  },
  {
    key: 'growth',
    label: '年度增长',
    value: '0.0%',
    foot: `年累计 ${fmtCompactMoney(sandboxYearRevenue.value)} · 增加额 ${fmtCompactMoney(0)}`,
    tone: 'is-dim'
  }
])

function fmtRatio(part, total) {
  return total ? `${((part / total) * 100).toFixed(1)}%` : '0.0%'
}

function fmtDrawerCell(col, row) {
  const value = row[col.key]
  if (col.key === 'rate' || col.key === 'yoy' || col.key === 'percent') return fmtRate(value)
  if (['quantity', 'completed', 'remaining'].includes(col.key)) return fmtInt(value)
  if (col.key === 'unitCost') return num(value).toFixed(2)
  return fmtCompactMoney(value)
}

async function openSandboxDrawer(key) {
  const finance = sandboxFinance.value
  const range = sandboxRange.value
  if (key === 'sales') {
    const rows = sandboxPeriodSaleOrders.value.map((order) => ({
      no: order.orderNo,
      party: order.customerName || '未指定客户',
      date: String(order.orderDate || '').slice(0, 10),
      amount: num(order.totalAmount)
    }))
    sandboxDrawer.value = {
      title: '销售收入明细',
      sub: `${range.startDate} ~ ${range.endDate} · ${rows.length} 单`,
      columns: [
        { key: 'no', label: '订单号' },
        { key: 'party', label: '客户' },
        { key: 'date', label: '日期' },
        { key: 'amount', label: '金额', num: true }
      ],
      rows,
      total: `合计 ${fmtCompactMoney(rows.reduce((sum, row) => sum + row.amount, 0))}`
    }
  } else if (key === 'purchase') {
    const rows = sandboxPeriodPurchaseOrders.value.map((order) => ({
      no: order.orderNo,
      party: order.supplierName || '未指定供应商',
      date: String(order.orderDate || '').slice(0, 10),
      amount: purchaseOrderAmount(order)
    }))
    sandboxDrawer.value = {
      title: '采购金额明细',
      sub: `${range.startDate} ~ ${range.endDate} · ${rows.length} 单`,
      columns: [
        { key: 'no', label: '采购单号' },
        { key: 'party', label: '供应商' },
        { key: 'date', label: '日期' },
        { key: 'amount', label: '金额', num: true }
      ],
      rows,
      total: `合计 ${fmtCompactMoney(rows.reduce((sum, row) => sum + row.amount, 0))}`
    }
  } else if (key === 'wip') {
    const rows = sandboxWipRows.value.map((row) => ({
      no: row.orderNo,
      material: row.materialName,
      quantity: row.quantity,
      completed: row.completedQuantity,
      remaining: row.remainingQuantity,
      unitCost: row.unitCost,
      amount: row.amount,
      planEndDate: row.planEndDate || ''
    }))
    sandboxDrawer.value = {
      title: '在制金额明细',
      sub: `${sandboxWipCount.value} 张工单 · 成本覆盖 ${fmtRate(sandboxWipCoverage.value)}${sandboxWipMissing.value ? ` · ${sandboxWipMissing.value} 单缺成本` : ''}`,
      columns: [
        { key: 'no', label: '工单号' },
        { key: 'material', label: '物料' },
        { key: 'quantity', label: '计划数量', num: true },
        { key: 'completed', label: '已完工', num: true },
        { key: 'remaining', label: '剩余', num: true },
        { key: 'unitCost', label: '单位成本', num: true },
        { key: 'amount', label: '在制金额', num: true },
        { key: 'planEndDate', label: '计划完工' }
      ],
      rows,
      total: `合计 ${fmtCompactMoney(sandboxWipAmount.value)}`
    }
  } else if (key === 'cost') {
    const totalComponent = sandboxCostRows.value.reduce((sum, row) => (
      sum + num(row.directMaterialCost) + num(row.directLaborCost) + num(row.manufacturingOverhead)
    ), 0)
    const rows = sandboxCostRows.value
      .map((row) => {
        const component = num(row.directMaterialCost) + num(row.directLaborCost) + num(row.manufacturingOverhead)
        const share = totalComponent ? component / totalComponent : 0
        return {
          material: row.materialName || row.materialCode || '未命名物料',
          unitCost: num(row.unitCost),
          amount: sandboxCost.value * share,
          percent: share * 100
        }
      })
      .filter((row) => row.amount > 0)
    sandboxDrawer.value = {
      title: '销售成本明细（物料级）',
      sub: `${sandboxCostPeriod.value || '最近核算期'} · 按物料成本构成分摊`,
      columns: [
        { key: 'material', label: '物料' },
        { key: 'amount', label: '成本金额', num: true },
        { key: 'percent', label: '占比', num: true }
      ],
      rows,
      total: `合计 ${fmtCompactMoney(sandboxCost.value)}`
    }
  } else if (key === 'gross') {
    const revenue = sandboxPeriodSaleOrders.value.reduce((sum, order) => sum + num(order.totalAmount), 0)
    const rows = sandboxPeriodSaleOrders.value.map((order) => {
      const orderRevenue = num(order.totalAmount)
      const cost = revenue ? sandboxCost.value * (orderRevenue / revenue) : 0
      const gross = orderRevenue - cost
      return {
        name: order.customerName || order.orderNo,
        revenue: orderRevenue,
        cost,
        gross,
        rate: orderRevenue ? (gross / orderRevenue) * 100 : 0
      }
    })
    sandboxDrawer.value = {
      title: '毛利明细',
      sub: '按订单 / 客户 · 成本按收入比例分摊',
      columns: [
        { key: 'name', label: '订单 / 客户' },
        { key: 'revenue', label: '收入', num: true },
        { key: 'cost', label: '成本', num: true },
        { key: 'gross', label: '毛利', num: true },
        { key: 'rate', label: '毛利率', num: true }
      ],
      rows,
      total: `合计 ${fmtCompactMoney(sandboxGross.value)} · ${fmtRate(finance.grossMarginRate)}`
    }
  } else if (key === 'net') {
    const detail = finance.netProfitDetail || {}
    const rows = [
      { name: '毛利', amount: num(detail.grossProfit ?? finance.grossProfit) },
      { name: '销售费用', amount: -num(detail.saleExpense) },
      { name: '采购费用', amount: -num(detail.purchaseExpense) },
      { name: '税金', amount: -num(detail.taxAmount) },
      { name: '净利润', amount: num(finance.netProfit) }
    ]
    sandboxDrawer.value = {
      title: '净利润明细',
      sub: '毛利 − 销售费用 − 采购费用 − 税金',
      columns: [
        { key: 'name', label: '项目' },
        { key: 'amount', label: '金额', num: true }
      ],
      rows,
      total: `净利润 ${fmtCompactMoney(finance.netProfit)} · ${fmtRate(sandboxNetMargin.value)}`
    }
  } else if (key === 'growth') {
    const map = new Map()
    for (const order of sandboxYearSaleOrders.value) {
      const month = String(order.orderDate || '').slice(0, 7)
      if (!month) continue
      map.set(month, (map.get(month) || 0) + num(order.totalAmount))
    }
    const rows = [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, amount]) => ({ month, amount, last: 0, yoy: 0, delta: 0 }))
    sandboxDrawer.value = {
      title: '年度增长明细',
      sub: `${dayjs().format('YYYY')} 年 · 月度营收`,
      columns: [
        { key: 'month', label: '月份' },
        { key: 'amount', label: '本年营收', num: true },
        { key: 'last', label: '上年同期', num: true },
        { key: 'yoy', label: '同比', num: true },
        { key: 'delta', label: '增加额', num: true }
      ],
      rows,
      total: `年累计 ${fmtCompactMoney(sandboxYearRevenue.value)}`
    }
  }
  sandboxDrawerVisible.value = true
}

async function loadSandbox() {
  sandboxLoading.value = true
  const productionResult = await fetchProductionBoard(period.value)
  const cost = await fetchCostRowsWithFallback()
  const { startDate, endDate } = sandboxRange.value
  const tasks = [
    ['finance', () => getFinanceBoard(period.value)],
    ['sale', () => getSaleBoard(period.value)],
    ['purchaseDashboard', () => getPurchaseOrderDashboard()],
    ['purchaseOrders', () => listPurchaseOrder({ current: 1, size: 500 })],
    ['ap', () => pageAp({ current: 1, size: 500 })],
    ['saleOrders', () => listSaleOrder({ current: 1, size: 500 })],
    ['wip', () => getWipValuation()],
    ['pendingApprovals', () => getMyPendingApprovals()],
    ['allocation', () => financeExpenseAllocation({ startDate, endDate })]
  ]
  const results = await Promise.allSettled(tasks.map(([, fn]) => fn()))
  const data = {
    production: productionResult.data || {},
    costReport: cost.rows,
    costPeriod: cost.period
  }
  const nextErrors = [...(productionResult.errors || [])]
  tasks.forEach(([key], index) => {
    const result = results[index]
    if (result.status === 'fulfilled') data[key] = result.value
    else nextErrors.push({ key, message: toErrorMessage(result.reason) })
  })
  sandboxPayload.value = data
  sandboxErrors.value = nextErrors
  sandboxLoading.value = false
  sandboxLoaded.value = true
  lastUpdated.value = dayjs().format('HH:mm:ss')
}

// ==================== 订单流转 ====================
function flowDays(date) {
  if (!date) return 0
  const target = dayjs(String(date).slice(0, 10))
  if (!target.isValid()) return 0
  return Math.max(0, dayjs().startOf('day').diff(target.startOf('day'), 'day'))
}

function flowRow(row) {
  return { ...row, days: flowDays(row.date) }
}

const flowLeads = computed(() => (flowPayload.value.leads?.records || [])
  .filter((row) => !['converted', 'abandoned', 'invalid', '已转化', '已放弃', '无效'].includes(String(row.leadStatus || '').toLowerCase()))
  .map((row) => flowRow({
    id: row.leadId,
    no: row.leadNo,
    name: row.leadName || row.companyName || '未命名线索',
    amount: num(row.estimatedAmount),
    date: row.createDate || row.assignedDate,
    status: row.leadStatus || '待跟进'
  })))
const flowOpportunities = computed(() => (flowPayload.value.opportunities?.records || [])
  .filter((row) => Number(row.isClosed) === 0)
  .map((row) => flowRow({
    id: row.opportunityId,
    no: row.opportunityNo,
    name: row.customerName || row.opportunityName || '未命名商机',
    amount: num(row.estimatedAmount ?? row.actualAmount),
    date: row.stageUpdateDate || row.createDate,
    status: row.salesStage || '跟进中'
  })))
const flowQuotes = computed(() => (flowPayload.value.quotes?.records || [])
  .filter((row) => !['已作废', '已取消'].includes(row.status))
  .map((row) => flowRow({
    id: row.quoteId,
    no: row.quoteNo,
    name: row.customerShortName || row.contactPerson || '未指定客户',
    amount: num(row.totalAmount),
    date: row.quoteDate,
    status: row.status || '草稿'
  })))
const flowContracts = computed(() => (flowPayload.value.contracts?.records || [])
  .filter((row) => !['已作废', '已取消'].includes(row.status))
  .map((row) => flowRow({
    id: row.contractId,
    no: row.contractNo,
    name: row.customerShortName || row.contactPerson || '未指定客户',
    amount: num(row.totalAmount),
    date: row.contractDate,
    status: row.status || '草稿'
  })))
const flowOrders = computed(() => (flowPayload.value.orders?.records || [])
  .filter((row) => row.status === '已生效')
  .map((row) => flowRow({
    id: row.orderId,
    no: row.orderNo,
    name: row.customerName || '未指定客户',
    amount: num(row.totalAmount),
    date: row.orderDate,
    status: row.status
  })))
const flowDeliveries = computed(() => (flowPayload.value.deliveries?.records || [])
  .filter((row) => row.status === '已生效')
  .map((row) => flowRow({
    id: row.deliveryId,
    no: row.deliveryNo,
    orderNo: row.orderNo || row.sourceBillNo,
    name: row.customerName || '未指定客户',
    amount: num(row.totalAmount),
    date: row.deliveryDate,
    status: row.status
  })))
const flowReceipts = computed(() => (flowPayload.value.receipts?.records || [])
  .filter((row) => row.status === '已确认')
  .map((row) => flowRow({
    id: row.receiptId,
    no: row.receiptNo,
    name: row.customerName || '未指定客户',
    amount: num(row.totalAmount),
    date: row.receiptDate,
    status: row.status
  })))

const FLOW_STAGE_DEFS = [
  { key: 'leads', label: '线索', tone: '#38e1ff', route: '/crm/lead' },
  { key: 'opportunities', label: '商机', tone: '#54f0c1', route: '/crm/opportunity' },
  { key: 'quotes', label: '报价', tone: '#6ee7ff', route: '/sale/quotes' },
  { key: 'contracts', label: '合同', tone: '#a78bfa', route: '/sale/contracts' },
  { key: 'orders', label: '订单', tone: '#ffb454', route: '/sale/orders' },
  { key: 'deliveries', label: '发货', tone: '#ff8f5f', route: '/sale/deliveries' },
  { key: 'receipts', label: '回款', tone: '#ff5f7a', route: '/finance/receipt' }
]

const flowStages = computed(() => {
  const map = {
    leads: flowLeads.value,
    opportunities: flowOpportunities.value,
    quotes: flowQuotes.value,
    contracts: flowContracts.value,
    orders: flowOrders.value,
    deliveries: flowDeliveries.value,
    receipts: flowReceipts.value
  }
  return FLOW_STAGE_DEFS.map((def) => {
    const rows = map[def.key] || []
    return {
      ...def,
      rows: [...rows].sort((a, b) => b.days - a.days),
      count: rows.length,
      amount: rows.reduce((sum, row) => sum + row.amount, 0)
    }
  })
})

const flowStuckRows = computed(() => flowStages.value
  .flatMap((stage) => stage.rows.filter((row) => row.days > 7).map((row) => ({ ...row, stage: stage.label, tone: stage.tone, route: stage.route })))
  .sort((a, b) => b.days - a.days))

const flowMaxDays = computed(() => (flowStuckRows.value[0]?.days || 0))
const flowPendingDelivery = computed(() => {
  const delivered = new Set(flowDeliveries.value.map((row) => row.orderNo).filter(Boolean))
  const rows = flowOrders.value.filter((row) => !delivered.has(row.no))
  return { count: rows.length, amount: rows.reduce((sum, row) => sum + row.amount, 0) }
})
const flowDeliveryAmount = computed(() => flowDeliveries.value.reduce((sum, row) => sum + row.amount, 0))
const flowReceiptAmount = computed(() => flowReceipts.value.reduce((sum, row) => sum + row.amount, 0))

const flowHeroCards = computed(() => {
  const sale = flowPayload.value.sale || {}
  return [
    {
      label: '本月订单',
      display: fmtInt(sale.orderCount),
      foot: `签约 ${fmtCompactMoney(sale.periodSale)}`,
      icon: Tickets,
      tone: '#38e1ff',
      soft: 'rgba(56,225,255,.16)'
    },
    {
      label: '已发货',
      display: fmtInt(flowDeliveries.value.length),
      foot: `发货 ${fmtCompactMoney(flowDeliveryAmount.value)}`,
      icon: Van,
      tone: '#54f0c1',
      soft: 'rgba(84,240,193,.16)'
    },
    {
      label: '待发货',
      display: fmtInt(flowPendingDelivery.value.count),
      foot: `待发 ${fmtCompactMoney(flowPendingDelivery.value.amount)}`,
      icon: Box,
      tone: '#ffb454',
      soft: 'rgba(255,180,84,.16)',
      valueClass: flowPendingDelivery.value.count > 0 ? 'is-warn' : ''
    },
    {
      label: '逾期未回款',
      display: fmtCompactMoney(sale.arOverdue),
      foot: `回款率 ${fmtRate(sale.paybackRate)}`,
      icon: Warning,
      tone: '#ff5f7a',
      soft: 'rgba(255,95,122,.16)',
      valueClass: num(sale.arOverdue) > 0 ? 'is-rose' : ''
    },
    {
      label: '卡单',
      display: fmtInt(flowStuckRows.value.length),
      foot: `最长停留 ${flowMaxDays.value} 天`,
      icon: Timer,
      tone: '#a78bfa',
      soft: 'rgba(167,139,250,.16)',
      valueClass: flowStuckRows.value.length > 0 ? 'is-rose' : ''
    }
  ]
})

const flowStageSummary = computed(() => flowStages.value.map((stage) => ({
  ...stage,
  avgDays: stage.count ? stage.rows.reduce((sum, row) => sum + row.days, 0) / stage.count : 0
})))

async function loadFlow() {
  flowLoading.value = true
  const tasks = [
    ['leads', () => listLead({ current: 1, size: 300 })],
    ['opportunities', () => listOpportunity({ current: 1, size: 300, isClosed: 0 })],
    ['quotes', () => listSaleQuote({ current: 1, size: 300 })],
    ['contracts', () => listSaleContract({ current: 1, size: 300 })],
    ['orders', () => listSaleOrder({ current: 1, size: 500 })],
    ['deliveries', () => listSaleDelivery({ current: 1, size: 300 })],
    ['receipts', () => listReceipt({ current: 1, size: 300, status: '已确认' })],
    ['sale', () => getSaleBoard(period.value)]
  ]
  const results = await Promise.allSettled(tasks.map(([, fn]) => fn()))
  const data = {}
  const nextErrors = []
  tasks.forEach(([key], index) => {
    const result = results[index]
    if (result.status === 'fulfilled') data[key] = result.value
    else nextErrors.push({ key, message: toErrorMessage(result.reason) })
  })
  flowPayload.value = data
  flowErrors.value = nextErrors
  flowLoading.value = false
  flowLoaded.value = true
  lastUpdated.value = dayjs().format('HH:mm:ss')
}

function refreshCurrent() {
  refreshing.value = true
  const task = perspective.value === 'sales'
    ? loadSales()
    : perspective.value === 'purchase'
      ? loadPurchase()
      : perspective.value === 'finance'
        ? loadFinance()
        : perspective.value === 'sandbox'
          ? loadSandbox()
          : perspective.value === 'flow'
            ? loadFlow()
            : load()
  Promise.resolve(task).finally(() => { refreshing.value = false })
}

watch(period, () => {
  if (perspective.value === 'sales') loadSales()
  else if (perspective.value === 'purchase') loadPurchase()
  else if (perspective.value === 'finance') loadFinance()
  else if (perspective.value === 'sandbox') loadSandbox()
  else if (perspective.value === 'flow') loadFlow()
  else load()
})
watch(perspective, (value) => {
  if (value === 'sales' && !salesLoaded.value) loadSales()
  if (value === 'purchase' && !purchaseLoaded.value) loadPurchase()
  if (value === 'finance' && !financeLoaded.value) loadFinance()
  if (value === 'sandbox' && !sandboxLoaded.value) loadSandbox()
  if (value === 'flow' && !flowLoaded.value) loadFlow()
  if (value === 'production' && !productionLoaded.value) load()
})

onMounted(() => {
  refreshCurrent()
  clockTimer = setInterval(() => {
    now.value = dayjs()
  }, 1000)
  document.addEventListener('fullscreenchange', onFullscreenChange)
})
onBeforeUnmount(() => {
  clearInterval(clockTimer)
  document.removeEventListener('fullscreenchange', onFullscreenChange)
})
</script>

<style lang="scss" scoped>
.nb-page {
  --nb-text: #e6f2ff;
  --nb-muted: #8aa8cc;
  --nb-dim: #5d7da4;
  --nb-line: rgba(90, 170, 255, 0.15);
  --nb-cyan: #38e1ff;
  --nb-mint: #54f0c1;
  --nb-amber: #ffb454;
  --nb-rose: #ff5f7a;
  --nb-violet: #a78bfa;
  position: relative;
  min-height: calc(100vh - 90px);
  padding: 16px 18px 12px;
  border-radius: 18px;
  overflow: auto;
  color: var(--nb-text);
  font-family: 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif;
  font-size: 12px;
  background:
    radial-gradient(1100px 520px at 12% -8%, rgba(40, 120, 255, 0.22), transparent 62%),
    radial-gradient(820px 420px at 104% 4%, rgba(36, 255, 200, 0.1), transparent 58%),
    linear-gradient(180deg, #050b1b 0%, #071129 54%, #040915 100%);
}
.nb-page::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    linear-gradient(rgba(84, 164, 255, 0.055) 1px, transparent 1px),
    linear-gradient(90deg, rgba(84, 164, 255, 0.055) 1px, transparent 1px);
  background-size: 54px 54px;
  mask-image: radial-gradient(130% 85% at 50% 0%, #000 18%, transparent 78%);
}
.nb-header,
.nb-toolbar,
.nb-hero-grid,
.nb-kpi-strip,
.nb-prod-main,
.nb-prod-bottom,
.nb-placeholder,
.nb-error-bar { position: relative; z-index: 1; }

.nb-header { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
.nb-brand { display: flex; align-items: center; gap: 12px; min-width: 260px; }
.nb-logo {
  width: 42px; height: 42px; border-radius: 13px; display: grid; place-items: center;
  color: #041325; background: linear-gradient(135deg, var(--nb-cyan), #7df5d6);
  box-shadow: 0 0 26px rgba(56, 225, 255, 0.35);
}
.nb-title h1 {
  margin: 0; font-size: 19px; font-weight: 650; letter-spacing: 0.06em;
  background: linear-gradient(90deg, #fff, #a9dcff 55%, #7df5d6);
  -webkit-background-clip: text; background-clip: text; color: transparent;
}
.nb-sub { margin-top: 3px; font-size: 10px; letter-spacing: 0.16em; color: var(--nb-dim); }
.nb-tabs {
  display: flex; align-items: center; gap: 4px; padding: 4px;
  border-radius: 13px; border: 1px solid var(--nb-line); background: rgba(5, 14, 33, 0.68);
}
.nb-tab {
  display: inline-flex; align-items: center; gap: 5px; padding: 6px 10px;
  border: 0; border-radius: 9px; background: transparent; color: var(--nb-muted);
  font-family: inherit; font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.nb-tab:hover { color: #d9edff; background: rgba(90, 170, 255, 0.08); }
.nb-tab.is-active {
  color: #03101f; font-weight: 650;
  background: linear-gradient(135deg, var(--nb-cyan), #82f7d8);
  box-shadow: 0 0 20px rgba(56, 225, 255, 0.3);
}
.nb-header-right { margin-left: auto; display: flex; align-items: center; gap: 12px; }
.nb-live { display: inline-flex; align-items: center; gap: 5px; font-size: 10.5px; color: var(--nb-mint); }
.nb-live i { width: 6px; height: 6px; border-radius: 50%; background: var(--nb-mint); box-shadow: 0 0 10px var(--nb-mint); }
.nb-clock { text-align: right; line-height: 1.2; }
.nb-clock b { display: block; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 19px; letter-spacing: 0.04em; font-weight: 600; }
.nb-clock span { font-size: 10px; color: var(--nb-dim); }
.nb-icon-btn {
  width: 32px; height: 32px; display: inline-grid; place-items: center;
  border-radius: 10px; border: 1px solid var(--nb-line);
  background: rgba(8, 20, 44, 0.66); color: var(--nb-muted); cursor: pointer;
}
.nb-icon-btn:hover { color: var(--nb-cyan); border-color: rgba(56, 225, 255, 0.4); }
.nb-icon-btn.is-spinning :deep(.el-icon) { animation: nb-spin 0.9s linear infinite; }
.nb-screen-btn { width: auto; padding: 0 10px; display: inline-flex; gap: 5px; align-items: center; font-family: inherit; font-size: 11px; }
@keyframes nb-spin { to { transform: rotate(360deg); } }

.nb-toolbar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 10px 0 12px; }
.nb-period { display: inline-flex; gap: 2px; padding: 3px; border-radius: 10px; border: 1px solid var(--nb-line); background: rgba(6, 16, 37, 0.6); }
.nb-period button {
  padding: 4px 9px; border: 0; border-radius: 7px; background: transparent;
  color: var(--nb-dim); font-family: inherit; font-size: 10.5px; cursor: pointer;
}
.nb-period button.is-active { color: #03101f; font-weight: 600; background: linear-gradient(135deg, var(--nb-cyan), #82f7d8); }
.nb-toolbar-note { display: inline-flex; align-items: center; gap: 6px; font-size: 10.5px; color: var(--nb-dim); }
.nb-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--nb-cyan); box-shadow: 0 0 8px var(--nb-cyan); }
.nb-toolbar-right { margin-left: auto; display: flex; gap: 10px; font-size: 10.5px; color: var(--nb-dim); }
.nb-toolbar-right .is-ok { color: var(--nb-mint); }
.nb-toolbar-right .is-warn { color: var(--nb-amber); }

.nb-hero-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; }
.nb-hero {
  position: relative; min-width: 0; padding: 14px 15px 12px; border-radius: 15px;
  border: 1px solid var(--nb-line);
  background: linear-gradient(155deg, rgba(18, 38, 76, 0.8), rgba(7, 17, 39, 0.86));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 16px 36px rgba(0, 0, 0, 0.24);
  overflow: hidden;
  animation: nb-rise 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) both;
  animation-delay: calc(var(--i, 0) * 45ms);
}
.nb-hero::before {
  content: ''; position: absolute; inset: 0 0 auto; height: 1px;
  background: linear-gradient(90deg, transparent, var(--tone), transparent); opacity: 0.55;
}
.nb-hero::after {
  content: ''; position: absolute; right: -46px; top: -56px; width: 150px; height: 150px;
  border-radius: 50%; background: radial-gradient(circle, var(--tone-soft), transparent 68%);
}
.nb-hero-label { position: relative; z-index: 1; display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--nb-muted); }
.nb-hero-label :deep(.el-icon) { color: var(--tone); }
.nb-hero-value {
  position: relative; z-index: 1; margin-top: 9px; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif;
  font-size: 28px; font-weight: 650; line-height: 1; font-variant-numeric: tabular-nums; color: #f2f9ff;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.nb-hero-value.is-rose { color: #ff9bad; }
.nb-hero-value.is-muted { color: #7f9dbf; }
.nb-hero-value.is-warn { color: #ffd39b; }
.nb-hero-foot { position: relative; z-index: 1; margin-top: 7px; font-size: 10px; color: var(--nb-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@keyframes nb-rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }

.nb-kpi-strip {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  margin: 10px 0; padding: 6px 12px; border-radius: 9px;
  border: 1px solid rgba(90, 170, 255, 0.12); background: rgba(6, 15, 35, 0.55);
  font-size: 9.5px; color: var(--nb-dim);
}
.nb-kpi-strip b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 10px; color: #dcecff; font-weight: 500; }
.nb-kpi-strip b.is-rose { color: #ff9bad; }

.nb-prod-main { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 12px; min-height: 470px; }
.nb-prod-side { display: grid; grid-template-rows: 1.05fr 1.05fr 0.9fr; gap: 10px; min-height: 0; }
.nb-prod-bottom { display: grid; grid-template-columns: 5fr 3fr 3fr 3fr; gap: 12px; height: 200px; margin-top: 12px; }

.nb-panel {
  position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0;
  border-radius: 15px; border: 1px solid var(--nb-line);
  background: linear-gradient(160deg, rgba(15, 32, 65, 0.82), rgba(6, 15, 35, 0.9));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.045), 0 18px 44px rgba(0, 0, 0, 0.26);
  overflow: hidden;
}
.nb-panel::before {
  content: ''; position: absolute; inset: 0 0 auto; height: 1px;
  background: linear-gradient(90deg, transparent, var(--tone, var(--nb-cyan)), transparent); opacity: 0.42;
}
.nb-corner { position: absolute; width: 11px; height: 11px; border-color: var(--tone, var(--nb-cyan)); border-style: solid; border-width: 0; opacity: 0.45; pointer-events: none; z-index: 2; }
.nb-corner.tl { top: 6px; left: 6px; border-top-width: 1px; border-left-width: 1px; }
.nb-corner.tr { top: 6px; right: 6px; border-top-width: 1px; border-right-width: 1px; }
.nb-corner.bl { bottom: 6px; left: 6px; border-bottom-width: 1px; border-left-width: 1px; }
.nb-corner.br { bottom: 6px; right: 6px; border-bottom-width: 1px; border-right-width: 1px; }
.nb-panel-head {
  position: relative; z-index: 1; display: flex; align-items: center; justify-content: space-between;
  gap: 10px; padding: 12px 15px 8px; flex: 0 0 auto;
}
.nb-panel-title { display: flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 600; color: #d8eaff; white-space: nowrap; }
.nb-panel-title > i { width: 7px; height: 7px; border-radius: 2px; background: var(--tone, var(--nb-cyan)); box-shadow: 0 0 9px var(--tone, var(--nb-cyan)); }
.nb-panel-sub { font-size: 10px; font-weight: 400; color: var(--nb-dim); }
.nb-panel-extra { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; font-size: 10px; color: var(--nb-dim); }
.nb-panel-body { position: relative; z-index: 1; flex: 1; min-height: 0; padding: 2px 15px 13px; }

.nb-tag { display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 5px; font-size: 9px; white-space: nowrap; }
.nb-tag.is-cyan { color: var(--nb-cyan); background: rgba(56, 225, 255, 0.08); }
.nb-tag.is-rose { color: #ff9bad; background: rgba(255, 95, 122, 0.1); }
.nb-empty { display: flex; align-items: center; justify-content: center; min-height: 80px; font-size: 10.5px; color: var(--nb-dim); text-align: center; }

.nb-floor-panel { min-height: 0; }
.nb-floor-wrap { position: relative; flex: 1; min-height: 0; margin: 0 10px 10px; border-radius: 12px; overflow: hidden; background: rgba(4, 12, 28, 0.35); }
.nb-floor-svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.nb-zone-tag {
  position: absolute; z-index: 2; padding: 4px 7px; border-radius: 6px;
  border: 1px solid rgba(90, 170, 255, 0.16); background: rgba(4, 12, 28, 0.78);
  font-size: 9px; color: #9fc4e8; white-space: nowrap;
}
.nb-zone-tag b { color: var(--tone, var(--nb-cyan)); font-weight: 500; }
.nb-wo-card {
  position: absolute; z-index: 3; width: 158px; padding: 7px 9px; border-radius: 9px;
  border: 1px solid rgba(90, 170, 255, 0.22);
  background: linear-gradient(160deg, rgba(16, 36, 72, 0.96), rgba(6, 15, 35, 0.98));
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.3); transform: translate(-50%, -50%);
  cursor: pointer;
}
.nb-wo-card:hover { border-color: rgba(56, 225, 255, 0.45); }
.nb-wo-card.is-alert { border-color: rgba(255, 95, 122, 0.42); box-shadow: 0 0 18px rgba(255, 95, 122, 0.12), 0 10px 24px rgba(0, 0, 0, 0.3); }
.nb-wo-top { display: flex; align-items: center; justify-content: space-between; gap: 5px; }
.nb-wo-no { font-family: 'SFMono-Regular', Consolas, monospace; font-size: 8px; color: var(--nb-cyan); }
.nb-wo-status { font-size: 8px; color: #a4ffe0; }
.nb-wo-status.is-alert { color: #ffb3c1; }
.nb-wo-name { margin-top: 3px; font-size: 9.5px; color: #dcecff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-wo-foot { display: flex; justify-content: space-between; gap: 5px; margin-top: 3px; font-size: 7.5px; color: var(--nb-dim); white-space: nowrap; }
.nb-floor-empty { position: absolute; inset: 0; display: grid; place-items: center; font-size: 11px; color: var(--nb-dim); }
.nb-floor-legend {
  position: absolute; left: 14px; bottom: 12px; z-index: 4; display: flex; gap: 12px;
  padding: 6px 9px; border-radius: 7px; border: 1px solid rgba(90, 170, 255, 0.14);
  background: rgba(4, 12, 28, 0.78); font-size: 9px; color: #7f9dbf;
}
.nb-floor-legend span { display: inline-flex; align-items: center; gap: 4px; }
.nb-floor-legend i { width: 6px; height: 6px; border-radius: 2px; }

.nb-rail { height: 4px; border-radius: 99px; background: rgba(120, 170, 230, 0.1); overflow: hidden; }
.nb-rail i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--tone, var(--nb-cyan)), rgba(255, 255, 255, 0.45)); }

.nb-load-list { display: flex; flex-direction: column; gap: 7px; padding-top: 2px; }
.nb-load-row { display: block; }
.nb-load-main { width: 100%; }
.nb-load-name { display: flex; justify-content: space-between; gap: 6px; font-size: 10px; color: #d5e7fa; }
.nb-load-name b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-weight: 500; }
.nb-load-sub { margin-top: 2px; font-size: 8px; color: var(--nb-dim); }

.nb-alert-list { display: flex; flex-direction: column; gap: 4px; }
.nb-alert-row {
  display: flex; align-items: center; gap: 7px; padding: 6px 7px; border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.04); background: rgba(255, 255, 255, 0.02); cursor: pointer;
}
.nb-alert-row.is-danger { border-color: rgba(255, 95, 122, 0.18); background: rgba(255, 95, 122, 0.04); }
.nb-alert-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--nb-amber); box-shadow: 0 0 8px var(--nb-amber); flex: 0 0 auto; }
.nb-alert-row.is-danger .nb-alert-dot { background: var(--nb-rose); box-shadow: 0 0 8px var(--nb-rose); }
.nb-alert-main { flex: 1; min-width: 0; }
.nb-alert-title { font-size: 9.5px; color: #d5e7fa; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-alert-meta { margin-top: 1px; font-size: 8px; color: var(--nb-dim); }
.nb-alert-value { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 9px; color: #ffb3c1; white-space: nowrap; }

.nb-status-list { display: flex; flex-direction: column; gap: 8px; padding-top: 2px; }
.nb-status-row { display: grid; grid-template-columns: 42px minmax(0, 1fr) 30px; align-items: center; gap: 7px; font-size: 9.5px; color: var(--nb-muted); }
.nb-status-row b { text-align: right; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 10px; color: #dcecff; font-weight: 500; }

.nb-op-tabs { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 4px; }
.nb-op-tab {
  padding: 2px 6px; border-radius: 4px; border: 1px solid rgba(90, 170, 255, 0.14);
  background: transparent; color: var(--nb-dim); font-family: inherit; font-size: 8px; cursor: pointer;
}
.nb-op-tab.is-active { color: #04101f; background: linear-gradient(135deg, var(--nb-cyan), #7df5d6); border-color: transparent; }
.nb-op-current { display: flex; align-items: center; gap: 5px; margin-bottom: 4px; font-size: 8.5px; color: var(--nb-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-op-current b { color: #eef8ff; font-weight: 500; }
.nb-op-flow { display: flex; align-items: flex-start; width: 100%; overflow: hidden; }
.nb-op-step { display: flex; align-items: flex-start; }
.nb-op-node { width: 64px; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 2px; }
.nb-op-dot {
  width: 25px; height: 25px; border-radius: 50%; display: grid; place-items: center;
  border: 1px solid rgba(120, 170, 230, 0.25); background: #0a1730; color: var(--nb-dim);
  font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 9px;
}
.nb-op-step.done .nb-op-dot { background: rgba(84, 240, 193, 0.14); border-color: var(--nb-mint); color: var(--nb-mint); }
.nb-op-step.current .nb-op-dot { background: rgba(56, 225, 255, 0.16); border-color: var(--nb-cyan); color: var(--nb-cyan); box-shadow: 0 0 12px rgba(56, 225, 255, 0.4); }
.nb-op-step.blocked .nb-op-dot { background: rgba(255, 95, 122, 0.16); border-color: var(--nb-rose); color: #ff9bad; box-shadow: 0 0 12px rgba(255, 95, 122, 0.4); }
.nb-op-name { font-size: 8.5px; color: #d5e7fa; white-space: nowrap; }
.nb-op-qty { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 7.5px; color: var(--nb-dim); white-space: nowrap; }
.nb-op-tags { display: flex; flex-wrap: wrap; justify-content: center; gap: 2px; }
.nb-op-tags span { padding: 0 3px; border-radius: 3px; font-size: 6.5px; background: rgba(255, 255, 255, 0.04); color: var(--nb-dim); white-space: nowrap; }
.nb-op-tags .is-danger { color: #ffb3c1; background: rgba(255, 95, 122, 0.12); }
.nb-op-tags .is-warning { color: #ffd39b; background: rgba(255, 180, 84, 0.12); }
.nb-op-tags .is-done { color: #a4ffe0; background: rgba(84, 240, 193, 0.08); }
.nb-op-tags .is-current { color: #8fefff; background: rgba(56, 225, 255, 0.1); }
.nb-op-tags .is-blocked { color: #ffb3c1; background: rgba(255, 95, 122, 0.1); }
.nb-op-connector { width: 20px; height: 3px; margin-top: 11px; flex: 0 0 auto; background: rgba(120, 170, 230, 0.14); border-radius: 2px; }
.nb-op-connector.done { background: linear-gradient(90deg, var(--nb-mint), var(--nb-cyan)); }

.nb-rank-list { display: flex; flex-direction: column; gap: 7px; padding-top: 2px; }
.nb-rank-row { display: flex; align-items: flex-start; gap: 7px; }
.nb-rank-num { width: 15px; height: 15px; border-radius: 5px; display: grid; place-items: center; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8.5px; color: var(--nb-dim); background: rgba(255, 255, 255, 0.04); flex: 0 0 auto; }
.nb-rank-num.is-top { color: #04101f; background: linear-gradient(135deg, var(--nb-mint), var(--nb-cyan)); }
.nb-rank-main { flex: 1; min-width: 0; }
.nb-rank-name { display: flex; justify-content: space-between; gap: 5px; font-size: 9.5px; color: #d5e7fa; }
.nb-rank-name b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 9px; color: #eef8ff; font-weight: 500; }
.nb-rank-meta { display: flex; justify-content: space-between; margin-top: 2px; font-size: 8px; color: var(--nb-dim); }

.nb-quality-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 9px; color: var(--nb-dim); }
.nb-quality-head b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 17px; color: #a4ffe0; font-weight: 650; }
.nb-quality-meta { margin-top: 2px; font-size: 8.5px; color: var(--nb-dim); }
.nb-hr { height: 1px; margin: 6px 0; background: linear-gradient(90deg, transparent, rgba(120, 180, 255, 0.14), transparent); }
.nb-spc-row { display: flex; align-items: baseline; gap: 6px; font-size: 8.5px; color: var(--nb-dim); line-height: 1.8; }
.nb-spc-row b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 10px; color: #dcecff; font-weight: 500; }
.nb-spc-row b.is-warn { color: var(--nb-amber); }
.nb-spc-row em { font-style: normal; margin-left: auto; }
.nb-spc-finding { margin-top: 2px; font-size: 8px; color: #ffb3c1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-link { margin-top: 5px; padding: 0; border: 0; background: transparent; color: var(--nb-cyan); font-family: inherit; font-size: 8.5px; cursor: pointer; }

.nb-kit-list { display: flex; flex-direction: column; gap: 4px; }
.nb-kit-row { display: flex; align-items: center; gap: 6px; padding: 4px 6px; border-radius: 6px; background: rgba(255, 255, 255, 0.022); cursor: pointer; }
.nb-kit-main { flex: 1; min-width: 0; }
.nb-kit-title { font-size: 9px; color: #d5e7fa; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-kit-meta { margin-top: 1px; font-size: 8px; color: var(--nb-dim); }
.nb-kit-value { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 9px; color: var(--nb-amber); white-space: nowrap; }
.nb-kit-foot { display: flex; justify-content: space-between; gap: 5px; margin-top: 5px; padding-top: 4px; border-top: 1px dashed rgba(120, 170, 230, 0.12); font-size: 8px; color: var(--nb-dim); }
.nb-kit-foot b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #dcecff; font-weight: 500; }

.nb-placeholder {
  min-height: 420px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px;
  border-radius: 15px; border: 1px dashed rgba(90, 170, 255, 0.18); background: rgba(6, 15, 35, 0.4);
  color: var(--nb-muted); text-align: center;
}
.nb-placeholder b { font-size: 14px; color: #d8eaff; }
.nb-placeholder span { max-width: 520px; font-size: 10.5px; line-height: 1.7; color: var(--nb-dim); }
.nb-error-bar {
  display: flex; align-items: center; gap: 7px; margin-top: 10px; padding: 6px 10px;
  border-radius: 8px; border: 1px solid rgba(255, 180, 84, 0.2); background: rgba(255, 180, 84, 0.06);
  font-size: 9.5px; color: #ffd39b;
}

.nb-hero-delta {
  position: absolute; right: 12px; top: 12px; z-index: 1;
  font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 9px;
  padding: 1px 5px; border-radius: 4px; background: rgba(255, 255, 255, 0.04); color: var(--nb-dim);
}
.nb-hero-delta.up { color: var(--nb-mint); background: rgba(84, 240, 193, 0.08); }
.nb-hero-delta.down { color: #ff9bad; background: rgba(255, 95, 122, 0.08); }

.nb-sales-wrap { position: relative; }
.nb-sales-main { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 12px; min-height: 470px; }
.nb-sales-side { display: grid; grid-template-rows: 1fr 1.15fr; gap: 12px; min-height: 0; }
.nb-sales-bottom { display: grid; grid-template-columns: 4fr 4fr 4fr; gap: 12px; height: 200px; margin-top: 12px; }
.nb-city-panel { min-height: 0; }
.nb-city-wrap { position: relative; flex: 1; min-height: 0; margin: 0 10px 10px; border-radius: 12px; overflow: hidden; background: radial-gradient(60% 60% at 50% 50%, rgba(56, 225, 255, 0.05), transparent 70%); }
.nb-city-svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.nb-tower { cursor: pointer; }
.nb-city-structure {
  position: absolute; left: 50%; bottom: 10px; transform: translateX(-50%); z-index: 3;
  display: flex; align-items: center; gap: 12px; padding: 6px 9px; border-radius: 7px;
  border: 1px solid rgba(90, 170, 255, 0.14); background: rgba(4, 12, 28, 0.8);
  font-size: 8.5px; color: #7f9dbf; white-space: nowrap;
}
.nb-city-structure b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #dcecff; font-weight: 500; }
.nb-city-structure b.is-rose { color: #ff9bad; }
.nb-city-focus {
  position: absolute; right: 12px; bottom: 10px; z-index: 3; min-width: 150px;
  padding: 7px 9px; border-radius: 7px; border: 1px solid rgba(56, 225, 255, 0.2);
  background: rgba(4, 12, 28, 0.86); font-size: 8.5px; color: var(--nb-dim);
}
.nb-city-focus b { color: #eef8ff; font-weight: 500; }
.nb-city-focus div { margin-top: 2px; }

.nb-target-big { display: flex; flex-direction: column; gap: 1px; }
.nb-target-big span { font-size: 9px; color: var(--nb-dim); }
.nb-target-big b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 22px; font-weight: 650; color: #eef8ff; }
.nb-target-track { height: 8px; margin: 8px 0 5px; border-radius: 99px; background: rgba(120, 170, 230, 0.1); overflow: hidden; }
.nb-target-track i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--nb-cyan), var(--nb-mint)); }
.nb-target-stats { display: flex; justify-content: space-between; gap: 6px; font-size: 8.5px; color: var(--nb-dim); flex-wrap: wrap; }
.nb-target-stats b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #dcecff; font-weight: 500; }
.nb-no-target { font-size: 16px; font-weight: 600; color: #ffd39b; }
.nb-target-sub { margin-top: 4px; font-size: 9px; color: var(--nb-dim); line-height: 1.6; }

.nb-person-list { display: flex; flex-direction: column; gap: 6px; }
.nb-person-row { display: flex; align-items: flex-start; gap: 6px; }
.nb-person-rank { width: 15px; height: 15px; border-radius: 5px; display: grid; place-items: center; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8.5px; color: var(--nb-dim); background: rgba(255, 255, 255, 0.04); flex: 0 0 auto; }
.nb-person-rank.is-top { color: #04101f; background: linear-gradient(135deg, var(--nb-amber), var(--nb-mint)); }
.nb-person-main { flex: 1; min-width: 0; }
.nb-person-name { display: flex; justify-content: space-between; gap: 5px; font-size: 9.5px; color: #d5e7fa; }
.nb-person-name b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 9px; color: #eef8ff; font-weight: 500; }
.nb-person-meta { margin-top: 2px; font-size: 7.5px; color: var(--nb-dim); }

.nb-funnel-list { display: flex; flex-direction: column; gap: 5px; padding-top: 1px; }
.nb-funnel-row { display: grid; grid-template-columns: 56px minmax(0, 1fr) 24px; align-items: center; gap: 6px; font-size: 9px; color: #8aa8cc; }
.nb-funnel-track { height: 6px; border-radius: 99px; background: rgba(120, 170, 230, 0.1); overflow: hidden; }
.nb-funnel-track i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, rgba(56, 225, 255, 0.4), rgba(84, 240, 193, 0.85)); }
.nb-funnel-row b { text-align: right; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 9px; color: #eef8ff; font-weight: 500; }
.nb-funnel-foot { display: flex; justify-content: space-between; gap: 6px; margin-top: 5px; padding-top: 4px; border-top: 1px dashed rgba(120, 170, 230, 0.12); font-size: 8px; color: var(--nb-dim); }
.nb-funnel-foot b { color: #dcecff; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-weight: 500; }
.nb-stuck-list { display: flex; flex-direction: column; gap: 3px; margin-top: 4px; }
.nb-stuck-row { display: flex; align-items: center; gap: 5px; font-size: 8px; color: #8aa8cc; }
.nb-stuck-row span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nb-stuck-row b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #ffb3c1; font-weight: 500; }
.nb-stuck-row em { font-style: normal; color: var(--nb-dim); }

.nb-structure-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
.nb-structure-grid > div { padding: 4px 6px; border-radius: 6px; background: rgba(255, 255, 255, 0.022); }
.nb-structure-grid span { display: block; font-size: 7.5px; color: var(--nb-dim); }
.nb-structure-grid b { display: block; margin-top: 1px; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 10px; color: #dcecff; font-weight: 500; }
.nb-structure-grid b.is-rose { color: #ff9bad; }
.nb-structure-row { display: grid; grid-template-columns: 64px minmax(0, 1fr) 34px; align-items: center; gap: 6px; font-size: 8.5px; color: #8aa8cc; margin-top: 5px; }
.nb-structure-row span { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.nb-structure-row i { width: 6px; height: 6px; border-radius: 2px; }
.nb-structure-row b { text-align: right; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8.5px; color: #dcecff; font-weight: 500; }

.nb-chain-current { margin-bottom: 4px; font-size: 9px; color: #d5e7fa; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-chain-flow { display: flex; align-items: flex-start; width: 100%; }
.nb-chain-step { position: relative; flex: 1; display: flex; flex-direction: column; align-items: center; gap: 2px; text-align: center; }
.nb-chain-step::before { content: ''; position: absolute; top: 8px; left: -50%; width: 100%; height: 1px; background: rgba(120, 170, 230, 0.14); }
.nb-chain-step:first-child::before { display: none; }
.nb-chain-dot { position: relative; z-index: 1; width: 17px; height: 17px; border-radius: 50%; display: grid; place-items: center; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8px; background: #0a1730; border: 1px solid rgba(120, 170, 230, 0.25); color: var(--nb-dim); }
.nb-chain-step.done .nb-chain-dot { background: rgba(84, 240, 193, 0.14); border-color: var(--nb-mint); color: var(--nb-mint); }
.nb-chain-step.current .nb-chain-dot { background: rgba(56, 225, 255, 0.16); border-color: var(--nb-cyan); color: var(--nb-cyan); box-shadow: 0 0 10px rgba(56, 225, 255, 0.35); }
.nb-chain-name { font-size: 8.5px; color: #d5e7fa; white-space: nowrap; }
.nb-chain-meta { font-size: 7px; color: var(--nb-dim); white-space: nowrap; max-width: 70px; overflow: hidden; text-overflow: ellipsis; }
.nb-chain-tag { font-size: 6.5px; padding: 0 3px; border-radius: 3px; background: rgba(255, 255, 255, 0.04); color: var(--nb-dim); white-space: nowrap; }

.nb-purchase-main { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 12px; min-height: 470px; }
.nb-purchase-side { display: grid; grid-template-rows: 1.05fr 1fr; gap: 10px; min-height: 0; }
.nb-purchase-bottom { display: grid; grid-template-columns: 4fr 4fr 4fr; gap: 12px; height: 200px; margin-top: 12px; }
.nb-supply-body { display: flex; flex-direction: column; min-height: 0; }
.nb-supply-lane { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 18px 1.2fr 18px 0.85fr; gap: 6px; align-items: stretch; padding-top: 2px; }
.nb-supply-col { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.nb-supply-title { padding-bottom: 3px; border-bottom: 1px solid rgba(90, 170, 255, 0.1); font-size: 8px; color: var(--nb-dim); letter-spacing: 0.06em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-supply-arrow { display: flex; align-items: center; justify-content: center; color: #3f5d80; font-size: 14px; }
.nb-supplier-node { padding: 5px 7px; border-radius: 7px; border: 1px solid rgba(255, 180, 84, 0.15); background: rgba(255, 180, 84, 0.04); }
.nb-supplier-head { display: flex; justify-content: space-between; gap: 6px; font-size: 8.5px; color: #d5e7fa; }
.nb-supplier-head b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8.5px; color: #ffd39b; font-weight: 500; white-space: nowrap; }
.nb-supplier-meta { margin-top: 2px; font-size: 7px; color: var(--nb-dim); }
.nb-transit-card { padding: 5px 7px; border-radius: 7px; border: 1px solid rgba(56, 225, 255, 0.16); background: rgba(56, 225, 255, 0.035); }
.nb-transit-card.is-late { border-color: rgba(255, 95, 122, 0.34); background: rgba(255, 95, 122, 0.05); }
.nb-transit-top { display: flex; justify-content: space-between; gap: 5px; font-family: 'SFMono-Regular', Consolas, monospace; font-size: 7px; color: var(--nb-cyan); }
.nb-transit-top em { font-style: normal; color: var(--nb-dim); }
.nb-transit-card.is-late .nb-transit-top em { color: #ff9bad; }
.nb-transit-name { margin-top: 2px; font-size: 8px; color: #dcecff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-transit-foot { display: flex; justify-content: space-between; gap: 5px; margin-top: 2px; font-size: 7px; color: var(--nb-dim); }
.nb-transit-foot b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #dcecff; font-weight: 500; }
.nb-warehouse-card { padding: 7px 8px; border-radius: 7px; border: 1px solid rgba(84, 240, 193, 0.18); background: rgba(84, 240, 193, 0.04); display: flex; flex-direction: column; gap: 1px; }
.nb-warehouse-card span { font-size: 7.5px; color: var(--nb-dim); }
.nb-warehouse-card b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 12px; color: #eef8ff; font-weight: 600; }
.nb-warehouse-card div { font-size: 7px; color: var(--nb-dim); }
.nb-supply-legend { display: flex; gap: 12px; margin-top: 5px; font-size: 7.5px; color: var(--nb-dim); }
.nb-supply-legend span { display: inline-flex; align-items: center; gap: 4px; }
.nb-supply-legend i { width: 6px; height: 6px; border-radius: 2px; }
.nb-supplier-rank-list { display: flex; flex-direction: column; gap: 6px; }
.nb-supplier-rank-row { display: flex; align-items: flex-start; gap: 6px; }
.nb-arrival-days { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; height: 100%; }
.nb-arrival-day { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 5px 2px; border-radius: 7px; border: 1px solid rgba(255, 255, 255, 0.035); background: rgba(255, 255, 255, 0.02); }
.nb-arrival-day.is-late { border-color: rgba(255, 95, 122, 0.24); background: rgba(255, 95, 122, 0.04); }
.nb-arrival-label { font-size: 7.5px; color: var(--nb-dim); }
.nb-arrival-date { font-size: 7px; color: var(--nb-dim); }
.nb-arrival-count { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 15px; color: #eef8ff; line-height: 1.1; }
.nb-arrival-day.is-late .nb-arrival-count { color: #ff9bad; }
.nb-arrival-amount { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 7px; color: var(--nb-dim); white-space: nowrap; }
.nb-material-list { display: flex; flex-direction: column; gap: 4px; }
.nb-material-row { display: grid; grid-template-columns: minmax(0, 1fr) 46px 52px 62px; align-items: center; gap: 5px; font-size: 8.5px; color: #8aa8cc; }
.nb-material-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-material-code { font-family: 'SFMono-Regular', Consolas, monospace; font-size: 7px; color: var(--nb-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-material-row b { text-align: right; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #eef8ff; font-weight: 500; white-space: nowrap; }
.nb-material-row em { font-style: normal; text-align: right; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 7px; color: var(--nb-dim); white-space: nowrap; }
.nb-material-row em.is-up { color: #ff9bad; }
.nb-material-row em.is-down { color: var(--nb-mint); }

.nb-finance-wrap { position: relative; }
.nb-finance-wrap .nb-hero-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
.nb-finance-main { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 12px; min-height: 560px; }
.nb-finance-left { display: grid; grid-template-rows: 1.35fr 1fr; gap: 12px; min-height: 0; }
.nb-finance-left-bottom { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; min-height: 0; }
.nb-finance-right { display: grid; grid-template-rows: repeat(4, minmax(0, 1fr)); gap: 10px; min-height: 0; }
.nb-finance-right > .nb-panel { min-height: 0; }

.nb-cash-panel { min-height: 0; }
.nb-cash-body { display: grid; grid-template-columns: 1fr 146px 1fr; gap: 10px; align-items: stretch; min-height: 0; }
.nb-cash-col { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.nb-cash-lane-title { font-size: 8px; color: var(--nb-dim); letter-spacing: 0.08em; }
.nb-cash-card {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 7px 9px; border-radius: 8px; border: 1px solid rgba(84, 240, 193, 0.2);
  background: rgba(84, 240, 193, 0.05); font-size: 9px; color: #d5e7fa;
}
.nb-cash-card b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 11px; font-weight: 600; color: #eef8ff; white-space: nowrap; }
.nb-cash-card.is-out { border-color: rgba(255, 180, 84, 0.22); background: rgba(255, 180, 84, 0.05); }
.nb-cash-card.is-out b { color: #ffd39b; }
.nb-cash-card.is-soft { opacity: 0.72; border-style: dashed; }
.nb-account-mini {
  margin-top: 1px; padding: 6px 8px; border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.04); background: rgba(255, 255, 255, 0.022);
}
.nb-account-head { margin-bottom: 3px; font-size: 7.5px; color: var(--nb-dim); }
.nb-account-row { display: flex; justify-content: space-between; gap: 5px; font-size: 7.5px; line-height: 1.65; color: #8aa8cc; }
.nb-account-row b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #dcecff; font-weight: 500; white-space: nowrap; }
.nb-cash-accrual {
  margin-top: 1px; padding: 6px 8px; border-radius: 8px;
  border: 1px dashed rgba(255, 180, 84, 0.16); background: rgba(255, 180, 84, 0.025);
}
.nb-cash-accrual-head { margin-bottom: 3px; font-size: 7.5px; color: var(--nb-dim); }
.nb-cash-accrual .nb-account-row b { color: #ffd39b; }
.nb-cash-pool {
  position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
  border-radius: 12px; border: 1px solid rgba(56, 225, 255, 0.22);
  background: radial-gradient(70% 70% at 50% 50%, rgba(56, 225, 255, 0.14), rgba(5, 15, 34, 0.28));
}
.nb-cash-pool::before,
.nb-cash-pool::after {
  content: ''; position: absolute; top: 50%; width: 14px; height: 1px;
  background: linear-gradient(90deg, transparent, rgba(56, 225, 255, 0.5), transparent);
}
.nb-cash-pool::before { left: -14px; }
.nb-cash-pool::after { right: -14px; }
.nb-pool-label { font-size: 8px; color: var(--nb-dim); }
.nb-pool-value { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 18px; font-weight: 650; color: #eef8ff; }
.nb-pool-value.is-rose { color: #ff9bad; }
.nb-pool-sub { font-size: 6.8px; color: var(--nb-dim); white-space: nowrap; }
.nb-cash-tanks { display: flex; gap: 10px; margin: 0 10px 10px; }
.nb-cash-tank {
  flex: 1; display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 5px 8px; border-radius: 6px; border: 1px solid rgba(90, 170, 255, 0.12);
  background: rgba(255, 255, 255, 0.02); font-size: 7.5px; color: var(--nb-dim);
}
.nb-cash-tank b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #dcecff; font-weight: 500; white-space: nowrap; }
.nb-cash-tank.is-danger { border-color: rgba(255, 95, 122, 0.2); background: rgba(255, 95, 122, 0.035); }

.nb-aging-list { display: flex; flex-direction: column; gap: 5px; }
.nb-aging-row { display: grid; grid-template-columns: 66px minmax(0, 1fr) 56px; align-items: center; gap: 5px; font-size: 7.5px; color: #8aa8cc; }
.nb-aging-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-aging-rail { height: 6px; border-radius: 99px; background: rgba(120, 170, 230, 0.1); overflow: hidden; }
.nb-aging-rail i { display: block; height: 100%; border-radius: inherit; background: var(--tone); }
.nb-aging-value { text-align: right; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8px; color: #dcecff; font-weight: 500; white-space: nowrap; }

.nb-fin-risk-list { display: flex; flex-direction: column; gap: 4px; }
.nb-fin-risk-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.nb-fin-risk-main { min-width: 0; }
.nb-fin-risk-name { font-size: 8.5px; color: #d5e7fa; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-fin-risk-meta { margin-top: 1px; font-size: 7px; color: var(--nb-dim); }
.nb-fin-risk-value { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8.5px; color: #ff9bad; white-space: nowrap; }

.nb-forecast-body { display: flex; flex-direction: column; gap: 2px; }
.nb-forecast-svg { width: 100%; height: 52px; }
.nb-forecast-labels { display: flex; justify-content: space-between; font-size: 6.5px; color: var(--nb-dim); }
.nb-forecast-stats { display: flex; justify-content: space-between; gap: 5px; margin-top: 3px; font-size: 7px; color: var(--nb-dim); }
.nb-forecast-stats b { display: block; margin-top: 1px; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8px; color: #dcecff; font-weight: 500; white-space: nowrap; }
.nb-forecast-stats b.is-rose { color: #ff9bad; }

.nb-bs-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.nb-bs-col { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.nb-bs-title { margin-bottom: 2px; font-size: 7.5px; color: var(--nb-dim); letter-spacing: 0.08em; }
.nb-bs-row { display: flex; justify-content: space-between; gap: 5px; font-size: 7.5px; line-height: 1.55; color: #8aa8cc; }
.nb-bs-row b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8px; color: #dcecff; font-weight: 500; white-space: nowrap; }
.nb-bs-total { display: flex; justify-content: space-between; margin-top: 2px; padding-top: 3px; border-top: 1px dashed rgba(120, 170, 230, 0.12); font-size: 8px; color: #d5e7fa; }
.nb-bs-total b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8.5px; color: #eef8ff; font-weight: 550; }
.nb-bs-net { display: flex; justify-content: space-between; margin-top: 6px; padding: 4px 7px; border-radius: 6px; background: rgba(56, 225, 255, 0.05); font-size: 8.5px; color: #d5e7fa; }
.nb-bs-net b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 10px; color: var(--nb-cyan); font-weight: 600; }
.nb-bs-bar { display: flex; height: 5px; margin-top: 5px; border-radius: 99px; overflow: hidden; background: rgba(120, 170, 230, 0.08); }
.nb-bs-bar i { height: 100%; }

.nb-profit-bridge { display: flex; flex-direction: column; gap: 2px; }
.nb-pb-row { display: flex; justify-content: space-between; gap: 6px; font-size: 8px; line-height: 1.55; color: #8aa8cc; }
.nb-pb-row b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #dcecff; font-weight: 500; white-space: nowrap; }
.nb-pb-row.is-gross { color: #d5e7fa; }
.nb-pb-row.is-cost b { color: #ffb3a0; }
.nb-pb-row.is-net { margin-top: 2px; padding-top: 3px; border-top: 1px dashed rgba(120, 170, 230, 0.12); font-size: 9px; color: #eef8ff; }
.nb-pb-row.is-net b { font-size: 10px; color: var(--nb-mint); font-weight: 600; }
.nb-cost-strip { margin-top: 5px; }
.nb-cost-head { display: flex; justify-content: space-between; font-size: 7.5px; color: var(--nb-dim); }
.nb-cost-head b { color: #dcecff; font-weight: 500; }
.nb-cost-bar { display: flex; height: 5px; margin-top: 3px; border-radius: 99px; overflow: hidden; background: rgba(120, 170, 230, 0.08); }
.nb-cost-bar i { height: 100%; }
.nb-cost-legend { display: flex; gap: 7px; margin-top: 2px; font-size: 6.5px; color: var(--nb-dim); }
.nb-cost-legend span { display: inline-flex; align-items: center; gap: 3px; }
.nb-cost-legend i { width: 5px; height: 5px; border-radius: 1px; }

.nb-expense-wrap { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 8px; align-items: center; }
.nb-fin-donut { position: relative; width: 72px; height: 72px; border-radius: 50%; display: grid; place-items: center; }
.nb-fin-donut::after { content: ''; position: absolute; inset: 12px; border-radius: 50%; background: #071327; }
.nb-fin-donut > div { position: relative; z-index: 1; text-align: center; }
.nb-fin-donut b { display: block; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 7.5px; color: #eef8ff; white-space: nowrap; }
.nb-fin-donut span { font-size: 6.2px; color: var(--nb-dim); }
.nb-expense-legend { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.nb-expense-row { display: grid; grid-template-columns: 6px minmax(0, 1fr) auto 24px; align-items: center; gap: 4px; font-size: 7.5px; color: #8aa8cc; }
.nb-expense-row i { width: 6px; height: 6px; border-radius: 2px; }
.nb-expense-row b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #dcecff; font-weight: 500; white-space: nowrap; }
.nb-expense-row small { text-align: right; font-size: 6.5px; color: var(--nb-dim); }
.nb-alloc-summary { display: flex; justify-content: space-between; gap: 6px; margin-top: 5px; padding-top: 4px; border-top: 1px dashed rgba(120, 170, 230, 0.12); font-size: 7px; color: var(--nb-dim); }
.nb-alloc-summary b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #dcecff; font-weight: 500; }
.nb-alloc-summary b.is-rose { color: #ff9bad; }
.nb-alloc-list { display: flex; flex-direction: column; gap: 2px; margin-top: 4px; }
.nb-alloc-row { display: flex; justify-content: space-between; gap: 5px; font-size: 7px; color: #8aa8cc; }
.nb-alloc-row span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nb-alloc-row b { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #dcecff; font-weight: 500; white-space: nowrap; }

.nb-tax-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; }
.nb-tax-grid > div { padding: 4px 5px; border-radius: 6px; background: rgba(255, 255, 255, 0.022); }
.nb-tax-grid span { display: block; font-size: 6.5px; color: var(--nb-dim); }
.nb-tax-grid b { display: block; margin-top: 1px; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8px; color: #eef8ff; font-weight: 500; white-space: nowrap; }
.nb-invoice-summary { display: flex; justify-content: space-between; gap: 6px; margin-top: 5px; font-size: 7px; color: var(--nb-dim); }
.nb-invoice-summary b { color: #dcecff; font-weight: 500; }
.nb-todo-line { margin-top: 3px; font-size: 7px; color: var(--nb-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-todo-line b { color: #ffd39b; font-weight: 500; }

.nb-flow-wrap { position: relative; }
.nb-flow-main { display: grid; grid-template-columns: minmax(0, 1fr) 330px; gap: 12px; height: 610px; min-height: 0; }
.nb-flow-panel { min-height: 0; overflow: hidden; }
.nb-flow-body { display: flex; min-height: 0; }
.nb-flow-board {
  flex: 1; display: grid; grid-template-columns: repeat(7, minmax(112px, 1fr)); gap: 8px;
  height: 100%; min-height: 0; overflow-x: auto; padding-bottom: 2px;
}
.nb-flow-col {
  display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 6px;
  border-radius: 10px; border: 1px solid rgba(90, 170, 255, 0.1); background: rgba(255, 255, 255, 0.018);
}
.nb-flow-col-head { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
.nb-flow-col-name { display: inline-flex; align-items: center; gap: 4px; font-size: 8.5px; color: #d5e7fa; letter-spacing: 0.04em; }
.nb-flow-col-name i { width: 5px; height: 5px; border-radius: 2px; background: var(--tone); box-shadow: 0 0 7px var(--tone); }
.nb-flow-col-count { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 11px; color: #eef8ff; }
.nb-flow-col-amount {
  margin: 3px 0 5px; padding-bottom: 4px; border-bottom: 1px solid rgba(90, 170, 255, 0.08);
  font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8px; color: var(--tone);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.nb-flow-col-body { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 5px; padding-right: 2px; }
.nb-flow-col-body::-webkit-scrollbar { width: 3px; }
.nb-flow-col-body::-webkit-scrollbar-thumb { background: rgba(90, 170, 255, 0.18); border-radius: 99px; }
.nb-flow-card {
  padding: 5px 6px; border-radius: 7px; border: 1px solid rgba(90, 170, 255, 0.09);
  background: rgba(5, 15, 34, 0.72);
}
.nb-flow-card.is-stuck { border-color: rgba(255, 95, 122, 0.32); background: rgba(255, 95, 122, 0.06); }
.nb-flow-card-top { display: flex; align-items: baseline; justify-content: space-between; gap: 4px; }
.nb-flow-name { min-width: 0; font-size: 8px; color: #d5e7fa; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-flow-amount { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 7px; color: #dcecff; white-space: nowrap; }
.nb-flow-card-meta { display: flex; justify-content: space-between; gap: 4px; margin-top: 2px; font-size: 6.5px; color: var(--nb-dim); }
.nb-flow-card.is-stuck .nb-flow-card-meta span:first-child { color: #ff9bad; }
.nb-flow-side { display: grid; grid-template-rows: 1fr 1fr; gap: 10px; min-height: 0; }
.nb-flow-stuck-list { display: flex; flex-direction: column; gap: 7px; }
.nb-flow-stuck-row { display: flex; align-items: flex-start; gap: 6px; cursor: pointer; }
.nb-flow-stuck-row:hover .nb-flow-stuck-name { color: var(--nb-cyan); }
.nb-flow-stuck-stage {
  flex: 0 0 auto; padding: 1px 4px; border-radius: 4px; background: rgba(255, 255, 255, 0.04);
  font-size: 7px; white-space: nowrap;
}
.nb-flow-stuck-main { flex: 1; min-width: 0; }
.nb-flow-stuck-name { font-size: 8.5px; color: #d5e7fa; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-flow-stuck-meta { margin-top: 1px; font-family: 'SFMono-Regular', Consolas, monospace; font-size: 6.5px; color: var(--nb-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-flow-stuck-days { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8px; color: #ff9bad; white-space: nowrap; }
.nb-flow-summary-list { display: flex; flex-direction: column; gap: 6px; }
.nb-flow-summary-row { display: grid; grid-template-columns: 50px 30px minmax(0, 1fr) 44px; align-items: center; gap: 5px; font-size: 7.5px; color: #8aa8cc; }
.nb-flow-summary-name { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.nb-flow-summary-name i { width: 5px; height: 5px; border-radius: 2px; }
.nb-flow-summary-count { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; color: #eef8ff; }
.nb-flow-summary-row b { text-align: right; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8px; color: #dcecff; font-weight: 500; white-space: nowrap; }
.nb-flow-summary-row small { text-align: right; font-size: 6.5px; color: var(--nb-dim); white-space: nowrap; }

.nb-sandbox-wrap { position: relative; }
.nb-sandbox-wrap .nb-hero-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
.nb-sandbox-main { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 12px; min-height: 590px; }
.nb-sandbox-panel { min-height: 0; }
.nb-sandbox-stage {
  position: relative; flex: 1; min-height: 0; margin: 0 10px 10px; border-radius: 12px; overflow: hidden;
  background: radial-gradient(60% 60% at 50% 50%, rgba(56, 225, 255, 0.06), transparent 70%);
}
.nb-sandbox-svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.nb-zone {
  position: absolute; width: 242px; padding: 8px 10px; border-radius: 10px;
  border: 1px solid rgba(90, 170, 255, 0.18); background: rgba(5, 15, 34, 0.9);
  box-shadow: 0 10px 30px -18px var(--tone);
}
.nb-zone.is-sales { left: 4%; top: 19%; }
.nb-zone.is-purchase { left: 4%; bottom: 9%; }
.nb-zone.is-production { left: 50%; top: 4%; transform: translateX(-50%); width: 264px; }
.nb-zone.is-inventory { right: 4%; bottom: 9%; }
.nb-zone.is-finance { right: 4%; top: 19%; }
.nb-zone-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.nb-zone-name { display: inline-flex; align-items: center; gap: 5px; font-size: 9px; color: #d5e7fa; letter-spacing: 0.06em; }
.nb-zone-name i { width: 6px; height: 6px; border-radius: 2px; background: var(--tone); box-shadow: 0 0 8px var(--tone); }
.nb-zone-value { margin-top: 5px; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 19px; font-weight: 650; color: #eef8ff; line-height: 1.1; }
.nb-zone-value small { margin-left: 4px; font-size: 7px; font-weight: 400; color: var(--nb-dim); }
.nb-zone-sub { margin-top: 3px; font-size: 7.5px; line-height: 1.5; color: #8aa8cc; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-zone-sub.is-danger { color: #ff9bad; }
.nb-zone-sub.is-warn { color: #ffd39b; }
.nb-zone-link { margin-left: 3px; color: var(--nb-cyan); cursor: pointer; }
.nb-sandbox-hub {
  position: absolute; left: 50%; top: 52%; transform: translate(-50%, -50%);
  width: 158px; height: 158px; border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center;
  border: 1px solid rgba(56, 225, 255, 0.3); background: radial-gradient(60% 60% at 50% 50%, rgba(56, 225, 255, 0.14), rgba(5, 15, 34, 0.9));
  box-shadow: 0 0 40px -10px rgba(56, 225, 255, 0.45);
}
.nb-sandbox-hub span { font-size: 9px; color: var(--nb-dim); letter-spacing: 0.12em; }
.nb-sandbox-hub b { margin-top: 2px; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 24px; font-weight: 700; color: #eef8ff; line-height: 1; }
.nb-sandbox-hub em { margin-top: 5px; font-style: normal; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 7px; color: #ffd39b; white-space: nowrap; }

.nb-sandbox-side { display: grid; grid-template-rows: 1.25fr 0.8fr 0.95fr; gap: 10px; min-height: 0; }
.nb-hot-list { display: flex; flex-direction: column; gap: 5px; }
.nb-hot-row { display: flex; align-items: center; gap: 6px; }
.nb-hot-dot { width: 6px; height: 6px; border-radius: 50%; background: #3f5d80; flex: 0 0 auto; }
.nb-hot-dot.is-danger { background: #ff5f7a; box-shadow: 0 0 8px rgba(255, 95, 122, 0.7); }
.nb-hot-dot.is-warn { background: #ffb454; box-shadow: 0 0 8px rgba(255, 180, 84, 0.6); }
.nb-hot-main { flex: 1; min-width: 0; }
.nb-hot-title { font-size: 8.5px; color: #d5e7fa; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-hot-meta { margin-top: 1px; font-size: 7px; color: var(--nb-dim); }
.nb-hot-value { font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8px; color: #dcecff; white-space: nowrap; }

.nb-pulse-list { display: flex; flex-direction: column; gap: 6px; }
.nb-pulse-row { display: grid; grid-template-columns: 30px minmax(0, 1fr) 52px; align-items: center; gap: 6px; font-size: 8px; color: #8aa8cc; }
.nb-pulse-bar { height: 6px; border-radius: 99px; background: rgba(120, 170, 230, 0.1); overflow: hidden; }
.nb-pulse-bar i { display: block; height: 100%; border-radius: inherit; background: var(--tone); }
.nb-pulse-row b { text-align: right; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 8px; color: #dcecff; font-weight: 500; white-space: nowrap; }

.nb-chain-list { display: flex; flex-direction: column; gap: 7px; }
.nb-chain-line { display: flex; align-items: center; gap: 4px; font-size: 7.5px; color: #8aa8cc; flex-wrap: wrap; }
.nb-chain-label { width: 28px; flex: 0 0 auto; color: var(--nb-dim); }
.nb-chain-step { padding: 2px 5px; border-radius: 4px; background: rgba(255, 255, 255, 0.035); color: #dcecff; white-space: nowrap; }
.nb-chain-step.is-warn { background: rgba(255, 95, 122, 0.09); color: #ff9bad; }
.nb-chain-arrow { color: #3f5d80; }

.nb-result-band {
  display: grid; grid-template-columns: 118px repeat(6, minmax(0, 1fr)); margin-top: 12px;
  border-radius: 12px; border: 1px solid rgba(90, 170, 255, 0.14); background: rgba(6, 15, 35, 0.72); overflow: hidden;
}
.nb-result-title { display: flex; flex-direction: column; justify-content: center; gap: 2px; padding: 9px 12px; background: rgba(56, 225, 255, 0.045); }
.nb-result-title b { font-size: 10px; color: #eef8ff; }
.nb-result-title span { font-size: 7px; color: var(--nb-dim); }
.nb-result-cell {
  appearance: none; border: 0; border-left: 1px solid rgba(90, 170, 255, 0.1); background: transparent;
  padding: 8px 10px; text-align: left; cursor: pointer; color: #dcecff; transition: background 0.2s ease;
}
.nb-result-cell:hover { background: rgba(56, 225, 255, 0.05); }
.nb-rc-label { display: block; font-size: 7.5px; color: var(--nb-dim); }
.nb-rc-value { display: block; margin-top: 2px; font-family: 'Bahnschrift', 'DIN Alternate', sans-serif; font-size: 15px; font-weight: 600; color: #eef8ff; white-space: nowrap; }
.nb-rc-foot { display: block; margin-top: 1px; font-size: 6.8px; color: var(--nb-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nb-result-cell.is-cyan .nb-rc-value { color: #7fe9ff; }
.nb-result-cell.is-amber .nb-rc-value { color: #ffd39b; }
.nb-result-cell.is-violet .nb-rc-value { color: #c4b5fd; }
.nb-result-cell.is-mint .nb-rc-value { color: #8ff5d2; }
.nb-result-cell.is-rose .nb-rc-value { color: #ff9bad; }
.nb-result-cell.is-dim .nb-rc-value { color: #8aa8cc; }

.nb-drawer-sub { margin-bottom: 10px; font-size: 10px; color: #8aa8cc; }
.nb-drawer-table { width: 100%; }
.nb-drawer-total {
  margin-top: 12px; padding: 8px 10px; border-radius: 8px; border: 1px solid rgba(56, 225, 255, 0.16);
  background: rgba(56, 225, 255, 0.045); font-family: 'Bahnschrift', 'DIN Alternate', sans-serif;
  font-size: 13px; color: #eef8ff; text-align: right;
}
:global(.nb-sandbox-drawer .el-drawer) { background: #071327; }
:global(.nb-sandbox-drawer .el-drawer__header) { margin-bottom: 0; color: #eef8ff; }
:global(.nb-sandbox-drawer .el-drawer__body) { color: #dcecff; }
:global(.nb-sandbox-drawer .el-table) {
  --el-table-bg-color: transparent;
  --el-table-tr-bg-color: transparent;
  --el-table-header-bg-color: rgba(56, 225, 255, 0.06);
  --el-table-row-hover-bg-color: rgba(56, 225, 255, 0.05);
  --el-table-text-color: #dcecff;
  --el-table-header-text-color: #8aa8cc;
  --el-table-border-color: rgba(90, 170, 255, 0.12);
  background: transparent;
}

@media (max-width: 1500px) {
  .nb-finance-wrap .nb-hero-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .nb-finance-main { grid-template-columns: minmax(0, 1fr) 330px; }
  .nb-finance-left-bottom { grid-template-columns: 1fr 1fr; }
  .nb-finance-left-bottom > .nb-panel:last-child { grid-column: span 2; }
  .nb-sandbox-main { grid-template-columns: minmax(0, 1fr) 320px; }
  .nb-flow-main { grid-template-columns: minmax(0, 1fr) 300px; }
  .nb-flow-board { grid-template-columns: repeat(7, minmax(100px, 1fr)); }
  .nb-sandbox-wrap .nb-hero-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .nb-zone { width: 220px; }
  .nb-zone.is-production { width: 238px; }
  .nb-result-band { grid-template-columns: 110px repeat(3, minmax(0, 1fr)); }
}

@media (max-width: 1500px) {
  .nb-hero-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); }
  .nb-prod-bottom { grid-template-columns: 5fr 3fr 3fr 3fr; }
}
@media (max-width: 1200px) {
  .nb-hero-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .nb-prod-main { grid-template-columns: 1fr; }
  .nb-prod-bottom { grid-template-columns: 1fr 1fr; height: auto; }
  .nb-finance-main { grid-template-columns: 1fr; }
  .nb-finance-left-bottom { grid-template-columns: 1fr; }
  .nb-finance-left-bottom > .nb-panel:last-child { grid-column: auto; }
  .nb-finance-right { grid-template-rows: none; grid-auto-rows: minmax(140px, auto); }
  .nb-sandbox-main { grid-template-columns: 1fr; }
  .nb-sandbox-side { grid-template-rows: none; grid-auto-rows: minmax(150px, auto); }
  .nb-flow-main { grid-template-columns: 1fr; height: auto; }
  .nb-flow-side { grid-template-rows: none; grid-auto-rows: minmax(160px, auto); }
  .nb-flow-board { grid-template-columns: repeat(7, minmax(112px, 1fr)); }
  .nb-result-band { grid-template-columns: 100px repeat(2, minmax(0, 1fr)); }
}
</style>
