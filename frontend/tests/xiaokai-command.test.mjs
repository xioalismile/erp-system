import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { voiceSuggestion } from '../src/utils/voiceSuggestion.js'

// 在内存加载真实采音逻辑，仅替换构建器的路径别名，不启动麦克风或请求服务。
const file = name => new URL('../src/utils/' + name + '.js', import.meta.url)
const source = (await readFile(file('serverWakeup'), 'utf8'))
  .replace('@/utils/voiceWakeup', file('voiceWakeup').href)
  .replace('@/utils/wavEncode', file('wavEncode').href)
const voice = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
const tick = () => new Promise(resolve => setImmediate(resolve))

test('建议保留数字、只用于查询，不补写确认或修改指令', () => {
  assert.equal(voiceSuggestion('查一下12月销售定单'), '查一下12月销售订单')
  assert.equal(voiceSuggestion('查看物料排航'), '查看物料排行')
  assert.equal(voiceSuggestion('查库存明'), '查库存明细')
  assert.equal(voiceSuggestion('确认修改销售定单'), '')
  assert.equal(voiceSuggestion('查一下不要提交销售定单'), '')
})

async function simulate (t, replies, rate = 16000) {
  let processor
  let time = 10000
  const events = [], progress = []
  const original = Date.now
  Date.now = () => time
  const node = () => ({ connect () {}, disconnect () {} })
  globalThis.window = {
    AudioContext: class {
      sampleRate = rate
      createMediaStreamSource () { return node() }
      createScriptProcessor () { processor = node(); return processor }
      close () {}
    },
    dispatchEvent: e => events.push(e.detail)
  }
  globalThis.document = { hidden: false }
  globalThis.CustomEvent = class { constructor (type, opts) { this.detail = opts.detail } }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) }
  } })
  t.after(async () => { await voice.stopServerWakeup(); Date.now = original })
  const result = await voice.startServerWakeup({
    upload: async () => { const next = replies.shift(); if (next instanceof Error) throw next; return next },
    onProgress: e => progress.push(e)
  })
  assert.equal(result.ok, true)
  function frames (count, level = 0) {
    for (let i = 0; i < count; i++) {
      time += 2048000 / rate
      processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(level) } })
    }
  }
  async function say (n = 5) { frames(n, 0.09); frames(8); await tick() }
  return { frames, say, events, progress }
}

test('唤醒后长指令和慢识别不超时，字幕合并续话，自动发送一次', async t => {
  let finish
  const delayed = new Promise(resolve => { finish = resolve })
  const { frames, say, events, progress } = await simulate(t, ['你好小楷', delayed, '按月汇总'])
  await say()
  assert.equal(events[0].wakeOnly, true)
  await say(44)
  frames(50)
  assert.equal(events.length, 1)
  assert.equal(progress.at(-1).phase, 'recognizing')
  finish('查今年发货')
  await tick()
  assert.equal(progress.at(-1).text, '查今年发货')
  await say()
  assert.equal(progress.at(-1).text, '查今年发货 按月汇总')
  frames(40)
  assert.deepEqual(events.slice(1), [{ text: '查今年发货 按月汇总' }])
})

test('任一段识别失败不发送残句，重说可恢复', async t => {
  const { frames, say, events, progress } = await simulate(t, ['查仓库', new Error('offline'), '', '查库存'])
  voice.armVoiceCommand()
  await say()
  await say()
  assert.equal(progress.at(-1).phase, 'asr-error')
  frames(18)
  assert.deepEqual(events, [])
  await say()
  assert.equal(progress.at(-1).phase, 'empty')
  await say()
  frames(20)
  assert.deepEqual(events, [{ text: '查库存' }])
})

test('48kHz 设备的半秒停顿不会截断一句指令', async t => {
  const { frames, events, progress } = await simulate(t, ['查看库存明细'], 48000)
  voice.armVoiceCommand()
  frames(16, 0.1)
  frames(12)
  await tick()
  assert.equal(progress.at(-1).phase, 'hearing')
  frames(15, 0.1)
  frames(24)
  await tick()
  assert.equal(progress.at(-1).text, '查看库存明细')
  frames(50)
  assert.deepEqual(events, [{ text: '查看库存明细' }])
})

test('放弃后忽略迟到的识别结果，静音超时给出原因', async t => {
  let finish
  const { frames, say, events } = await simulate(t, [new Promise(resolve => { finish = resolve })])
  voice.armVoiceCommand()
  await say()
  voice.discardVoiceCommand()
  finish('过期的指令')
  await tick()
  frames(30)
  assert.deepEqual(events, [])
  voice.armVoiceCommand(1000)
  frames(10)
  assert.equal(events[0].reason, 'no-command')
})
