import type { Node, NodeAPI } from 'node-red';
import { RefreshingAuthProvider, type AuthProvider } from '@twurple/auth';
import { ApiClient } from '@twurple/api';
import { TwitchEventsubService } from './eventsub/twitch-eventsub-service';
import { MockAuthProvider } from './mock-auth-provider';
import { HELIX_SPECS } from './helix/specs';
import {
  effectiveFields,
  specScopes,
  specTier,
  defaultActionName,
  type HelixAction,
  type HelixField,
  type HelixSpec,
} from './helix/define';
import { enabledTiers } from './helix/helix-core';
import { redactStatusText, safeErrorMessage } from './twitch-shared';

/** A field reduced to the metadata the twitch-api editor needs. */
function serializeField(field: HelixField) {
  return {
    name: field.name,
    label: field.label,
    kind: field.kind,
    default: field.default,
    hint: field.hint,
    options: field.options,
    required: field.required,
    primary: field.primary,
    aliases: field.aliases,
    faIcon: field.faIcon,
  };
}

function serializeAction(spec: HelixSpec, action: HelixAction) {
  // Shared fields are on the endpoint, so an action only carries its own.
  return {
    label: action.label,
    help: action.help,
    fields: effectiveFields({ ...spec, fields: [] } as HelixSpec, action)
      .filter((field) => !field.hidden)
      .map(serializeField),
  };
}

function serializeEndpoint(spec: HelixSpec) {
  const actions = spec.actions
    ? Object.fromEntries(
        Object.entries(spec.actions).map(([name, action]) => [name, serializeAction(spec, action)])
      )
    : undefined;

  return {
    type: spec.type,
    label: spec.label,
    help: spec.help,
    tier: specTier(spec),
    fields: effectiveFields(spec)
      .filter((field) => !field.hidden)
      .map(serializeField),
    actions,
    defaultAction: defaultActionName(spec),
  };
}

type TwitchApiConfigProps = {
  id: string;
  twitch_client_id: string;
  twitch_user_id?: string;
  twitch_user_login?: string;
  twitch_mock_server_port?: string;
  twitch_mock_user_id?: string;
  twitch_mock_token?: string;
};

type TwitchApiCredentials = {
  twitch_client_secret?: string;
  twitch_token?: string;
  twitch_refresh_token?: string; // Older configurations saved only the refresh token.
};

type Status = {
  fill: 'red' | 'green' | 'yellow' | 'blue' | 'grey';
  shape: 'ring' | 'dot';
  text: string;
};

// Scopes used by the EventSub and chat nodes plus the base Twitch login. The
// Helix node scopes are appended from what the specs declare (generated at build
// time), so authorising once covers the whole palette without a hand-kept list.
const CORE_SCOPES = [
  'bits:read', 'channel:edit:commercial', 'channel:manage:ads', 'channel:manage:broadcast',
  'channel:manage:moderators', 'channel:manage:polls', 'channel:manage:predictions',
  'channel:manage:raids', 'channel:manage:redemptions', 'channel:manage:schedule',
  'channel:manage:videos', 'channel:manage:vips', 'channel:moderate',
  'channel:read:ads', 'channel:read:charity', 'channel:read:goals',
  'channel:read:guest_star', 'channel:read:hype_train', 'channel:read:polls',
  'channel:read:predictions', 'channel:read:redemptions', 'channel:read:stream_key',
  'channel:read:subscriptions', 'channel:read:vips',
  'chat:read', 'chat:edit', 'clips:edit',
  'moderation:read', 'moderator:manage:announcements', 'moderator:manage:banned_users',
  'moderator:manage:blocked_terms', 'moderator:manage:chat_messages',
  'moderator:manage:chat_settings', 'moderator:manage:shoutouts',
  'moderator:manage:unban_requests', 'moderator:manage:warnings',
  'moderator:read:automod_settings',
  'moderator:read:blocked_terms', 'moderator:read:chat_settings',
  'moderator:read:chatters', 'moderator:read:followers', 'moderator:read:guest_star',
  'moderator:read:shield_mode', 'moderator:read:shoutouts',
  'moderator:read:suspicious_users', 'moderator:read:unban_requests',
  'user:edit', 'user:edit:broadcast', 'user:read:blocked_users',
  'user:read:broadcast', 'user:read:chat', 'user:read:email', 'user:read:follows',
  'user:read:subscriptions', 'user:read:whispers', 'user:write:chat',
  'user:manage:blocked_users', 'user:manage:whispers',
];

