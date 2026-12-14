import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const BASE = process.env.API_BASE || 'http://localhost:8081'
const out = {}

async function j(url, opt = {}) {
  const r = await fetch(BASE + url, opt)
  const text = await r.text()
  try { return { status: r.status, body: JSON.parse(text) } } catch { return { status: r.status, body: text } }
}

// A. 成功消息：公开接口 + X-Lang: en
out.successEn = await j('/api/system/build-info', { headers: { 'X-Lang': 'en' } })
// B. 登录失败消息英文
out.loginFailEn = await j('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Lang': 'en' },
  body: JSON.stringify({ username: 'admin', password: 'definitely-wrong' })
})
// C. 登录失败消息中文（反向）
out.loginFailZh = await j('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'definitely-wrong' })
})
// D. 管理员登录并取语言清单
const login = await j('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin123' })
})
const token = login.body?.data?.token
out.loginOk = !!token
if (token) {
  out.langsEn = await j('/api/system/i18n/langs', { headers: { 'X-Lang': 'en', Authorization: 'Bearer ' + token } })
  out.langsZh = await j('/api/system/i18n/langs', { headers: { Authorization: 'Bearer ' + token } })
}

// E. 导出模板表头（英文）
if (token) {
  try {
    const r = await fetch(BASE + '/api/export/template/material', { headers: { 'X-Lang': 'en', Authorization: 'Bearer ' + token } })
    if (r.ok) {
      const buf = Buffer.from(await r.arrayBuffer())
      fs.writeFileSync('C:/Users/z/AppData/Local/Temp/tpl-material.xlsx', buf)
      let xml = ''
      try { xml = execFileSync('unzip', ['-p', 'C:/Users/z/AppData/Local/Temp/tpl-material.xlsx', 'xl/sharedStrings.xml'], { encoding: 'utf8' }) } catch (_) {}
      out.exportEn = { ok: true, hasChineseHeader: /[\u4e00-\u9fa5]/.test(xml.replace(/<[^>]+>/g, '')), sample: (xml.match(/<t[^>]*>([^<]+)<\/t>/g) || []).slice(0, 8) }
    } else {
      out.exportEn = { ok: false, status: r.status, text: (await r.text()).slice(0, 200) }
    }
  } catch (e) {
    out.exportEn = { ok: false, error: e.message }
  }
}

console.log(JSON.stringify(out, null, 2))
