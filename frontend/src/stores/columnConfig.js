// ====================================================================
// 列设置 Store - 管理各页面表格列的显隐、顺序、固定方式、列宽
// 配置持久化到 localStorage，按 pageKey 维度存储
// 结构: { [pageKey]: { columns: { [prop]: { visible, fixed, order, width } } } }
// version: 全局版本号，每次 setPageConfig/batchUpdateOrder 等写入操作自增
//          业务页面通过 isColumnVisible getter 读取 version 触发响应式依赖收集
//          从而在保存配置后表格立即重新渲染
//
// 多页签/多窗口安全（2026-12-28）：
//   以前每个页签都在内存里持有一份 config 快照，写盘时整份覆盖 localStorage。
//   旧页签做任意一次 persist（拖列宽、保存别的页的列设置、切视图模式…）都会把
//   别的页签刚保存的顺序/列宽覆盖回旧值 → 表现为「调好的列顺序/列宽自动恢复默认」。
//   现在：① 每次写操作先读最新存储，只改目标 pageKey 再整份落盘；
//        ② 监听 storage 事件，别的页签写入后本页签内存同步更新，不会再用旧快照回写。
// ====================================================================
import { defineStore } from 'pinia'
import { scopedGetJSON, scopedSetJSON, scopedGet, scopedSet, scopedKey } from '@/utils/userScopedStorage'

// 存储基名；真实 key = `columnConfig::v1::u<用户>@t<公司>`（见 utils/userScopedStorage.js）
const STORAGE_KEY = 'columnConfig'

// 2026-12-30：14 个单据明细页新增数量/发票列已移到原业务列末尾。
// 老用户之前打开列设置保存过旧 order 时，本地保存顺序会覆盖新默认顺序；这里按用户+公司做一次性迁移，
// 只清掉这些明细页保存的 order（保留显隐/固定/列宽），让新默认顺序生效。
const DETAIL_COLUMN_LAYOUT_VERSION_KEY = 'detailColumnLayoutOrderVersion'
const DETAIL_COLUMN_LAYOUT_VERSION = '2'
const DETAIL_COLUMN_PAGE_KEYS = [
  'WorkOrderEdit_products', 'WorkOrderEdit_materials',
  'PurchaseContractEdit_items', 'PurchaseInboundEdit_items', 'PurchaseOrderEdit_items',
  'PurchaseRequestEdit_items', 'PurchaseReturnEdit_items',
  'SaleContractEdit_items', 'SaleDeliveryEdit_items', 'SaleOrderEdit_items',
  'SaleQuoteEdit_items', 'SaleReturnEdit_items',
  'SampleEdit_items', 'SubcontractOrderEdit_items', 'SubcontractPickEdit_items'
]

function migrateDetailColumnOrders(cfg) {
  const currentVersion = Number(scopedGet(DETAIL_COLUMN_LAYOUT_VERSION_KEY, '0')) || 0
  if (currentVersion >= Number(DETAIL_COLUMN_LAYOUT_VERSION)) return cfg
  let changed = false
  DETAIL_COLUMN_PAGE_KEYS.forEach(pageKey => {
    const columns = cfg[pageKey]?.columns
    if (!columns || typeof columns !== 'object') return
    Object.keys(columns).forEach(prop => {
      const item = columns[prop]
      if (item && typeof item === 'object' && Object.prototype.hasOwnProperty.call(item, 'order')) {
        delete item.order
        changed = true
      }
    })
  })
  scopedSet(DETAIL_COLUMN_LAYOUT_VERSION_KEY, DETAIL_COLUMN_LAYOUT_VERSION)
  if (changed) scopedSetJSON(STORAGE_KEY, cfg)
  return cfg
}

function loadFromStorage() {
  // 按「用户 + 公司」隔离读取：同一台电脑换用户 / 多租户切公司后，不得继承别人的列设置
  return migrateDetailColumnOrders(normalizeConfig(scopedGetJSON(STORAGE_KEY, {})))
}

