# node-red-contrib-twitch

Node-RED nodes for Twitch: EventSub events, the Helix REST API and chat over IRC, sharing a single `twitch-api-config` account node.
Not officially endorsed by Twitch 

<img width="309" height="741" alt="image" src="https://github.com/user-attachments/assets/ce6b67f3-eac6-4743-a2e5-783b1dd6b044" />


> **AI Disclosure**
> Contains AI generated code. I've done agent reviews, spot checks, and made efforts to reduce the bloat - but wouldn't consider it battle-tested yet. 

## Connect Twitch to a self-hosted Node-RED instance

1. Register your own free app in the [Twitch Developer Console](https://dev.twitch.tv/console/apps) and choose **Public** as its Client Type. If the console requires an OAuth Redirect URL, enter `http://localhost`. Device login uses Twitch's activation page.
2. Open your Twitch account configuration in Node-RED. Enter your app's **Client ID** and leave **Client Secret** blank. If you're switching an existing configuration to a Public app, clear its saved secret.
3. Select **Login with Twitch**, open the activation link, and approve access on Twitch. Save the account configuration and deploy.

Node-RED saves encrypted refresh-token updates under `twitch-public-tokens` in its user directory. Keep that directory on persistent storage when running in a container. If Twitch expires or revokes the authorization, log in again and deploy.

For an existing **Confidential** app, keep its Client ID and Client Secret in the configuration. Twitch endpoints that require an app access token, such as certain Extensions operations, still require a Confidential app. [Twitch OAuth flows](https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/)

## Credits

- Twitch EventSub for Node-RED: [xurei/node-red-contrib-twitch-eventsub](https://github.com/xurei/node-red-contrib-twitch-eventsub/tree/master)
- [Twurple](https://www.npmjs.com/package/@twurple/api)
- Icons: [Bootstrap Icons](https://icons.getbootstrap.com/) (MIT)
