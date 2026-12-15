# iBoss Stat Page

This repository contains the browser interface for the iBoss partner workspace. GitHub Pages serves the dashboard from `ops/` at `https://intelligent-group.github.io/iboss-stat-page/`.

Private account data and authorization are handled by the separate application API. No private records, source transcripts, credentials, or server code are bundled in this repository. Each user signs in with their approved email and password. The browser keeps its bearer session only in memory. Refreshing the page requires signing in again.

## Workspace

**Refresh now** keeps the current session and filters, rereads the workspace, and checks a connected iBoss account for administrators. The page checks for new saved data every minute. Source timestamps reflect their own checks. Google Sheet and provisioning notice imports run independently each morning.

Requests and Next steps share the same authenticated response. Only current pending and ambiguous submissions generate verification work. Customer demos, access and rollout follow-ups appear separately. An account with access to both tabs can open an individual response from Next steps.

Under **Admin · Access**, select **Add account**, enter the name and email, and choose the role and allowed views. With **Set password now**, enter the same password twice and save. The user can sign in immediately. Choose **Use a one-use setup link** if the user should choose their own password.

For users already listed, select **Set password** on pending accounts or **Reset password** on active accounts. Confirm the email address, enter the new password twice and select **Save password**. This closes the user’s sessions and cancels outstanding links. The user keeps their assigned role and views. Protected administrators use the separate reset link flow.

Share credentials or one-use links privately. The portal does not email them. Access changes take effect on the next API request. Revocation invalidates sessions and setup links.

## Build

```sh
npm ci
npm run build
```

Vite builds the client sources in `src/` into `ops/`. The public assets include the official iBoss logo. Password setup links carry a one-use token in the URL fragment, which the application clears immediately and holds only in memory until password setup is submitted.

## Publish

GitHub Pages is configured to serve the root of `gh-pages`. After verifying a build, publish `ops/`:

```sh
git push origin main
git subtree push --prefix ops origin gh-pages
```

Passwords accept 6–128 characters with no complexity rules. Permanent passwords open the dashboard directly and do not have a temporary expiry. If an administrator explicitly issues a temporary password, it expires after 24 hours and grants only a one-hour password-change session. An administrator can also make an existing password permanent without changing it.

The API origin is configured in `src/lib/api.ts`. API permissions are enforced on the server. Partner, owner, and administrator views in the browser do not grant access by themselves.