function normalizeConfig(cfg) {
  return (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) ? cfg : {}
}

function parseStoredConfig(raw) {
  if (!raw) return {}
  try {
    return normalizeConfig(JSON.parse(raw))
  } catch (_) {
    return {}
  }
}

/** 跨页签同步只绑定一次（每个窗口一个监听器） */
let crossTabBound = false
function bindCrossTabSync(store) {
  if (crossTabBound || typeof window === 'undefined') return
  crossTabBound = true
  window.addEventListener('storage', (e) => {
    if (!e || e.key !== scopedKey(STORAGE_KEY)) return
    store.applyExternalConfig(parseStoredConfig(e.newValue))
  })
}

/**
 * 全站默认视图（2026-10-18）：按「公司」本地缓存一份上次成功装载的服务端值，
 * 让列表页刷新时**首屏就按上次的默认视图渲染**（此前要等异步接口回来才切换，
 * 网络稍慢/接口失败时用户看到的就是「刷新后又回到汇总」）。
 * 只缓存默认值，个人逐页的显式选择仍优先（存储在各页页记录里）。
 */
const GLOBAL_VIEW_KEY = 'listDefaultView'
function loadGlobalDefaultView() {
  return scopedGet(GLOBAL_VIEW_KEY, '', false) === 'detail' ? 'detail' : 'summary'
}

