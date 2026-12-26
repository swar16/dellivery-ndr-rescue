# Five-minute scheduler

Use Cloudflare Workers Free to trigger polling and reminders while the app is closed. The scheduled Worker sends an authenticated `POST /api/jobs` every five minutes and exposes no public route.

Set `JOB_SECRET` in the app's production environment. From the repository root, replace the example origin with your public HTTPS origin without a trailing slash. Enter the same secret at the prompt.

```sh
cd deploy
npx wrangler login
npx wrangler deploy --var APP_ORIGIN:https://your-app.vercel.app
npx wrangler secret put JOB_SECRET
```

Include the origin flag on each redeploy. Check Cloudflare's Cron Events for a successful invocation. [Trigger changes can take up to 15 minutes](https://developers.cloudflare.com/workers/configuration/cron-triggers/).
