# Agent tracker

Your web and phone dashboard for the agents. It shows every task live (planning, coding, waiting for you, failed), lets you approve plans and merge PRs with one tap, and sends render jobs to your PC.

```
Orchestrator (GitHub Actions) ──webhook──▶ Supabase "ingest" ──▶ database ──live──▶ app (Netlify)
App buttons ──▶ Supabase "action" ──▶ GitHub: comment /approve, /revise, /code · merge PR
App "Render" ──▶ Supabase "action" ──▶ GitHub render-farm repo ──▶ your PC's runner (pulls the job)
```

- **Supabase (free):** database, sign-in, live updates and two small server functions. All GitHub tokens live here, never in the app.
- **Netlify (free, commercial use allowed):** serves the app's static files. No secrets.
- **Your PC:** only reachable through one private repo, `render-farm`. See the `render-farm` folder's README.

Cost: $0.

---

## 1. Supabase (15 min)

1. Create a project at supabase.com (free plan). Pick a region near you and save the database password.
2. **SQL Editor → New query**: paste all of `supabase/migrations/001_tracker.sql` and click **Run**. Then run this with your own email:
   ```sql
   insert into public.allowed_users (email) values ('you@example.com');
   ```
   Only emails in this table can see or do anything, even if someone else signs up.
3. **Project Settings → API**: copy the **Project URL** and the **anon public** key. You need them in step 3.

## 2. Server functions and secrets (15 min)

You need two new fine-grained GitHub tokens (GitHub → Settings → Developer settings → Fine-grained tokens). Keep them separate from the agents' `AGENT_GH_TOKEN`:

| Token | Repositories | Permissions |
|---|---|---|
| `GITHUB_TOKEN` (tracker) | Your project repos (not render-farm) | Issues: read/write · Pull requests: read/write · Contents: read/write (for merging) |
| `RENDER_DISPATCH_TOKEN` | **Only** `render-farm` | Actions: read/write · Contents: read |

Make a random webhook secret in PowerShell:

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | % { $_.ToString("x2") })
```

Then, in this folder (Node.js needed; you have it):

```powershell
npx supabase login
npx supabase link --project-ref YOUR-PROJECT-REF        # the id in your Supabase URL
npx supabase secrets set TRACKER_WEBHOOK_SECRET=<random secret>
npx supabase secrets set GITHUB_TOKEN=<tracker token>
npx supabase secrets set RENDER_REPO=YOUR_USER/render-farm
npx supabase secrets set RENDER_DISPATCH_TOKEN=<render token>
npx supabase functions deploy ingest --no-verify-jwt   # checks the webhook secret itself
npx supabase functions deploy action                   # requires a signed-in, allowed user
```

`npx supabase secrets set` asks nothing back, so the tokens don't appear on screen afterwards. Close the window when done.

## 3. The app on Netlify (10 min)

1. Push this folder to a **private** GitHub repo, e.g. `agent-tracker`.
2. Netlify → **Add new site → Import an existing project → GitHub** → pick `agent-tracker`. `netlify.toml` already sets the build.
3. **Site configuration → Environment variables**: add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from step 1.3, then **Deploys → Trigger deploy**.
4. Copy your site address (e.g. `https://sachin-agents.netlify.app`). Then:
   - Supabase → **Authentication → URL Configuration**: set **Site URL** to it and add it under **Redirect URLs**.
   - Lock the functions to your site: `npx supabase secrets set TRACKER_APP_ORIGIN=https://sachin-agents.netlify.app`, then deploy both functions again.

**On your phone:** open the site, sign in with the email link, then **Share → Add to Home Screen** (iPhone, Safari) or **⋮ → Install app** (Android, Chrome).

## 4. Connect the agents (5 min per project repo)

In each project repo that uses the orchestrator, add two secrets:

```powershell
gh secret set TRACKER_WEBHOOK_URL --body "https://YOUR-PROJECT-REF.supabase.co/functions/v1/ingest"
gh secret set TRACKER_WEBHOOK_SECRET      # paste the same random secret
```

`agent.yml` already passes them to the orchestrator. Label an issue `agent` and it appears in the app within seconds.

---

## What the buttons do

| Button | Shown when | What happens |
|---|---|---|
| Approve plan | Plan waiting | Comments `/approve` on the issue → coding starts |
| Revise plan | Plan waiting | Comments `/revise <your text>` → new plan |
| Skip plan | Plan waiting | Comments `/code` |
| Approve & merge | PR waiting | Squash-merges the PR (asks you first) |
| Send back | PR waiting | Comments `/revise Feedback on the PR: …` → new plan → you approve → the same PR is updated |
| Render | Renders page | Asks render-farm to run a preset from `projects.yaml` on your PC |

Every press is recorded in the `actions_log` table.

## Security notes

- The app holds no secrets. The anon key is public by design; database rules only let allowed emails read, and nobody can write from the browser.
- The functions check who you are on every press, only act on repos the tracker already knows, and only send fixed commands (`/approve`, `/revise`, `/code`, merge).
- The webhook only accepts events with the right secret, and ignores repeats.
- The tracker can't run anything on your PC directly. It can only ask render-farm to run a preset you wrote in `projects.yaml`.

## Develop locally

```powershell
cd web
copy .env.example .env.local     # fill in the two values
npm install
npm run dev
```

Tests for the function logic: `npx tsx --test tests/logic.test.ts`