// Twitch has no `channel:read:emotes` (emote scopes are `user:read:emotes`,
// already covered by the Helix specs) and no `moderator:read:whispers` (it is
// `user:read:whispers`). Both were requested anyway, and Twitch rejects the
// whole device-code request when one scope is unknown: 400
// "invalid scope requested", so no user could log in at all. A name that Twitch
// does not list is a bug here, not a permission the user declines — check any new
// scope against dev.twitch.tv/docs/authentication/scopes.

// Every scope the Helix registry can need, plus the EventSub/chat ones above.
// Fixed at startup so a tier change never forces a re-login.
const HELIX_SPEC_SCOPES = [...new Set(HELIX_SPECS.flatMap((spec) => specScopes(spec)))].sort();

// A mock server never validates tokens, but Twurple checks the scopes on the
// token it is given and falls back to the real validate endpoint when the scope
// list is unknown, so the mock provider has to claim a full set up front.
const TWITCH_SCOPES = [...new Set([...CORE_SCOPES, ...HELIX_SPEC_SCOPES])].sort();

// Twurple normally falls back to an app token for unscoped Helix calls.
class PublicAuthProvider extends RefreshingAuthProvider {
  constructor(clientId: string, private readonly userId: string) {
    // Twurple 7 requires a string in its types, but omits undefined query parameters.
    super({ clientId, clientSecret: undefined! });
  }

  override getAnyAccessToken() {
    return super.getAnyAccessToken(this.userId);
  }

  override async getAppAccessToken(): Promise<never> {
    throw new Error('This Twitch operation requires a Confidential app with a Client Secret');
  }
}

