import { describe, it, expect, beforeEach } from 'vitest'
import {
  authPhase, tokenHasTenant, clearSessionStorage, readPendingTenants, SESSION_KEYS
} from '@/utils/authState'

function fakeJwt(payload) {
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `header.${b64}.sig`
}

beforeEach(() => {
  const store = new Map()
  globalThis.localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k)
  }
})

describe('登录态三阶段判定（authState）', () => {
  it('无 token 为 anonymous', () => {
    expect(authPhase()).toBe('anonymous')
  })

  it('登录令牌（无 tenantId）为 account', () => {
    localStorage.setItem('token', fakeJwt({ sub: '1', username: 'admin', access: [] }))
    expect(tokenHasTenant(localStorage.getItem('token'))).toBe(false)
    expect(authPhase()).toBe('account')
  })

  it('选公司后的租户令牌（含 tenantId）为 tenant', () => {
    localStorage.setItem('token', fakeJwt({ sub: '1', username: 'admin', tenantId: 1 }))
    expect(tokenHasTenant(localStorage.getItem('token'))).toBe(true)
    expect(authPhase()).toBe('tenant')
  })

  it('无法解析的令牌按 account 处理（不得误判为已选公司）', () => {
    localStorage.setItem('token', 'not-a-jwt')
    expect(authPhase()).toBe('account')
  })

  it('clearSessionStorage 清空全部会话 key，但保留记住的用户名', () => {
    localStorage.setItem('erp_login_remember_user_v2', '{"username":"admin"}')
    for (const k of SESSION_KEYS) localStorage.setItem(k, 'x')
    clearSessionStorage()
    for (const k of SESSION_KEYS) expect(localStorage.getItem(k)).toBeNull()
    expect(localStorage.getItem('erp_login_remember_user_v2')).toBe('{"username":"admin"}')
  })

  it('pendingTenants 非法 JSON 返回空数组', () => {
    localStorage.setItem('pendingTenants', '{bad')
    expect(readPendingTenants()).toEqual([])
    localStorage.setItem('pendingTenants', '[{"tenantId":1}]')
    expect(readPendingTenants()).toHaveLength(1)
  })
})
