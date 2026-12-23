# node-red-contrib-twitch

Node-RED nodes for Twitch: EventSub events, the Helix REST API and chat over IRC, sharing a single `twitch-api-config` account node.
Not officially endorsed by Twitch 

<img width="309" height="741" alt="image" src="https://github.com/user-attachments/assets/ce6b67f3-eac6-4743-a2e5-783b1dd6b044" />


> **AI Disclosure**
> Contains AI generated code. I've done agent reviews, spot checks, and made efforts to reduce the bloat - but wouldn't consider it battle-tested yet. 

## Connect a Twitch account

1. Register an app in the [Twitch Developer Console](https://dev.twitch.tv/console/apps). For device login you can use a **Public** app with `http://localhost:3000` as the redirect URL.
2. Enter the Client ID in the Node-RED Twitch account. Leave Client Secret blank for a Public app. For a **Confidential** app, enter the secret too. App-only API operations require a Confidential app.
3. Select **Login with Twitch**, approve the code on Twitch, save the account and deploy.

Node-RED stores the tokens as password credentials. After Twitch rotates a refresh token, the account saves it immediately through Node-RED’s credential store, without a deploy. This uses Node-RED’s internal credential export and storage APIs. If those APIs are unavailable or the save fails, the node logs an error. You may need to log in again after restarting because [Twitch public refresh tokens are single-use](https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/#device-code-grant-flow).

## Credits

- Twitch EventSub for Node-RED: [xurei/node-red-contrib-twitch-eventsub](https://github.com/xurei/node-red-contrib-twitch-eventsub/tree/master)
- [Twurple](https://www.npmjs.com/package/@twurple/api)
- Icons: [Bootstrap Icons](https://icons.getbootstrap.com/) (MIT)
