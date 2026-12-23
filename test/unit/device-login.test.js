'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

// Exercise the built dialog with a fake clock and no Twitch credentials.
const html = fs.readFileSync(path.join(__dirname, '../../dist/twitch/twitch-api-config.html'), 'utf8')
const script = html.match(/<script type="text\/javascript">([\s\S]*?)<\/script>/)[1]
const fields = new Map()
function $(id) {
  if (!fields.has(id)) fields.set(id, {
    click(handler) { this.clickHandler = handler },
    val(value) {
      if (!arguments.length) return this.value
      this.value = value
      return this
    },
    text(value) { this.label = value; return this },
    trigger(event) { this.event = event },
    addClass(name) { this.state = name; return this },
    removeClass() { return this },
    attr() { return this },
    hide() {},
    show() {},
  })
  return fields.get(id)
}

let dialog, timer, request
$.ajax = options => {
  request = options
  return { abort() { options.error({ statusText: 'abort' }, 'abort') } }
}
vm.runInNewContext(script, {
  RED: { nodes: { registerType(type, definition) { dialog = definition } } },
  $,
  setTimeout(fn, delay) {
    assert.equal(timer, undefined, 'overlapping polls')
    timer = { fn, delay }
    return timer
  },
  clearTimeout(id) { if (timer === id) timer = undefined },
})
dialog.oneditprepare()
const status = $('#twitch-auth-status')
const token = $('#node-config-input-twitch_token')
function start() {
  $('#node-config-input-twitch_client_id').val('example')
  $('#node-config-btn-twitch-auth').clickHandler()
  request.success({ device_code: 'fake', interval: 5 })
}
function poll(delay) {
  assert.equal(timer.delay, delay)
  const { fn } = timer
  timer = undefined
  fn()
  assert.equal(request.url, 'twitch-eventsub/auth/token')
  assert.equal(timer, undefined, 'no timer while a request is outstanding')
}

start()
poll(5200)
request.error({ responseJSON: { message: 'authorization_pending' } })
assert.match(status.label, /checks: 1/)
poll(5200)
request.error({ responseJSON: { message: 'slow_down' } })
poll(10200)
request.error({ responseText: '<html>Bad gateway</html>' })
assert.equal(status.state, 'auth-err')
assert.equal(timer, undefined)

start()
poll(5200)
request.success({ token: {} })
assert.equal(status.state, 'auth-err')
assert.equal(token.value, undefined)

start()
poll(5200)
$('#node-config-dialog-cancel').clickHandler()
assert.equal(timer, undefined)
assert.equal(status.state, 'auth-wait')

start()
poll(5200)
const credentials = { accessToken: 'fake', refreshToken: 'fake-refresh' }
request.success({ token: credentials, twitch_user_id: '123', twitch_user_login: 'example' })
assert.deepEqual(JSON.parse(token.value), credentials)
assert.equal(token.event, 'change')
assert.equal($('#node-config-input-twitch_user_id').value, '123')
assert.equal($('#node-config-input-twitch_user_login').value, 'example')
assert.match(status.label, /Authorized as example.*deploy/)
assert.equal(status.state, 'auth-wait')
assert.equal(timer, undefined)
console.log('device login test: ok')
