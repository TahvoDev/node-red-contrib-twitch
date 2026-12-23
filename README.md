# node-red-contrib-twitch

Node-RED nodes for Twitch: EventSub events, the Helix REST API and chat over IRC, sharing a single `twitch-api-config` account node.
Not officially endorsed by Twitch 

<img width="309" height="741" alt="image" src="https://github.com/user-attachments/assets/ce6b67f3-eac6-4743-a2e5-783b1dd6b044" />


> **AI Disclosure**
> Contains AI generated code. I've done agent reviews, spot checks, and made efforts to reduce the bloat - but wouldn't consider it battle-tested yet. 

## Connect a Twitch account

1. Register a **Confidential** app in the [Twitch Developer Console](https://dev.twitch.tv/console/apps). For device login you can use `http://localhost:3000` as the redirect URL.
2. Enter the app’s **Client ID** and **Client Secret** in the Node-RED Twitch account.
3. Select **Log in with Twitch**, approve the code on Twitch, save the account and deploy.

Node-RED saves the client secret and refresh token on deploy. If Twitch changes the token and you restart before deploying, you may need to log in again.

## Credits

- Twitch EventSub for Node-RED: [xurei/node-red-contrib-twitch-eventsub](https://github.com/xurei/node-red-contrib-twitch-eventsub/tree/master)
- [Twurple](https://www.npmjs.com/package/@twurple/api)
- Icons: [Bootstrap Icons](https://icons.getbootstrap.com/) (MIT)
