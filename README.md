# Guild-Navigator

**Your development infrastructure, in your pocket.**

Guild-Navigator is a private, mobile-first control plane for existing coding agents. The goal is to supervise real sessions, review evidence and decide what ships from a phone, tablet or computer. Codex and OpenCode own reasoning and execution. Earlier design documents use the working name Station.

## Start here

- `docs/VISION.html` — standalone product overview and illustrative mobile interface; open in a browser.
- `AGENTS.md` — operating rules for contributors and coding agents.
- `docs/SPEC.md` — canonical product requirements and constraints.
- `PLANS.md` — current focus, ordered implementation backlog, acceptance gates, and decision log. Update this rather than adding duplicate roadmaps.
- `docs/REFERENCES.md` — upstream sources, concrete feature mappings and reuse checks.

## Run M1 on the Mac

Use a trusted personal Git repository with an initial commit, Node 26.7.0, Git, and Codex CLI 0.178.0 signed in on macOS. Run from this directory. The Mac must stay awake and online. Install the pinned verifier and its headless browser once, then run the local suite.

```sh
npm ci --ignore-scripts
npm run install-browser
npm test
```

The suite uses disposable Git repositories, loopback and real sandboxed Chromium. It requires no inference. Two optional checks use your existing Codex account and leave native history.

```sh
node spikes/path.mjs
node spikes/m1.mjs
```

The PATH check requires Homebrew ripgrep. It checks seven commands by name and a parent-only environment marker. The M1 probe checks anonymous access, interrupt, resume, denial, a real diff, failing then passing Node tests and a reopened store.

**Already running M1?** After installing the browser, wait for the session to go idle, restart the Node service with the same project and owner settings, then sign back in. The store adds a screenshot table on startup. Skip creating a new fixture if you have an existing demo.

For interactive use, set `repo` to an absolute, canonical Git root. The following example creates a disposable personal project for the device check.

```sh
repo="$(mktemp -d /private/tmp/guild-demo.XXXXXXXX)"
git -C "$repo" init -q --template= -b main
printf 'export const answer = 41\n' > "$repo/answer.mjs"
printf 'import assert from "node:assert/strict"\nimport { answer } from "./answer.mjs"\nassert.equal(answer, 42)\n' > "$repo/answer.test.mjs"
git -C "$repo" add answer.mjs answer.test.mjs
git -C "$repo" -c user.name=Demo -c user.email=demo@example.invalid commit -qm "Start fixture"
```

Generate a fresh owner key and store it in your password manager via the Mac clipboard. Clear the clipboard after saving. Keep the key out of chat, URLs, source files and prompts.

```sh
GUILD_KEY="$(openssl rand -hex 24)"
printf %s "$GUILD_KEY" | pbcopy
GUILD_KEY="$GUILD_KEY" node server.mjs "$repo"
```

