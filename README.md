# TikTok Wallet Demo

Start the app with `npm start` (default port 3000). You can use a different port with `PORT=3002 npm start`.

TikTok profile lookup checks the exact username and tries TikAPI, TikTok public profile data, TikTok oEmbed, and the TikWM public profile endpoint. TikAPI provides the reliable profile statistics path and requires a key:

```sh
TIKAPI_KEY=your_key PORT=3002 npm start
```

Keep the key in your local environment; do not commit it. Without a working stats provider, the app shows that follower count is unavailable instead of making one up.
