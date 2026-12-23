'use strict'

const assert = require('node:assert/strict')

// Exercise Twurple's request serialization and refresh events without calling Twitch.
const refreshes = []
require('@d-fischer/cross-fetch').default = async (url) => {
  const { pathname, searchParams } = new URL(url)
  if (pathname === '/oauth2/validate') {
    return Response.json({ client_id: 'app', user_id: '42', scopes: ['chat:read'] })
  }
  assert.equal(pathname, '/oauth2/token')
  refreshes.push(searchParams)
  return Response.json({
    access_token: 'renewed', refresh_token: 'rotated', expires_in: 3600, scope: ['chat:read'],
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
  const provider = await connect()
  assert.equal((await provider.getAnyAccessToken()).accessToken, 'initial')
  assert.equal(refreshes.length, 0)
  await assert.rejects(provider.getAppAccessToken(), /Confidential/)
  await provider.refreshAccessTokenForUser('42')
  assert.equal(refreshes[0].has('client_secret'), false)
  assert.equal(refreshes[0].get('refresh_token'), 'first')
  assert.equal(JSON.parse(credentials.twitch_token).refreshToken, 'rotated')
  assert.equal((await (await connect()).getAnyAccessToken()).accessToken, 'renewed')
  assert.equal(refreshes.length, 1)

  credentials = { twitch_client_secret: 'secret', twitch_refresh_token: 'legacy' }
  await connect()
  assert.equal(refreshes[1].get('client_secret'), 'secret')
  assert.equal(refreshes[1].get('refresh_token'), 'legacy')
  assert.equal(credentials.twitch_client_secret, 'secret')
  assert.equal(JSON.parse(credentials.twitch_token).refreshToken, 'rotated')
  assert.equal(credentials.twitch_refresh_token, undefined)
}

test().then(() => console.log('config auth test: ok'))
