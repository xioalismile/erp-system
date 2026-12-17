// ====================================================================
// 引用数据短缓存（模块级）
//
// 解决的问题：全站 80+ 页面各自在打开时全量拉基础资料（物料/单位/员工/仓库/币种/
// 客户/供应商/BOM）与自定义字段定义；同一会话内短时间内反复打开页面会重复请求，
// 并发打开同类页也会重复发同一请求。这里提供统一入口：命中缓存直接返回，
// 同一 key 的并发请求合并为一次（in-flight 去重）。
//
// 行为边界（保持页面原有「打开/切回看到最新数据」的语义）：
//   1) 任意写请求成功 → clearReferenceCache()（request.js 响应拦截统一处理）
//   2) 登出 / 登录 / 切换公司 → clearReferenceCache()（sessionCacheReset.js）
//   3) 编辑页切回标签页触发 useBaseDataRefresh → 清缓存后再重拉（与改造前一致）
//   4) 未命中上述失效时，同一份数据最多复用 TTL_MS（默认 30 秒），到期自动重新请求
// ====================================================================

const TTL_MS = 30 * 1000

/** key -> { value, expireAt } */
const cache = new Map()
/** key -> Promise（并发去重） */
const inflight = new Map()
/** 失效代次：请求发出后若发生过失效，返回时不再写入缓存（避免把旧数据又缓存起来） */
let epoch = 0

/**
 * 带缓存与并发去重地执行一个只读请求
 * @param {string} key 缓存键（同一资源同一参数必须一致）
 * @param {Function} fetcher 返回 Promise 的取数函数
 * @param {number} [ttl] 自定义有效期（毫秒）
 */
export function cachedRequest(key, fetcher, ttl = TTL_MS) {
  const hit = cache.get(key)
  if (hit && Date.now() < hit.expireAt) return Promise.resolve(hit.value)
  if (inflight.has(key)) return inflight.get(key)

  const startEpoch = epoch
  const promise = Promise.resolve()
    .then(fetcher)
    .then(value => {
      if (startEpoch === epoch) {
        cache.set(key, { value, expireAt: Date.now() + ttl })
      }
      return value
    })
    .finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key)
    })
  inflight.set(key, promise)
  return promise
}

/**
 * 清空引用数据缓存（写请求成功 / 登录状态或公司切换 / 编辑页切回刷新前调用）
 */
export function clearReferenceCache() {
  cache.clear()
  inflight.clear()
  epoch++
}

/** 当前缓存条目数（仅测试/诊断用） */
export function referenceCacheSize() {
  return cache.size
}
