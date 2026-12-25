// ====================================================================
// 登录态单一判定（2026-12-26）
// 三种阶段只由 token 本身决定：
//   anonymous — 无 token：只能访问匿名页（/login、/403、/404）
//   account   — 登录令牌但无 tenantId claim（/auth/login 发放）：只能去选公司（/tenant-select）
//   tenant    — 已选公司，令牌带 tenantId（/tenant/select 换发）：可访问全部业务页面
// 路由守卫、请求层、登录/选公司页统一调用本文件，禁止各自再拼 localStorage 判断。
// ====================================================================

export const SESSION_KEYS = [
  'token', 'username', 'realName', 'userId', 'permissions', 'roles',
  'menuIds', 'menuRoutePaths', 'userInfo', 'tenantId', 'tenantName', 'tenantCode',
  'tenantVersion', 'tenantSwitchBack', 'pendingTenants', 'isAdmin'
]

/** 读取 JWT 载荷（只解码不验签，仅用于判断 token 阶段，不用于安全校验） */
export function readTokenPayload(token) {
  try {
    if (!token || typeof token !== 'string') return null
    const part = token.split('.')[1]
    if (!part) return null
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const json = decodeURIComponent(Array.prototype.map.call(atob(padded), c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join(''))
    return JSON.parse(json)
  } catch (_) {
    return null
  }
}

export function tokenHasTenant(token) {
  const p = readTokenPayload(token)
  return !!(p && p.tenantId != null && p.tenantId !== '')
}

/** 当前登录态阶段：'anonymous' | 'account' | 'tenant' */
export function authPhase() {
  const token = localStorage.getItem('token')
  if (!token) return 'anonymous'
  return tokenHasTenant(token) ? 'tenant' : 'account'
}

export function readPendingTenants() {
  try {
    const arr = JSON.parse(localStorage.getItem('pendingTenants') || '[]')
    return Array.isArray(arr) ? arr : []
  } catch (_) {
    return []
  }
}

/** 清掉全部登录/公司会话缓存（不清“记住账号”里的用户名） */
export function clearSessionStorage() {
  for (const key of SESSION_KEYS) {
    try { localStorage.removeItem(key) } catch (_) {}
  }
}

// 单次跳转标记：同一时刻多个认证失败只处理一次，跳转由页面重载自然复位
let authRedirecting = false
export function beginAuthRedirect() {
  if (authRedirecting) return false
  authRedirecting = true
  window.__erpAuthRedirecting = true
  return true
}
export function isAuthRedirecting() {
  return authRedirecting
}
