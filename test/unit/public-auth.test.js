'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const register = require('../../dist/twitch/twitch-api-config')
const { RefreshingAuthProvider } = require('@twurple/auth')

async function test() {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'twitch-public-auth-'))
  const originalFetch = global.fetch
  const originalAddUser = RefreshingAuthProvider.prototype.addUserForToken
  const routes = {}
  let Config
  let credentials
  let validRefreshToken = 'device refresh+token'
  let exchangeCount = 0
  let refreshCalls = 0
  let deviceScopes
  let revoked = false

  register({
    httpAdmin: {
      get() {},
      post(url, permission, handler) {
        assert.equal(permission, 'flows.write')
        routes[url] = handler
      },
    },
    auth: { needsPermission: (permission) => permission },
    settings: { userDir },
    nodes: {
      createNode(node) {
        node.on = (_event, handler) => { node.close = handler }
        node.status = node.log = () => {}
        node.warn = (message) => assert.fail(message)
      },
      getCredentials: () => credentials,
      registerType: (_type, ctor) => { Config = ctor },
    },
  })

  global.fetch = async (url, options) => {
    if (url.endsWith('/device')) {
      assert.equal(options.body.get('client_id'), 'public-app')
      deviceScopes = options.body.get('scopes')
      assert.ok(deviceScopes.includes('chat:read'))
      assert.ok(!options.body.has('client_secret'))
      return Response.json({ device_code: 'device-code', interval: 5, expires_in: 1800 })
    }
    if (url.endsWith('/token')) {
      const params = options.body
      assert.equal(params.get('client_id'), 'public-app')
      assert.ok(!params.has('client_secret'))
      if (params.get('grant_type') === 'urn:ietf:params:oauth:grant-type:device_code') {
        assert.equal(params.get('device_code'), 'device-code')
        assert.equal(params.get('scopes'), deviceScopes)
        if (++exchangeCount === 1) {
          return Response.json({ message: 'authorization_pending' }, { status: 400 })
        }
        return Response.json({ access_token: 'device-access-token', refresh_token: validRefreshToken })
      }
      refreshCalls++
      assert.equal(params.get('grant_type'), 'refresh_token')
      assert.equal(params.get('refresh_token'), validRefreshToken, 'refresh token used twice or replaced by an old grant')
      if (revoked) return Response.json({ message: 'Invalid refresh token' }, { status: 400 })
      validRefreshToken = 'rotated-secret-' + refreshCalls
      return Response.json({
        access_token: 'access-' + refreshCalls,
        refresh_token: validRefreshToken,
        expires_in: 14400,
        scope: ['chat:read'],
      })
    }
    if (url.endsWith('/users')) {
      assert.equal(options.headers.Authorization, 'Bearer device-access-token')
      return Response.json({ data: [{ id: '123', login: 'streamer' }] })
    }
    if (url.endsWith('/validate')) {
      assert.equal(options.headers.Authorization, 'OAuth access-' + refreshCalls)
      return Response.json({ client_id: 'public-app', user_id: '123' })
    }
    assert.fail('Unexpected fetch ' + url)
  }

  async function post(route, body) {
    const result = { status: 200 }
    await routes['/twitch-eventsub/auth/' + route]({ body }, {
      status(code) { result.status = code; return this },
      set(name, value) { result[name] = value; return this },
      json(data) { result.data = data },
    })
    return result
  }

  const close = (node, removed = false) => new Promise((resolve) => node.close(removed, resolve))

  try {
    assert.equal((await post('device', { client_id: 'public-app' })).data.device_code, 'device-code')
    const poll = { client_id: 'public-app', device_code: 'device-code' }
    assert.equal((await post('token', poll)).data.message, 'authorization_pending')
    const grant = await post('token', poll)
    assert.deepEqual(grant.data, {
      refresh_token: 'device refresh+token',
      twitch_user_id: '123',
      twitch_user_login: 'streamer',
    })
    assert.equal(grant['Cache-Control'], 'no-store')
    credentials = { twitch_refresh_token: grant.data.refresh_token }
    const config = { id: 'config', twitch_client_id: 'public-app', twitch_user_id: '123' }

    const first = new Config(config)
    await Promise.all([first.initAuth(), first.initAuth()])
    assert.equal(refreshCalls, 1)
    assert.equal(first.authReady, true)
    const auth = first.getAuthProvider()
    assert.equal((await auth.getAccessTokenForIntent('123', ['chat:read'])).userId, '123')
    assert.equal((await auth.getAnyAccessToken()).accessToken, 'access-1')
    assert.equal(await auth.getAccessTokenForUser('456'), null)
    assert.equal(auth.getAppAccessToken, undefined)

    await Promise.all([
      auth.refreshAccessTokenForUser('123'),
      auth.refreshAccessTokenForIntent('123'),
      auth.getAnyAccessToken(),
    ])
    assert.equal(refreshCalls, 2, 'concurrent callers need a single refresh request')
    const store = path.join(userDir, 'twitch-public-tokens')
    const [entry] = fs.readdirSync(store)
    assert.ok(!fs.readFileSync(path.join(store, entry), 'utf8').includes(validRefreshToken))
    await close(first)

    const second = new Config(config)
    await second.initAuth()
    assert.equal(refreshCalls, 3, 'runtime recreation needs the latest rotation')
    await close(second)

    validRefreshToken = 'new login token'
    credentials = { twitch_refresh_token: validRefreshToken }
    const relogged = new Config(config)
    await relogged.initAuth()
    assert.equal(refreshCalls, 4, 'a new grant must supersede the old rotation')

    revoked = true
    await assert.rejects(relogged.getAuthProvider().refreshAccessTokenForUser('123'), /Log in again/)
    assert.equal(relogged.authReady, false)
    assert.equal(relogged.currentStatus.fill, 'red')
    await assert.rejects(relogged.initAuth(), /Log in again/)
    assert.equal(refreshCalls, 5, 'a rejected grant should not be retried until the user logs in')
    await close(relogged, true)
    assert.deepEqual(fs.readdirSync(store), [])

    let legacyInitialized = false
    RefreshingAuthProvider.prototype.addUserForToken = async (token, intents) => {
      assert.equal(token.refreshToken, 'legacy-token')
      assert.deepEqual(intents, ['123'])
      legacyInitialized = true
    }
    credentials = { twitch_refresh_token: 'legacy-token', twitch_client_secret: 'legacy-secret' }
    const confidential = new Config(config)
    await confidential.initAuth()
    assert.ok(legacyInitialized)
    assert.ok(confidential.getAuthProvider() instanceof RefreshingAuthProvider)
    await close(confidential)
  } finally {
    global.fetch = originalFetch
    RefreshingAuthProvider.prototype.addUserForToken = originalAddUser
    fs.rmSync(userDir, { recursive: true, force: true })
  }
}

test().then(() => console.log('public Twitch auth test: ok')).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
