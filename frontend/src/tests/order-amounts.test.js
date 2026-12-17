import { describe, expect, it } from 'vitest'
import { orderLineAmounts, convertOrderAmount } from '../utils/billTax'

describe('采购和销售订单按行取分', () => {
  it.each([
    ['1.005', '1.01'], ['0.005', '0.01'], ['2.675', '2.68'], ['1e-4', '0.00'],
    ['123456789012.004999', '123456789012.00']
  ])('未税单价 %s', (unitPrice, expected) => {
    const result = orderLineAmounts({ unitPrice, quantity: 1 }, { noTax: true })
    expect(result.netAmount).toBe(expected)
    expect(result.taxAmount).toBe('0.00')
  })
  it('含税与不含税相互核对', () => {
    const row = { unitPrice: 113, quantity: 1, taxRate: 13, discountRate: 10 }
    const inc = orderLineAmounts(row, { inclusive: true })
    expect(inc).toEqual({ amount: '90.00', taxAmount: '11.70', netAmount: '101.70', discountAmount: '10.00' })
    expect(orderLineAmounts({ ...row, unitPrice: 100 }, {})).toEqual(inc)
  })
  it('折前先取分，五折扣除 0.51', () => {
    const row = { unitPrice: '1.005', quantity: 1, discountRate: 50 }
    expect(orderLineAmounts(row, { noTax: true }).amount).toBe('0.50')
  })
  it('正负换算对称', () => {
    expect(convertOrderAmount(1, '1.005')).toBe('1.01')
    expect(convertOrderAmount(-1, '1.005')).toBe('-1.01')
  })
})