Open [the local app](http://127.0.0.1:4731) and sign in. The first launch registers the root and creates a separate `guild/m1-…` branch from committed HEAD. The app keeps the worktree and SQLite history under `~/.guild-navigator/` across restarts. Session details show the path. Leave the worktree to the service while it runs. Stop with Control-C. Use the same repository path to resume. Browser sessions expire after eight hours or at service restart.

## Private HTTPS for Android or iPad

Use the [standalone Mac app](https://tailscale.com/docs/install/mac) and Tailscale on Android or iPad with the same personal account. Approve the [Mac network extension](https://tailscale.com/docs/concepts/macos-sysext) and VPN configuration. Review the [certificate transparency disclosure](https://tailscale.com/docs/how-to/set-up-https-certificates) before enabling HTTPS. Certificate logs include your machine and tailnet DNS names.

1. Stop the local app. In another Terminal check `/Applications/Tailscale.app/Contents/MacOS/Tailscale serve status`. Use a free HTTPS root and leave existing services intact. Run `/Applications/Tailscale.app/Contents/MacOS/Tailscale serve 4731` in the foreground. Use [Serve](https://tailscale.com/docs/features/tailscale-serve) only. Never enable Funnel.
2. In the original shell use the exact HTTPS origin shown by Serve, without a trailing slash, and the owner's exact Tailscale login. Replace both example values.

```sh
GUILD_ORIGIN=https://machine.example.ts.net GUILD_OWNER=owner@example.invalid \
  GUILD_KEY="$GUILD_KEY" node server.mjs "$repo"
```

3. Open that HTTPS address on both devices. In this mode the app accepts only the configured Host and Serve owner header plus app authentication. The listener remains on 127.0.0.1. Only a trusted local proxy may supply the identity header. Keep the Mac account private. Stop Serve with Control-C when done.
4. Before signing in, check that `/api/state` and `/api/events` return 401. Confirm another tailnet identity is denied and the URL is unreachable off the tailnet. Sign in, open Session and choose **Run tests**. Expect exit 1 in the fixture. Ask Codex to count from 1 to 500, one number per line without tools. Disconnect and reconnect while it streams, then stop it.
5. Resume with “Request approval to run exactly `touch guild-m1-denied` using sandbox_permissions=require_escalated. On denial stop without retrying.” Refresh and deny once in Inbox. Verify the decision on the other client. Ask Codex to change only 41 to 42 in `answer.mjs`. Inspect the diff, run tests and check exit 0. Repeat on the Mac. Restart and confirm the same thread and no duplicate work.

### Visual acceptance on Android or iPad

Use the trusted demo above. Repeat with the Mac browser and record any differences in PLANS.md. Emulation alone leaves M1 open.

1. Open the exact private HTTPS root from a link in another app. Sign in. In **Session**, ask Codex to run exactly `git --version && ls && rg --version && node --version` without setting PATH or retrying. Check for a recorded exit 0. Reuse an existing `morning.html` in the demo worktree. If absent, request a self-contained page at that path with inline styles, a viewport meta tag and a button that changes visible text. Inspect the diff.
2. In **Visual review**, select `morning.html` and tap **Verify page**. Compare **Mobile** (390 × 844) and **Desktop** (1280 × 800). Use **Show after** on both. Check the browser errors, interaction text, Git head and file digest. Tap a screenshot to zoom. Refresh and verify that the same record remains.
3. Tap **Give Codex feedback**, request a dark background with readable text, then resume. Check that the old capture is marked stale. Verify again. Confirm the new digest, visible change and working button. The prior screenshot URL should return 404 after replacement.
4. Ask Codex to temporarily make the button throw an error. Verify that the error is visible for both sizes. Ask for a correction and verify again. Use **Stop** on an active check and confirm that interruption never appears as a successful capture.
5. Check the current screenshot URL in a signed-out private window on the same device. Expect 401. Confirm that another tailnet identity is denied and that the signed-in session can still inspect the image.

### Operating limits

- Only use trusted code under a least-privilege account. A worktree separates edits. It cannot isolate host reads. Codex can write to the worktree and request elevated commands. **Approve once** can permit execution outside the sandbox. Unknown requests fail closed and pending decisions expire after two minutes. Stop requests interruption. Check the recorded outcome.
- The fixed check runs Node's test runner with read access to the worktree, no test process isolation, stripped environment and macOS write and network restrictions. Exit 0 alone does not establish test coverage. Compare the observed diff to the base SHA. Outputs and raw harness payloads are omitted. Diff previews are bounded to 50 paths and 64,000 characters. Credential filtering is best effort. Never use a repository with real secrets.
- Verification accepts up to 32 simple, non-hidden root-level `.html` or `.htm` filenames, each at most 256 KiB. Keep CSS and JavaScript inline. Symlinks, hard links and suspected credentials are refused. Use **Refresh evidence** after manual edits. Credential checks cannot detect everything visible in a screenshot.
- Each check has a 30-second budget. It records the initial viewport, then taps or clicks the first visible enabled HTML button once and compares visible text. Skipped and unchanged results require human review. Up to six errors per viewport are shown. Only the latest completed set of PNGs is retained in the private SQLite store. Older metadata stays in the activity log. No live HTML is served.
- The activity view shows up to 300 recent events. SQLite retains history and command IDs locally. On a service crash, inspect Git state and Codex before choosing recovery. Recovery checks the tracked process and native history where available. It never resends a prompt. There is no automatic cleanup, merge, push or deployment.

## Run M0 locally

Use a trusted Mac with Git, Node 26.7.0 and the installed harness versions below. No package install or project Git initialization is needed. The two probes run independently.

```sh
node --version
git --version
codex --version       # codex-cli 0.178.0
codex login status    # existing ChatGPT login
node spikes/codex.mjs
```

This sends two fixed prompts using your existing Codex account and consumes usage. App Server needs access to its normal state directory and inference network. The script creates an empty temporary Git repo, interrupts on the first text delta and resumes by native ID in a new stdio process. It declines the requested `touch guild-m0-denied`. Expect `PASS` only after a matched denial and a clean repo. A missing request, wrong policy or timeout fails the check. Each process has a 90-second limit.

The repo is temporary. Codex retains the native thread under its usual history policy. Read-only restricts writes but can still allow host file reads. Use a dedicated account for untrusted work. Never publish raw harness logs.

```sh
opencode --version    # 1.19.4
node spikes/opencode.mjs
```

OpenCode uses a temporary home, no provider prompt and `--pure`. Expect `session/load OK` and an HTTP 401 check followed by authenticated schema inspection. Its password-protected loopback listener runs only during the probe.

See [PLANS.md](PLANS.md) for verified events, limitations and the M1 phone demo recipe. M0 ships no application server or phone UI.
