'use strict'

const assert = require('node:assert/strict')

// Exercise Twurple's request serialization and refresh events without calling Twitch.
let requests = 0
const refreshes = []
const warnings = []
let nextRefreshToken = 'rotated'
require('@d-fischer/cross-fetch').default = async (url) => {
  requests++
  const { pathname, searchParams } = new URL(url)
  if (pathname === '/oauth2/validate') {
    return Response.json({ client_id: 'app', user_id: '42', scopes: ['chat:read'] })
  }
  assert.equal(pathname, '/oauth2/token')
  refreshes.push(searchParams)
  return Response.json({
    access_token: 'renewed', refresh_token: nextRefreshToken, expires_in: 3600, scope: ['chat:read'],
  })
}

let Config
let credentials
require('../../dist/twitch/twitch-api-config')({
  auth: { needsPermission() {} },
  httpAdmin: { get() {}, post() {} },
  nodes: {
    registerType(type, ctor, options) {
      Config = ctor
      assert.equal(options.credentials.twitch_token.type, 'password')
    },
    createNode(node) {
      node.warn = message => warnings.push(message)
      node.credentials = { ...credentials }
      node.on = node.log = node.status = () => {}
    },
    getCredentials: () => credentials,
    async addCredentials(id, updated) {
      assert.equal(id, 'config')
      credentials = updated
    },
  },
})

async function connect() {
  const node = new Config({ id: 'config', twitch_client_id: 'app', twitch_user_id: '42' })
  await node.initAuth()
  return node.getAuthProvider()
}

async function test() {
  credentials = { twitch_token: JSON.stringify({
    accessToken: 'initial', refreshToken: 'first', expiresIn: 3600, obtainmentTimestamp: Date.now(),
  }) }
  for (const secret of [undefined, '', '   ']) {
    credentials.twitch_client_secret = secret
    const node = new Config({ id: 'config', twitch_client_id: 'app', twitch_user_id: '42' })
    await node.initAuth()
    assert.equal(node.getAuthProvider(), undefined)
    assert.equal(node.currentStatus.fill, 'red')
    assert.match(node.currentStatus.text, /Confidential.*Client Secret/)
    assert.equal(requests, 0)
  }

  const mock = new Config({ id: 'config', twitch_mock_server_port: '8080', twitch_mock_user_id: '42' })
  await mock.initAuth()
  assert.equal(mock.authReady, true)
  assert.equal(requests, 0)

  credentials.twitch_client_secret = 'secret'
  const provider = await connect()
  assert.equal((await provider.getAccessTokenForUser('42')).accessToken, 'initial')
  assert.equal(refreshes.length, 0)
  await provider.refreshAccessTokenForUser('42')
  assert.equal(refreshes[0].get('client_secret'), 'secret')
  assert.equal(refreshes[0].get('refresh_token'), 'first')
  assert.equal(JSON.parse(credentials.twitch_token).refreshToken, 'rotated')
  assert.equal((await (await connect()).getAccessTokenForUser('42')).accessToken, 'renewed')
  assert.equal(refreshes.length, 1)
  assert.deepEqual(warnings, ['Twitch refresh token changed. Deploy before restarting Node-RED to save it.'])
  nextRefreshToken = 'second'
  await provider.refreshAccessTokenForUser('42')
  assert.equal(JSON.parse(credentials.twitch_token).refreshToken, 'second')
  assert.equal(warnings.length, 1) // Warn once per provider.

  credentials = { twitch_client_secret: 'secret', twitch_refresh_token: 'legacy' }
  nextRefreshToken = 'legacy'
  const confidential = await connect()
  assert.equal(warnings.length, 1) // The refresh token did not change.
  assert.equal(refreshes[2].get('client_secret'), 'secret')
  assert.equal(refreshes[2].get('refresh_token'), 'legacy')
  assert.equal(credentials.twitch_refresh_token, undefined)
  nextRefreshToken = 'replacement'
  await confidential.refreshAccessTokenForUser('42')
  assert.equal(credentials.twitch_client_secret, 'secret')
  assert.equal(JSON.parse(credentials.twitch_token).refreshToken, 'replacement')
  assert.equal(warnings.length, 2)

  // An older provider cannot overwrite a new login.
  credentials = { twitch_refresh_token: 'new-login' }
  await confidential.refreshAccessTokenForUser('42')
  assert.deepEqual(credentials, { twitch_refresh_token: 'new-login' })
}

test().then(() => console.log('config auth test: ok'))