export const useColumnConfigStore = defineStore('columnConfig', {
  state: () => ({
    // { [pageKey]: { columns: { [prop]: { visible, fixed, order, width } } } }
    config: normalizeConfig(loadFromStorage()),
    // 全局版本号：每次配置变更自增，用于触发 getter 响应式更新
    version: 0,
    // 全站默认视图（2026-10-14 双视图二期）：设置中心 → 系统参数 → 基础设置「列表默认视图」。
    // 只作"个人从未切换过的页面"的默认值；2026-10-18 起按公司缓存上次服务端值，
    // 刷新后首屏即按该值渲染，不再先汇总再异步切换（原实现网络慢时会看到回落到汇总）。
    globalDefaultView: loadGlobalDefaultView()
  }),
  getters: {
    // 获取某页面的列配置对象 { [prop]: { visible, fixed, order, width } }
    // 未配置时返回空对象（调用方应使用默认值兜底）
    getPageConfig: (state) => (pageKey) => {
      // 访问 version 触发响应式依赖收集，保证保存后 getter 重新计算
      void state.version
      if (!pageKey) return {}
      const pageCfg = state.config[pageKey]
      return pageCfg?.columns || {}
    },
    // 判断某页面某列是否可见（未配置默认可见）
    isColumnVisible: (state) => (pageKey, prop) => {
      // 访问 version 触发响应式依赖收集
      void state.version
      const pageCfg = state.config[pageKey]
      if (!pageCfg?.columns) return true
      const colCfg = pageCfg.columns[prop]
      return colCfg?.visible !== false
    },
    // 获取某列的固定方式（未配置返回 null，由调用方使用默认值）
    getColumnFixed: (state) => (pageKey, prop) => {
      void state.version
      const pageCfg = state.config[pageKey]
      if (!pageCfg?.columns) return null
      const colCfg = pageCfg.columns[prop]
      return colCfg?.fixed ?? null
    },
    // 视图模式（2026-10-12；2026-10-14 三级回退）：
    // 个人在该页切换过 → 个人选择；从未切换过 → 全站默认视图（设置中心「列表默认视图」）；
    // 全站默认也未装载 → 'summary'（汇总，与升级前完全一致）
    getViewMode: (state) => (pageKey) => {
      void state.version
      const own = state.config[pageKey]?.viewMode
      if (own === 'detail' || own === 'summary') return own
      return state.globalDefaultView === 'detail' ? 'detail' : 'summary'
    }
  },
  actions: {
    // 触发响应式更新（内部调用）
    _bumpVersion() {
      this.version++
    },
    /** 绑定跨页签同步（main.js 启动时调用一次） */
    initCrossTabSync() {
      bindCrossTabSync(this)
    },
    /** 别的页签写入后由 storage 事件调用：同步内存并通知界面刷新 */
    applyExternalConfig(cfg) {
      this.config = normalizeConfig(cfg)
      this._bumpVersion()
    },
    /** 写操作前先取存储里的最新整份配置，避免拿本页签旧快照覆盖别的页签的修改 */
    _loadLatest() {
      return normalizeConfig(loadFromStorage())
    },
    /** 写回内存并落盘（_loadLatest 之后调用） */
    _commit(latest, bumpVersion = true) {
      this.config = normalizeConfig(latest)
      if (bumpVersion) this._bumpVersion()
      this.persist()
    },
    // 设置某页面完整的列配置
    // columnsCfg: { [prop]: { visible, fixed, order } }
    //
    // ⚠ 列宽（width）由用户拖拽表头单独维护，**不经过本方法**：保存列设置时必须把已保存的列宽带过来，
    // 否则用户在列设置里点一次「保存」就会把辛苦拖好的列宽冲掉（2026-09-22 新增列宽持久化时特意处理）。
    setPageConfig(pageKey, columnsCfg) {
      if (!pageKey) return
      const latest = this._loadLatest()
      const prev = latest[pageKey]?.columns || {}
      const merged = {}
      Object.keys(columnsCfg || {}).forEach(prop => {
        merged[prop] = { ...columnsCfg[prop] }
        if (prev[prop] && prev[prop].width !== undefined) merged[prop].width = prev[prop].width
      })
      // 视图模式（2026-10-12 列表页明细模式）：与列配置同存一条记录，保存列设置时不能把它冲掉
      latest[pageKey] = { columns: merged, viewMode: latest[pageKey]?.viewMode }
      this._commit(latest)
    },
    // 视图模式（2026-10-12）：'summary' 汇总（默认，= 改版前列表） / 'detail' 明细（一行一条明细）
    // 与列设置同走「用户+公司」隔离存储；两种模式各存一套列配置（明细列存 pageKey::detail 下）
    setViewMode(pageKey, mode) {
      if (!pageKey) return
      const latest = this._loadLatest()
      const normalized = mode === 'detail' ? 'detail' : 'summary'
      if (!latest[pageKey]) latest[pageKey] = { columns: {} }
      if (!latest[pageKey].columns) latest[pageKey].columns = {}
      latest[pageKey].viewMode = normalized
      this._commit(latest)
    },
    // 全站默认视图（2026-10-14 双视图二期）：设置中心「列表默认视图」装载后写入。
    // 2026-10-18：同时按「公司」缓存到本地 —— 刷新后首屏直接使用该值（不必等接口），
    // 服务端值仍为真相：每次进入列表页会重新拉取并覆盖缓存。
    setGlobalDefaultView(mode) {
      const normalized = mode === 'detail' ? 'detail' : 'summary'
      scopedSet(GLOBAL_VIEW_KEY, normalized, false)
      if (this.globalDefaultView === normalized) return
      this.globalDefaultView = normalized
      this._bumpVersion()
    },
    // 设置单列宽度（用户拖拽表头边界后调用；width 传 null 表示清除该列的宽度记忆）
    //
    // ⚠ 这里**故意不 bumpVersion**（与其它写操作不同）：
    //   各表格容器都把 configVersion 绑在 el-table 的 :key 上（列显隐/顺序变化时强制重建表格）。
    //   若列宽也自增版本号，用户每拖一下表头就会触发一次表格重建 → 刚拖好的宽度当场被抹回默认
    //   （2026-09-22 实测：拖完宽度不变，刷新后才生效）。列宽由 el-table 自身布局维护，
    //   不需要 Vue 侧重渲染；列定义里会合并已保存宽度（useColumnSetting/useColumnConfig），
    //   重建后自动按记忆宽度渲染。
    setColumnWidth(pageKey, prop, width) {
      if (!pageKey || !prop) return
      const latest = this._loadLatest()
      if (!latest[pageKey]) latest[pageKey] = { columns: {} }
      if (!latest[pageKey].columns) latest[pageKey].columns = {}
      if (!latest[pageKey].columns[prop]) latest[pageKey].columns[prop] = {}
      if (width === null || width === undefined) delete latest[pageKey].columns[prop].width
      else latest[pageKey].columns[prop].width = width
      this._commit(latest, false)
    },
    // 清除某页面全部列宽记忆（列设置里的「恢复默认列宽」）
    resetColumnWidths(pageKey) {
      if (!pageKey) return
      const latest = this._loadLatest()
      const cols = latest[pageKey]?.columns
      if (!cols) return
      Object.keys(cols).forEach(prop => { delete cols[prop].width })
      this._commit(latest)
    },
    // 设置单列显隐
    setColumnVisible(pageKey, prop, visible) {
      if (!pageKey || !prop) return
      const latest = this._loadLatest()
      if (!latest[pageKey]) latest[pageKey] = { columns: {} }
      if (!latest[pageKey].columns) latest[pageKey].columns = {}
      if (!latest[pageKey].columns[prop]) latest[pageKey].columns[prop] = {}
      latest[pageKey].columns[prop].visible = visible
      this._commit(latest)
    },
    // 设置单列固定方式（false | 'left' | 'right'）
    setColumnFixed(pageKey, prop, fixed) {
      if (!pageKey || !prop) return
      const latest = this._loadLatest()
      if (!latest[pageKey]) latest[pageKey] = { columns: {} }
      if (!latest[pageKey].columns) latest[pageKey].columns = {}
      if (!latest[pageKey].columns[prop]) latest[pageKey].columns[prop] = {}
      latest[pageKey].columns[prop].fixed = fixed
      this._commit(latest)
    },
    // 设置单列顺序
    setColumnOrder(pageKey, prop, order) {
      if (!pageKey || !prop) return
      const latest = this._loadLatest()
      if (!latest[pageKey]) latest[pageKey] = { columns: {} }
      if (!latest[pageKey].columns) latest[pageKey].columns = {}
      if (!latest[pageKey].columns[prop]) latest[pageKey].columns[prop] = {}
      latest[pageKey].columns[prop].order = order
      this._commit(latest)
    },
    // 批量更新列顺序（拖拽完成后调用）
    // orderedProps: ['orderNo', 'orderDate', ...] 按新顺序排列的 prop 数组
    batchUpdateOrder(pageKey, orderedProps) {
      if (!pageKey || !Array.isArray(orderedProps)) return
      const latest = this._loadLatest()
      if (!latest[pageKey]) latest[pageKey] = { columns: {} }
      if (!latest[pageKey].columns) latest[pageKey].columns = {}
      orderedProps.forEach((prop, idx) => {
        if (!latest[pageKey].columns[prop]) latest[pageKey].columns[prop] = {}
        latest[pageKey].columns[prop].order = idx
      })
      this._commit(latest)
    },
    // 重置某页面为默认配置
    resetPage(pageKey) {
      if (!pageKey) return
      const latest = this._loadLatest()
      delete latest[pageKey]
      this._commit(latest)
    },
    // 重置全部配置
    resetAll() {
      this._commit({})
    },
    persist() {
      scopedSetJSON(STORAGE_KEY, this.config)
    },
    /**
     * 身份/公司变化时，按新作用域把配置重新装载进内存（登出 → 空；换用户/换公司 → 对方自己的那份）。
     * 必须做：store 是进程内单例，只换存储 key 而不改内存，页面上仍是上一个用户的值。
     * 由 utils/sessionCacheReset.js 在登出/登录/切公司时统一调用。
     */
    reloadForScope() {
      this.config = normalizeConfig(loadFromStorage())
      // 全站默认视图按「公司」缓存：切公司后必须先回到新公司的缓存值，
      // 再等列表页从后端装载（否则会短暂沿用上一家公司/上一个默认值）
      this.globalDefaultView = loadGlobalDefaultView()
      this._bumpVersion()
    }
  }
})
