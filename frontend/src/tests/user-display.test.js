import { describe, it, expect, beforeEach, vi } from 'vitest'

const pageUserMock = vi.fn()
const listAllEmployeeMock = vi.fn()

vi.mock('@/api/system/user', () => ({
  pageUser: (...args) => pageUserMock(...args)
}))
vi.mock('@/api/basedata/employee', () => ({
  listAllEmployee: (...args) => listAllEmployeeMock(...args)
}))

import {
  loadUserDisplayNames, displayUserName, displayUserById,
  resetUserDisplayNames, withPersonDisplay
} from '@/utils/userDisplay'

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
  localStorage.setItem('token', fakeJwt({ sub: '1', username: 'admin', tenantId: 1 }))
  resetUserDisplayNames()
  pageUserMock.mockReset()
  listAllEmployeeMock.mockReset()
})

describe('账号 → 员工姓名显示（userDisplay）', () => {
  it('员工档案姓名优先，无档案回退 real_name，再回退账号', async () => {
    pageUserMock.mockResolvedValue({
      records: [
        { userId: 1, username: 'admin', realName: '系统管理员' },
        { userId: 2, username: 'manager', realName: '张总' },
        { userId: 3, username: 'sale01', realName: '' }
      ],
      total: 3
    })
    listAllEmployeeMock.mockResolvedValue([{ userId: 1, employeeName: '测试员工A改' }])

    await loadUserDisplayNames()

    expect(displayUserName('admin')).toBe('测试员工A改')
    expect(displayUserName('manager')).toBe('张总')
    expect(displayUserName('sale01')).toBe('sale01')
  })

  it('账号大小写不一致也能匹配到姓名', async () => {
    pageUserMock.mockResolvedValue({ records: [{ userId: 1, username: 'admin', realName: '系统管理员' }], total: 1 })
    listAllEmployeeMock.mockResolvedValue([{ userId: 1, employeeName: '测试员工A改' }])

    await loadUserDisplayNames()

    expect(displayUserName('ADMIN')).toBe('测试员工A改')
  })

  it('未登记的账号/系统标记原样保留，空值返回空串', async () => {
    pageUserMock.mockResolvedValue({ records: [], total: 0 })
    listAllEmployeeMock.mockResolvedValue([])
    await loadUserDisplayNames()

    expect(displayUserName('系统')).toBe('系统')
    expect(displayUserName('AI')).toBe('AI')
    expect(displayUserName('')).toBe('')
    expect(displayUserName(null)).toBe('')
    expect(displayUserName(undefined)).toBe('')
  })

  it('按用户ID解析，兼容历史单据 created_by 存用户ID的情况', async () => {
    pageUserMock.mockResolvedValue({ records: [{ userId: 1, username: 'admin', realName: '系统管理员' }], total: 1 })
    listAllEmployeeMock.mockResolvedValue([{ userId: 1, employeeName: '测试员工A改' }])
    await loadUserDisplayNames()

    expect(displayUserById(1)).toBe('测试员工A改')
    expect(displayUserName('1')).toBe('测试员工A改')
    expect(displayUserById(999)).toBe('')
  })

  it('员工接口异常时仍用账号的 real_name 显示姓名', async () => {
    pageUserMock.mockResolvedValue({ records: [{ userId: 1, username: 'admin', realName: '系统管理员' }], total: 1 })
    listAllEmployeeMock.mockRejectedValue(new Error('403'))

    await loadUserDisplayNames()

    expect(displayUserName('admin')).toBe('系统管理员')
  })

  it('withPersonDisplay 把人员字段换成姓名且不修改原行', async () => {
    pageUserMock.mockResolvedValue({ records: [{ userId: 1, username: 'admin', realName: '系统管理员' }], total: 1 })
    listAllEmployeeMock.mockResolvedValue([{ userId: 1, employeeName: '测试员工A改' }])
    await loadUserDisplayNames()

    const row = { id: 9, createdBy: 'admin', updatedBy: 'admin', approvedBy: 'unknown', title: 'x' }
    const out = withPersonDisplay(row)

    expect(out).not.toBe(row)
    expect(out.createdBy).toBe('测试员工A改')
    expect(out.updatedBy).toBe('测试员工A改')
    expect(out.approvedBy).toBe('unknown')
    expect(row.createdBy).toBe('admin')
  })

  it('没有公司令牌时不发请求，原样显示账号', () => {
    localStorage.removeItem('token')
    resetUserDisplayNames()

    expect(displayUserName('admin')).toBe('admin')
    expect(pageUserMock).not.toHaveBeenCalled()
    expect(listAllEmployeeMock).not.toHaveBeenCalled()
  })

  it('reset 后清空对照表，不沿用上一家公司的姓名', async () => {
    pageUserMock.mockResolvedValue({ records: [{ userId: 1, username: 'admin', realName: '系统管理员' }], total: 1 })
    listAllEmployeeMock.mockResolvedValue([{ userId: 1, employeeName: '测试员工A改' }])
    await loadUserDisplayNames()
    expect(displayUserName('admin')).toBe('测试员工A改')

    localStorage.removeItem('token')
    resetUserDisplayNames()

    expect(displayUserName('admin')).toBe('admin')
  })
})
