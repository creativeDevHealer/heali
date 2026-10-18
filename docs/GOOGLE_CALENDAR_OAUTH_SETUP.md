# Google Calendar connection checklist

The application already starts a standard web-server OAuth flow at
`/api/google-calendar/connect` and receives Google at
`/api/google-calendar/callback`. A Google "app blocked" screen is shown before
our callback runs, so deployment alone cannot clear it.

1. In the Google Cloud project owning `GOOGLE_OAUTH_CLIENT_ID`, enable the
   Google Calendar API and configure the OAuth consent screen's audience,
   branding, support contact, verified domain, privacy policy, and terms.
2. For a test project, add the practitioner's Google account to the test-user
   list. For public use, publish the production app and complete any required
   verification for the requested Calendar scopes. The code requests
   `calendar.freebusy`, `calendar.events`, and `userinfo.email`.
3. Use a **Web application** OAuth client. Add the exact deployed callback URL
   `https://<deployed-domain>/api/google-calendar/callback` to its authorized
   redirect URIs. Set `NEXT_PUBLIC_SITE_URL` on Vercel to the same HTTPS origin,
   without a path or trailing slash. Redeploy after changing it.
4. Keep `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` on the server.
   Do not add `NEXT_PUBLIC_` to either credential.
5. Test with a practitioner account: connect, confirm the account email appears,
   run Sync now, check busy slots, reconnect, then disconnect. Check the
   `/availability?calendar=` outcome and server logs if consent returns.

The local `.env` currently points `NEXT_PUBLIC_SITE_URL` at localhost. That is
appropriate for local testing only; production needs its verified HTTPS domain.

Google references: [OAuth production readiness](https://developers.google.com/identity/protocols/oauth2/production-readiness/policy-compliance), [sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification), [app audience and test users](https://support.google.com/cloud/answer/15549945).
