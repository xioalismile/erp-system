// ====================================================================
// 通用API请求封装 - 所有模块共用
// 统一baseURL、Token注入、错误处理、Result<T>解包
// ====================================================================
import axios from 'axios'
import { ElMessage, ElNotification } from 'element-plus'
import { tt, lang } from '@/i18n'
import { useTagsViewStore } from '@/stores/tagsView'
import { isAddPagePath } from '@/utils/addPage'
import { clearReferenceCache } from '@/utils/referenceCache'
import { readPendingTenants, clearSessionStorage, beginAuthRedirect } from '@/utils/authState'

/**
 * 写请求成功 → 新增页内容已落库，清除其"未保存内容"标记
 * （标记由 MainLayout 监听用户输入时写入，供路由守卫在"二次点新增"时决定是否弹确认框）
 */
function clearAddPageDirty(res) {
  try {
    const method = (res.config && res.config.method ? res.config.method : '').toLowerCase()
    if (method !== 'post' && method !== 'put' && method !== 'patch' && method !== 'delete') return
    const path = window.location.pathname + window.location.search
    if (!isAddPagePath(path)) return
    useTagsViewStore().clearDirty(path)
  } catch (_) { /* 非关键路径：清标记失败不影响请求结果 */ }
}

/**
 * 后端「预警提示」统一展示：设置中心把超出来源单数量的预警放在响应头 X-Erp-Warning，
 * 前端在这里转为可见提示（不阻断已成功的保存/提交结果）。
 */
function showResponseWarnings(res) {
  try {
    // 页面已在提交前弹过确认框时，业务方传 showWarnings:false，避免再弹一次重复通知
    if (res && res.config && res.config.showWarnings === false) return
    const raw = res && res.headers ? res.headers['x-erp-warning'] : ''
    if (!raw) return
    const message = decodeURIComponent(String(raw))
    if (!message) return
    ElNotification({
      title: tt('预警提示'),
      message: tt(message),
      type: 'warning',
      duration: 8000,
      showClose: true
    })
  } catch (_) { /* 预警展示失败不影响请求结果 */ }
}

const request = axios.create({
  baseURL: '/api',
  timeout: 30000
})