module.exports = function (RED: NodeAPI) {

  const scopes = TWITCH_SCOPES.join(' ');

  // The endpoint picker for the twitch-api node: every registry entry in an
  // enabled tier.
  RED.httpAdmin.get('/twitch-eventsub/helix/endpoints', (_req: any, res: any) => {
    const tiers = enabledTiers((RED as any).settings);
    const endpoints = HELIX_SPECS.filter((spec) => tiers.indexOf(specTier(spec)) !== -1).map(
      serializeEndpoint
    );
    res.json({ tiers, endpoints });
  });

  // --- Auth endpoints for Device Code Flow ---

  const canLogin = RED.auth.needsPermission('flows.write');
  RED.httpAdmin.post('/twitch-eventsub/auth/device', canLogin, async (req: any, res: any) => {
    const { client_id } = req.body;
    if (!client_id) {
      res.status(400).json({ error: 'Missing client_id' });
      return;
    }
    try {
      const params = new URLSearchParams({ client_id, scopes });
      const response = await fetch('https://id.twitch.tv/oauth2/device', {
        method: 'POST',
        body: params,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      res.status(response.status).json(await response.json());
    } catch (error) {
      res.status(500).json({ error: safeErrorMessage(error) });
    }
  });

  RED.httpAdmin.post('/twitch-eventsub/auth/token', canLogin, async (req: any, res: any) => {
    const { client_id, device_code } = req.body;
    try {
      const params = new URLSearchParams({
        client_id,
        device_code,
        scopes,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      });
      const response = await fetch('https://id.twitch.tv/oauth2/token', {
        method: 'POST',
        body: params,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      const data = await response.json();
      if (!response.ok) {
        res.status(response.status).json(data);
        return;
      }
      const user = await fetchTwitchUser(data.access_token, client_id);
      res.set('Cache-Control', 'no-store').json({
        token: {
          accessToken: data.access_token,
          refreshToken: data.refresh_token,
          expiresIn: data.expires_in,
          obtainmentTimestamp: Date.now(),
        },
        twitch_user_id: user.id,
        twitch_user_login: user.login,
      });
    } catch (error) {
      res.status(500).json({ error: safeErrorMessage(error) });
    }
  });

  async function fetchTwitchUser(accessToken: string, clientId: string) {
    const res = await fetch('https://api.twitch.tv/helix/users', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Client-Id': clientId,
      },
    });
    const json = await res.json();
    if (!res.ok || !json.data?.length) throw new Error('Failed to fetch Twitch user');
    return { id: json.data[0].id as string, login: json.data[0].login as string };
  }

  // --- Config node ---

  // Merged with the class below to add the Node-RED runtime members (on/status/
  // log/error/…) that createNode copies onto the instance.
  interface TwitchApiConfig extends Node {}

  class TwitchApiConfig {
    config: TwitchApiConfigProps;
    declare credentials: TwitchApiCredentials;
    apiClient?: ApiClient;
    private authProvider?: AuthProvider;
    eventsubService?: TwitchEventsubService;
    // Null-prototype maps: the keys are node ids, and a plain object would let a
    // key like "__proto__" resolve to Object.prototype.
    nodeListeners: { [key: string]: any } = Object.create(null);
    currentStatus: Status = { fill: 'grey', shape: 'ring', text: 'Connecting...' };
    authReady = false;
    userId?: string;
    mockServerPort?: number;

    private authInitPromise?: Promise<void>;

    constructor(config: TwitchApiConfigProps) {
      RED.nodes.createNode(this as any, config as any);
      this.config = config;

      this.on('close', (done: () => void) => {
        this.takedown().then(done);
      });
    }

    async initAuth(): Promise<void> {
      if (this.authReady) return;
      if (this.authInitPromise) return this.authInitPromise;

      this.authInitPromise = this._doAuth().finally(() => {
        this.authInitPromise = undefined;
      });

      return this.authInitPromise;
    }

    private async _doAuth(): Promise<void> {
      const mockPort = this.parseMockServerPort();

      if (mockPort) {
        await this._initMockAuth(mockPort);
        return;
      }

      const { twitch_token, twitch_refresh_token, twitch_client_secret } = this.credentials;
      const { twitch_client_id, twitch_user_id } = this.config;

      if ((!twitch_token && !twitch_refresh_token) || !twitch_user_id) {
        this.updateStatus({ fill: 'yellow', shape: 'ring', text: 'Waiting for Twitch login…' });
        return;
      }

      try {
        const authProvider = twitch_client_secret
          ? new RefreshingAuthProvider({ clientId: twitch_client_id, clientSecret: twitch_client_secret })
          : new PublicAuthProvider(twitch_client_id, twitch_user_id);

        const token = twitch_token ? JSON.parse(twitch_token) : {
          accessToken: '', refreshToken: twitch_refresh_token, expiresIn: 0, obtainmentTimestamp: 0,
        };
        let expectedToken = twitch_token;
        let expectedLegacy = twitch_refresh_token;
        let refreshToken = token.refreshToken;
        let warned = false;

        // Register before addUserForToken, which can refresh during startup.
        authProvider.onRefresh((userId, token) => {
          if (userId !== twitch_user_id || !token.refreshToken) return;
          const saved = RED.nodes.getCredentials(this.config.id) as TwitchApiCredentials;
          // A previous provider must not overwrite a replacement login.
          if (!saved || saved.twitch_token !== expectedToken || saved.twitch_refresh_token !== expectedLegacy) return;
          const updated = { ...saved, twitch_token: JSON.stringify(token) };
          delete updated.twitch_refresh_token;
          const rotated = token.refreshToken !== refreshToken;
          refreshToken = token.refreshToken;
          expectedToken = updated.twitch_token;
          expectedLegacy = undefined;
          this.credentials = { ...updated };
          RED.nodes.addCredentials(this.config.id, updated).then(() => {
            if (rotated && !warned) {
              warned = true;
              this.warn('Twitch refresh token changed. Deploy before restarting Node-RED to save it.');
            }
          }).catch(() => this.error('Could not save Twitch credentials'));
        });

        authProvider.onRefreshFailure(() => {
          this.authReady = false;
          this.authProvider = undefined;
          this.apiClient = undefined;
          this.updateStatus({ fill: 'red', shape: 'ring', text: 'Token refresh failed — re-authenticate' });
        });

        const userId = await authProvider.addUserForToken(token, [twitch_user_id]);
        if (userId !== twitch_user_id) throw new Error('Twitch account changed. Log in again and deploy.');

        this.userId = userId;
        this.authProvider = authProvider;
        this.apiClient = new ApiClient({ authProvider });
        this.authReady = true;
        this.log('Auth ready');
        this.updateStatus({ fill: 'yellow', shape: 'ring', text: 'Authenticated, subscribing…' });
      } catch (e: any) {
        this.updateStatus({ fill: 'red', shape: 'ring', text: `Auth failed: ${safeErrorMessage(e)}` });
        throw e;
      }
    }

    private parseMockServerPort(): number | undefined {
      const raw = (this.config.twitch_mock_server_port ?? '').trim();
      if (!raw) return undefined;

      const port = Number(raw);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        this.updateStatus({ fill: 'red', shape: 'ring', text: `Bad mock server port: ${raw}` });
        return undefined;
      }

      return port;
    }

    private async _initMockAuth(mockPort: number): Promise<void> {
      const userId = this.config.twitch_mock_user_id || this.config.twitch_user_id;

      if (!userId) {
        this.updateStatus({ fill: 'yellow', shape: 'ring', text: 'Mock server needs a user ID' });
        return;
      }

      try {
        const authProvider = new MockAuthProvider(
          this.config.twitch_client_id || 'mock-client-id',
          userId,
          TWITCH_SCOPES,
          this.config.twitch_mock_token || undefined
        );

        this.userId = userId;
        this.mockServerPort = mockPort;
        this.authProvider = authProvider;
        this.apiClient = new ApiClient({ authProvider, mockServerPort: mockPort });
        this.authReady = true;
        this.log(`Mock server on port ${mockPort} as user ${userId}`);
        this.updateStatus({ fill: 'blue', shape: 'ring', text: `Mock server :${mockPort}` });
      } catch (e: any) {
        this.updateStatus({ fill: 'red', shape: 'ring', text: `Mock init failed: ${safeErrorMessage(e)}` });
        throw e;
      }
    }

    async initEventsub(): Promise<void> {
      if (this.eventsubService || !this.apiClient || !this.userId) return;

      this.eventsubService = new TwitchEventsubService(
        this,
        this.userId,
        this.apiClient
      );

      this.eventsubService.onEventCb = (e, subscriptionType) => {
        Object.values(this.nodeListeners).forEach((node) => {
          node.triggerTwitchEvent(e, subscriptionType);
        });
      };

      // Yellow until the subscription succeeds: only the dot below means connected.
      this.updateStatus({ fill: 'yellow', shape: 'ring', text: 'Authenticated, subscribing…' });
      await this.eventsubService.start();
      this.updateStatus({
        fill: 'green',
        shape: 'dot',
        text: `Logged in as ${this.describeUser()}`,
      });
    }

    /**
     * The login is empty for a mock config and the id is all a mock has, so fall back
     * to it rather than printing "Logged in as ".
     */
    private describeUser(): string {
      const login = (this.config.twitch_user_login ?? '').trim();
      const id = (this.userId ?? '').trim();

      if (this.mockServerPort) {
        return `${login || `mock user ${id || 'unknown'}`} (mock :${this.mockServerPort})`;
      }
      if (login && id) return `${login} (${id})`;
      return login || id || 'unknown user';
    }

    async takedown() {
      if (this.eventsubService) {
        await this.eventsubService.stop();
        this.eventsubService = undefined;
      }
      this.apiClient = undefined;
      this.authProvider = undefined;
      this.authReady = false;
      this.updateStatus({ fill: 'grey', shape: 'ring', text: 'Disconnected' });
    }

    /**
     * The token provider built from this node's credentials. Dependent nodes
     * (e.g. the chat connection) use it instead of reaching into the ApiClient.
     */
    getAuthProvider(): AuthProvider | undefined {
      return this.authProvider;
    }

    updateStatus(status: Status) {
      status = { ...status, text: redactStatusText(status.text) };
      this.currentStatus = status;
      // The config node's own status: Node-RED keeps it and republishes it to the
      // editor, which is where the config dialog reads the real connection state
      // from instead of guessing it from the saved fields.
      this.status(status);
      Object.values(this.nodeListeners).forEach((node) => {
        node.status(status);
      });
    }

    addNode(id: string, node: any, subscriptionType: string) {
      this.nodeListeners[id] = node;
      node.status(this.currentStatus);
      this.initAuth()
        .then(async () => {
          if (!this.eventsubService) await this.initEventsub();
          this.eventsubService?.addSubscription(subscriptionType);
        })
        .catch((e) => this.updateStatus({ fill: 'red', shape: 'ring', text: safeErrorMessage(e) }));
    }

    async removeNode(id: string, subscriptionType: string, done: () => void) {
      this.eventsubService?.removeSubscription(subscriptionType);
      delete this.nodeListeners[id];
      if (Object.keys(this.nodeListeners).length === 0) {
        await this.takedown();
      }
      done();
    }
  }

  RED.nodes.registerType('twitch-api-config', TwitchApiConfig as any, {
    credentials: {
      twitch_client_secret: { type: 'password' },
      twitch_token: { type: 'password' },
      twitch_refresh_token: { type: 'password' },
    },
  });
};
