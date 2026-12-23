'use strict'

const assert = require('node:assert/strict')

// Exercise Twurple's request serialization and refresh events without calling Twitch.
let nextToken = 'rotated'
let requests = 0
const refreshes = []
require('@d-fischer/cross-fetch').default = async (url) => {
  requests++
  const { pathname, searchParams } = new URL(url)
  if (pathname === '/oauth2/validate') {
    return Response.json({ client_id: 'app', user_id: '42', scopes: ['chat:read'] })
  }
  assert.equal(pathname, '/oauth2/token')
  refreshes.push(searchParams)
  return Response.json({
    access_token: 'renewed', refresh_token: nextToken, expires_in: 3600, scope: ['chat:read'],
  })
}

let Config
let saves = 0
let credentials = { twitch_refresh_token: 'first' }
require('../../dist/twitch/twitch-api-config')({
  auth: { needsPermission() {} },
  httpAdmin: { get() {}, post() {} },
  nodes: {
    registerType(type, ctor, options) {
      Config = ctor
      assert.equal(options.credentials.twitch_refresh_token.type, 'password')
    },
    getCredentials: () => credentials,
    async addCredentials(id, updated) {
      assert.equal(id, 'config')
      credentials = updated
      saves++
    },
    createNode(node) {
      node.credentials = { ...credentials }
      node.on = node.log = node.status = () => {}
    },
  },
})

async function connect() {
  const node = new Config({ id: 'config', twitch_client_id: 'app', twitch_user_id: '42' })
  await node.initAuth()
  return node.getAuthProvider()
}

async function test() {
  for (const secret of [undefined, '', '   ']) {
    credentials.twitch_client_secret = secret
    const node = new Config({ id: 'config', twitch_client_id: 'app', twitch_user_id: '42' })
    await node.initAuth()
    assert.equal(node.getAuthProvider(), undefined)
    assert.equal(requests, 0)
  }

  const mock = new Config({ id: 'config', twitch_mock_server_port: '8080', twitch_mock_user_id: '42' })
  await mock.initAuth()
  assert.equal(mock.authReady, true)
  assert.equal(requests, 0)

  credentials.twitch_client_secret = 'secret'
  const provider = await connect()
  assert.equal((await provider.getAccessTokenForUser('42')).accessToken, 'renewed')
  assert.equal(refreshes.length, 1)
  assert.equal(refreshes[0].get('client_secret'), 'secret')
  assert.equal(refreshes[0].get('refresh_token'), 'first')
  assert.deepEqual(credentials, { twitch_client_secret: 'secret', twitch_refresh_token: 'rotated' })
  await provider.refreshAccessTokenForUser('42')
  assert.equal(refreshes[1].get('refresh_token'), 'rotated')
  assert.equal(saves, 1)

  credentials.twitch_refresh_token = 'new-login'
  nextToken = 'late-refresh'
  await provider.refreshAccessTokenForUser('42')
  assert.equal(credentials.twitch_refresh_token, 'new-login')
  assert.equal(saves, 1)
}

test().then(() => console.log('config auth test: ok'))