// 请求拦截：自动加Token
request.interceptors.request.use(config => {
  const token = localStorage.getItem('token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  // 后端动态文案（Result.message/异常/预警/导出表头）按当前界面语言输出
  config.headers['X-Lang'] = lang.value || 'zh-CN'
  return config
})

// ===== 用户可见错误文案归一化（2026-12-25） =====
// 原则：技术细节（HTTP 状态码 / 异常类 / SQL / 英文原始报错 / 接口地址）只进日志与控制台，
//       界面只给业务用户能看懂、能行动的话；业务校验文案保留；同一错误不再弹两次。
const USER_ERROR_TEXT = {
  default: '操作未成功，请稍后重试；如仍失败请联系管理员',
  forbidden: '您没有权限查看',
  forbiddenOp: '您没有权限操作',
  notFound: '请求的数据不存在或已被删除',
  busy: '系统繁忙，操作未成功，请稍后重试；如仍失败请联系管理员',
  network: '网络连接异常，请检查网络后重试',
  timeout: '请求超时，请稍后重试',
  expired: '登录已过期，请重新登录'
}
const TECH_MARKERS = [
  'java.', 'javax.', 'jakarta.', 'org.springframework', 'org.postgresql', 'com.erp.',
  'SQLException', 'PSQLException', 'DataIntegrityViolationException', 'Exception:', 'ERROR:', 'Detail:',
  'BadSqlGrammar', 'PreparedStatementCallback', 'syntax error', 'duplicate key', 'null value',
  'violates ', 'column "', 'relation "', 'Request failed with status code', 'Network Error',
  'timeout of', 'ECONN', 'Cannot ', 'Failed to ', '错误:', '关系 "', '字段 "', '违反', '语法错误',
  '无数据权限', '授权范围', '缺少租户上下文'
]
function isCjkText(s) {
  return /[\u4e00-\u9fff]/.test(String(s || ''))
}

/** 把后端/底层错误消息清洗为面向用户的文案；无法得到业务可读前缀时用对应场景兜底 */
function cleanErrorMessage(msg, fallbackKey = 'default') {
  const fallback = tt(USER_ERROR_TEXT[fallbackKey] || USER_ERROR_TEXT.default)
  if (msg == null || msg === '') return fallback
  let s = String(msg).trim()
  s = s.replace(/\[[A-Z][A-Za-z0-9_$.]{1,40}\]/g, '').trim()
  // 中文前缀 + 英文尾巴（如 "触发采集失败: Connection refused"）：只保留中文前缀
  for (let i = s.length - 1; i >= 0; i--) {
    const c = s[i]
    if (c === ':' || c === '：') {
      const tail = s.slice(i + 1).trim()
      const head = s.slice(0, i).trim()
      if (head.length >= 2 && isCjkText(head) && !isCjkText(tail) && /^[A-Za-z][A-Za-z0-9 _.,'()/-]{2,}$/.test(tail)) {
        s = head
      }
      break
    }
  }
  let cut = -1
  for (const m of TECH_MARKERS) {
    const i = s.indexOf(m)
    if (i >= 0 && (cut < 0 || i < cut)) cut = i
  }
  if (cut >= 0) {
    const head = s.slice(0, cut).replace(/[（(：:;；,，\-\s]+$/g, '').trim()
    if (head.length >= 2 && isCjkText(head)) return tt(head + '，请稍后重试')
    return fallback
  }
  if (!isCjkText(s)) return fallback
  if (s.length > 120) s = s.slice(0, 120) + '...'
  return tt(s)
}

/** 统一抛出对象：e.message 永远是给用户看的中文，原始信息只在 rawMessage/控制台 */
function makeApiError(message, meta = {}) {
  const e = new Error(message || tt(USER_ERROR_TEXT.default))
  e.__apiError = true
  if (meta.status != null) e.status = meta.status
  if (meta.code != null) e.code = meta.code
  if (meta.raw != null) e.rawMessage = meta.raw
  // silent：拦截器已统一提示或已触发跳转的错误，不再让全局兜底重复弹窗
  if (meta.silent) e.silent = true
  return e
}

// 响应拦截：统一处理Result<T>和错误码
// 策略：GET请求不弹窗（空系统无数据是正常场景），POST/PUT/DELETE正常弹窗
request.interceptors.response.use(
  res => {
    const data = res.data
    // Blob响应：检查是否为后端返回的JSON错误
    if (data instanceof Blob && data.type.includes('application/json')) {
      return data.text().then(text => {
        try {
          const json = JSON.parse(text)
          return Promise.reject(makeApiError(cleanErrorMessage(json.message), { raw: json.message }))
        } catch {
          return data
        }
      })
    }
    // 后端统一返回 { code, message, data }
    if (data && typeof data === 'object' && 'code' in data) {
      if (data.code === 200) {
        clearAddPageDirty(res)
        showResponseWarnings(res)
        // 写请求成功 → 引用数据（物料/单位/客户/自定义字段定义等）短缓存全部失效，下次读取拿到最新数据
        const reqMethod = (res.config?.method || '').toLowerCase()
        if (reqMethod && reqMethod !== 'get') clearReferenceCache()
        // 2026-11-19 弹窗即时提醒：提交/审批类接口成功后立即广播铃铛刷新，
        // 弹窗 1~2 秒内出现（不再等 30 秒轮询），也杜绝"提交不弹、通过后才弹"的时序错乱
        const m = res.config?.method?.toLowerCase()
        if ((m === 'post' || m === 'put') && /\/(submit|approve|reject|reverse-approve|batch-approve|cancel)(\?|$)/.test(res.config?.url || '')) {
          try { window.dispatchEvent(new CustomEvent('erp:notification-refresh')) } catch (e) { /* 忽略 */ }
        }
        return data.data
      }
      // 统一交给调用方 catch 或全局未处理兜底弹一次：这里只抛已清洗的用户文案，避免同一错误弹两次
      return Promise.reject(makeApiError(cleanErrorMessage(data.message), { code: data.code, raw: data.message }))
    }
    return data
  },
  err => {
    const status = err.response?.status
    const rawMsg = err.response?.data?.message || err.response?.data?.error
    // 技术细节只进控制台，便于开发排查；界面不显示
    if (import.meta.env.DEV) {
      console.warn(`[API ${status || 'ERR'}] ${err.config?.method || ''} ${err.config?.url || ''} - ${rawMsg || err.message}`)
    }
    if (status === 401) {
      // 旧请求晚到的 401 不能清掉用户刚切换或重新登录后的会话。
      const current = localStorage.getItem('token')
      const sent = err.config?.headers?.Authorization ?? err.config?.headers?.authorization
      if (sent && sent !== 'Bearer ' + current) {
        return Promise.reject(makeApiError(tt(USER_ERROR_TEXT.expired), { status, raw: rawMsg || err.message, silent: true }))
      }
      if (current && sent) {
        try { sessionStorage.setItem('erp.loginExpired', '1') } catch (_) {}
      }
      clearSessionStorage()
      if (window.location.pathname !== '/login' && beginAuthRedirect()) {
        window.location.replace('/login')
      }
      return Promise.reject(makeApiError(tt(USER_ERROR_TEXT.expired), { status, raw: rawMsg || err.message, silent: true }))
    } else if (status === 403) {
      const text = rawMsg ? String(rawMsg) : ''
      const reason = err.response?.data?.reason || ''
      // 未选公司（账号令牌还没有公司上下文）：这是认证状态问题，不是业务无权限，只跳转一次、不弹窗
      if (reason === 'TENANT_REQUIRED' || (!reason && /请先选择公司|select a company|choose.*company/i.test(text))) {
        // 已经停在选公司/登录页时静默忽略：选公司页自己还有一些请求（如语言包），
        // 若再触发 location.replace 会整页刷新死循环。
        const curPath = window.location.pathname
        if (curPath === '/tenant-select' || curPath === '/login') {
          return Promise.reject(makeApiError(cleanErrorMessage(text, 'forbiddenOp'), { status, raw: text, silent: true }))
        }
        if (beginAuthRedirect()) {
          if (readPendingTenants().length > 0) {
            window.location.replace('/tenant-select')
          } else {
            clearSessionStorage()
            window.location.replace('/login')
          }
        }
        return Promise.reject(makeApiError(cleanErrorMessage(text, 'forbiddenOp'), { status, raw: text, silent: true }))
      }
      // 公司到期：清登录态并退回登录页，避免停留在旧界面继续点（只处理一次）
      if (reason === 'TENANT_EXPIRED' || (text.includes('已到期') && text.includes('续费'))) {
        if (beginAuthRedirect()) {
          ElMessage.error(cleanErrorMessage(text))
          clearSessionStorage()
          setTimeout(() => { window.location.href = '/login' }, 800)
        }
        return Promise.reject(makeApiError(cleanErrorMessage(text), { status, raw: text, silent: true }))
      }
      const forbiddenKey = (err.config?.method || '').toLowerCase() === 'get' ? 'forbidden' : 'forbiddenOp'
      return Promise.reject(makeApiError(cleanErrorMessage(rawMsg, forbiddenKey), { status, raw: rawMsg || err.message }))
    } else if (status === 404) {
      return Promise.reject(makeApiError(cleanErrorMessage(rawMsg, 'notFound'), { status, raw: rawMsg || err.message }))
    }
    if (!err.response) {
      const isTimeout = err.code === 'ECONNABORTED' || /timeout/i.test(err.message || '')
      return Promise.reject(makeApiError(tt(isTimeout ? USER_ERROR_TEXT.timeout : USER_ERROR_TEXT.network), {
        code: err.code, raw: err.message
      }))
    }
    const fallbackKey = status >= 500 ? 'busy' : 'default'
    return Promise.reject(makeApiError(cleanErrorMessage(rawMsg, fallbackKey), { status, raw: rawMsg || err.message }))
  }
)

export default request
