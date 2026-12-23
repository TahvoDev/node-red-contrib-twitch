# node-red-contrib-twitch

Node-RED nodes for Twitch: EventSub events, the Helix REST API and chat over IRC, sharing a single `twitch-api-config` account node.
Not officially endorsed by Twitch 

<img width="309" height="741" alt="image" src="https://github.com/user-attachments/assets/ce6b67f3-eac6-4743-a2e5-783b1dd6b044" />


> **AI Disclosure**
> Contains AI generated code. I've done agent reviews, spot checks, and made efforts to reduce the bloat - but wouldn't consider it battle-tested yet. 

## Connect a Twitch account

1. Register a **Confidential** app in the [Twitch Developer Console](https://dev.twitch.tv/console/apps). For device login you can use `http://localhost:3000` as the redirect URL.
2. Enter the app’s **Client ID** and **Client Secret** in the Node-RED Twitch account.
3. Select **Login with Twitch**, approve the code on Twitch, save the account and deploy.

**Upgrading from a Public app?** Replace the Client ID with the one from a Confidential app, enter its secret, and log in again before deploying. Local mock mode still works without Twitch credentials.

**Deploy before restarting if the node reports a refresh token change.** [Twitch may replace refresh tokens](https://dev.twitch.tv/docs/authentication/refresh-tokens/). Node-RED updates password credentials in memory and writes them to disk on deploy. Restarting first may require another login.

## Credits

- Twitch EventSub for Node-RED: [xurei/node-red-contrib-twitch-eventsub](https://github.com/xurei/node-red-contrib-twitch-eventsub/tree/master)
- [Twurple](https://www.npmjs.com/package/@twurple/api)
- Icons: [Bootstrap Icons](https://icons.getbootstrap.com/) (MIT)
