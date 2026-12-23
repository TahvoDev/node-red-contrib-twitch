import { accessTokenIsExpired, type AccessTokenWithUserId, type AuthProvider } from '@twurple/auth';
import { extractUserId, type UserIdResolvable } from '@twurple/common';

const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
const VALIDATE_URL = 'https://id.twitch.tv/oauth2/validate';

class TwitchLoginRequired extends Error {
  constructor() {
    super('Twitch authorization expired or was revoked. Log in again and deploy.');
  }
}

/** One Twitch user grant shared by the API, EventSub and IRC clients. */
export class PublicAuthProvider implements AuthProvider {
  private token?: AccessTokenWithUserId;
  private refreshInFlight?: Promise<AccessTokenWithUserId>;
  private validationInFlight?: Promise<void>;
  private validationTimer?: ReturnType<typeof setInterval>;
  private tokenToSave?: string;
  private loginRequired = false;
  private stopped = false;

  constructor(
    readonly clientId: string,
    private readonly userId: string,
    private refreshToken: string,
    private readonly saveRefreshToken: (token: string) => void,
    private readonly onInvalid: (error: Error) => void,
    private readonly onValidationError: (error: unknown) => void
  ) {}

  async start(): Promise<void> {
    await this.validate();
    this.checkSession();
    if (!this.validationTimer) {
      this.validationTimer = setInterval(() => {
        void this.validate().catch((error) => {
          if (!this.stopped && !this.loginRequired) this.onValidationError(error);
        });
      }, 60 * 60 * 1000);
      this.validationTimer.unref();
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.validationTimer);
    await Promise.allSettled([this.refreshInFlight, this.validationInFlight]);
    this.savePendingToken();
  }

  getCurrentScopesForUser(user: UserIdResolvable): string[] {
    return extractUserId(user) === this.userId ? (this.token?.scope ?? []) : [];
  }

  async getAccessTokenForUser(
    user: UserIdResolvable, ...scopeSets: Array<string[] | undefined>
  ): Promise<AccessTokenWithUserId | null> {
    if (extractUserId(user) !== this.userId) return null;
    const token = await this.getAnyAccessToken();
    for (const scopes of scopeSets) {
      if (scopes?.length && !scopes.some((scope) => token.scope.includes(scope))) {
        throw new Error(`Twitch authorization is missing a required scope (${scopes.join(', ')})`);
      }
    }
    return token;
  }

  getAccessTokenForIntent(intent: string, ...scopeSets: Array<string[] | undefined>) {
    return this.getAccessTokenForUser(intent, ...scopeSets);
  }

  async getAnyAccessToken(): Promise<AccessTokenWithUserId> {
    this.checkSession();
    if (this.refreshInFlight) return this.refreshInFlight;
    this.savePendingToken();
    if (this.token && !accessTokenIsExpired(this.token)) return this.token;
    return this.refreshAccessTokenForUser(this.userId);
  }

  async refreshAccessTokenForUser(user: UserIdResolvable): Promise<AccessTokenWithUserId> {
    this.checkSession();
    if (extractUserId(user) !== this.userId) throw new Error('Unknown Twitch user');
    this.refreshInFlight ??= this.refresh().finally(() => { this.refreshInFlight = undefined; });
    return this.refreshInFlight;
  }

  refreshAccessTokenForIntent(intent: string) {
    return this.refreshAccessTokenForUser(intent);
  }

  private checkSession(): void {
    if (this.stopped) throw new Error('Twitch account is disconnected');
    if (this.loginRequired) throw new TwitchLoginRequired();
  }

  private invalidate(): never {
    const error = new TwitchLoginRequired();
    if (!this.stopped) {
      this.loginRequired = true;
      clearInterval(this.validationTimer);
      this.onInvalid(error);
    }
    throw error;
  }

  private savePendingToken(): void {
    if (this.tokenToSave) {
      this.saveRefreshToken(this.tokenToSave);
      this.tokenToSave = undefined;
    }
  }

  private async refresh(): Promise<AccessTokenWithUserId> {
    this.savePendingToken();
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: this.clientId,
        grant_type: 'refresh_token',
        refresh_token: this.refreshToken,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 400 || response.status === 401) this.invalidate();
    if (!response.ok) throw new Error(`Twitch token refresh failed (HTTP ${response.status})`);

    const data = await response.json();
    if (typeof data.refresh_token !== 'string' || !data.refresh_token) {
      throw new Error('Twitch did not return a refresh token');
    }
    this.refreshToken = this.tokenToSave = data.refresh_token;
    this.savePendingToken();
    if (!data.access_token || !Array.isArray(data.scope) || !Number.isFinite(data.expires_in)) {
      throw new Error('Twitch returned an incomplete access token');
    }
    return (this.token = {
      userId: this.userId,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      scope: data.scope,
      expiresIn: data.expires_in,
      obtainmentTimestamp: Date.now(),
    });
  }

  private validate(): Promise<void> {
    this.validationInFlight ??= this.validateToken().finally(() => { this.validationInFlight = undefined; });
    return this.validationInFlight;
  }

  private async validateToken(): Promise<void> {
    const { accessToken } = await this.getAnyAccessToken();
    this.checkSession();
    const response = await fetch(VALIDATE_URL, {
      headers: { Authorization: `OAuth ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401) this.invalidate();
    if (!response.ok) throw new Error(`Twitch token validation failed (HTTP ${response.status})`);
    const data = await response.json();
    if (data.client_id !== this.clientId || data.user_id !== this.userId) this.invalidate();
  }
}
