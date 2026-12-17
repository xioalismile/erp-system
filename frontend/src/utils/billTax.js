/**
 * 单据明细税额统一算法（2026-10-18 立，唯一口径；与后端 TaxAmountUtils 同构）。
 *
 * 背景：含税价单据原先按「折后不含税金额 × 税率」单独四舍五入算税额，
 * 再与不含税金额相加得出价税合计 —— 两条舍入路径必然出现 1 分尾差
 * （实测：含税 4.00×140=560.00 → 不含税 495.58 + 税 64.43 = 560.01）。
 *
 * 正确口径：
 * - 不含税价：税额 = 折后金额 × 税率（原逻辑不变）
 * - 含税价：税额 = 折后含税合计 − 折后不含税金额（倒算，保证价税合计正好等于含税单价×数量）
 * - 不计税：税额恒 0
 *
 * 所有单据明细税额必须调用本方法，禁止各页面再写一份。
 */
export function calcTaxAmount ({ amount, unitPrice, quantity, taxRate, discountRate = 0, inclusive = false, noTax = false }) {
  const amt = Number(amount || 0)
  if (noTax) return 0
  const rate = Number(taxRate || 0)
  if (!inclusive) return Number((amt * rate / 100).toFixed(2))
  const gross = Number((Number(unitPrice || 0) * Number(quantity || 0)).toFixed(2))
  const discountedGross = Number((gross * (100 - Number(discountRate || 0)) / 100).toFixed(2))
  return Number((discountedGross - amt).toFixed(2))
}

/** 表头级合计税额（无明细行单价时）：含税价用「含税合计 − 不含税金额」倒算 */
export function calcTaxAmountByGross ({ amount, gross, taxRate = 0, inclusive = false, noTax = false }) {
  const amt = Number(amount || 0)
  if (noTax) return 0
  if (!inclusive) return Number((amt * Number(taxRate || 0) / 100).toFixed(2))
  return Number((Number(gross || 0) - amt).toFixed(2))
}

// 销售、采购订单服务都先对行金额按 HALF_UP 取分，再折扣、计税和汇总。
// 输入可能是小数或科学计数法。把十进制拆成整数比值，避免二进制浮点在 1.005 等边界向下偏移。
function decimalRatio(value) {
  // 字符串单价可能有 18 位有效数字，先转 Number 会在取分之前丢掉尾数。
  const text = String(value ?? 0).trim()
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(text)
  if (!match || (!match[2] && !match[3]) || !Number.isFinite(Number(text))) return [BigInt(0), BigInt(1)]
  const [, sign, whole, fraction = '', exponent = '0'] = match
  const scale = fraction.length - Number(exponent)
  if (Math.abs(scale) > 1000 || whole.length + fraction.length > 1000) return [BigInt(0), BigInt(1)]
  const digits = BigInt(sign + whole + fraction)
  const factor = BigInt(10) ** BigInt(Math.abs(scale))
  return scale >= 0 ? [digits, factor] : [digits * factor, BigInt(1)]
}

function halfUp(numerator, denominator) {
  if (denominator <= 0) return BigInt(0)
  if (numerator < 0) return -halfUp(-numerator, denominator)
  return (numerator + denominator / BigInt(2)) / denominator
}

function formatCents(cents) {
  const digits = String(cents < 0 ? -cents : cents).padStart(3, '0')
  return (cents < 0 ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2)
}

export function orderLineAmounts({ unitPrice, quantity, taxRate, discountRate }, { inclusive, noTax }) {
  const [price, priceScale] = decimalRatio(unitPrice)
  const [qty, qtyScale] = decimalRatio(quantity)
  const [tax, taxScale] = decimalRatio(taxRate)
  const [discount, discountScale] = decimalRatio(discountRate)
  const hundred = BigInt(100)
  const million = BigInt(1000000)
  const gross = price * qty * hundred
  const scale = priceScale * qtyScale
  const taxFactor = million + halfUp(tax * million, taxScale * hundred)
  const original = inclusive && !noTax
    ? halfUp(gross * million, scale * taxFactor)
    : halfUp(gross, scale)
  const discountAmount = halfUp(original * discount, hundred * discountScale)
  const amount = original - discountAmount
  let taxAmount = BigInt(0)
  if (!noTax) {
    taxAmount = inclusive
      ? halfUp(halfUp(gross, scale) * (hundred * discountScale - discount), hundred * discountScale) - amount
      : halfUp(amount * tax, hundred * taxScale)
  }
  return {
    discountAmount: formatCents(discountAmount),
    amount: formatCents(amount),
    taxAmount: formatCents(taxAmount),
    netAmount: formatCents(amount + taxAmount)
  }
}

export function convertOrderAmount(amount, exchangeRate) {
  const [money, scale] = decimalRatio(amount)
  const [rate, rateScale] = decimalRatio(exchangeRate)
  return formatCents(halfUp(money * rate * BigInt(100), scale * rateScale))
}
