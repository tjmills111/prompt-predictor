# Local Windows setup

## Returning users

For “improve Predictor”, “change how it writes” or similar, follow [PREFERENCES.md](PREFERENCES.md). Start with the user's observation. Read conversation history only for an authorized review. Never edit the managed prompt or software to personalize it.

For “what’s new?”, maintenance or an update request, run Status from the installed release’s folder and compare its release with the [public releases](https://github.com/tjmills111/prompt-predictor/releases), including prereleases. If using GitHub’s API, list releases including prereleases and ignore drafts. Read the tagged release notes and instructions. Report current and available versions, meaningful differences and whether that release explicitly supports updating this exact installation while retaining preferences and history. If offline, state that freshness is unknown. A local README alone cannot establish the latest release. Never send local files or settings to GitHub. There is no background update check. Do not use Install, Remove, a Git pull or manual file replacement as an upgrade. Pilot.9 has no updater. If a future release offers one, get approval before applying it.

For prediction reviews, accuracy audits, charts, trends or recurring misses, follow [review/README.md](review/README.md) from this checkout. This works with pilot.5, .6 and .8 data without setup. Never run Install, Check or Remove to perform a review. For a question about the method alone, explain it without opening private data.

## Starting with just a link

Confirm the shell is on the intended Windows 11 desktop account. If it is a cloud, remote or non-Windows session, stop and explain how to open a local Windows Codex chat. Use a fresh, writable local folder outside other projects and sync services. Do not overwrite an existing copy. If the repository is already extracted, use it directly. When a particular version is requested, use that exact tag. Otherwise clone the public repository or use the ZIP and SHA256SUMS.txt from the matching GitHub prerelease. For ZIP downloads verify SHA-256 before extraction. Git and a GitHub login are optional. If a download needs user approval, explain the request. If blocked, give the ZIP link in README.md and the Extract All route. Respect managed-device restrictions.

Work from the folder containing Manage.ps1. Read the local files explicitly even when the chat began elsewhere. Give the user a clickable folder path to return to after quitting. Never run checks from the ZIP viewer or a web preview.

For “set this up”, “install”, or equivalent, own the steps below. For verification only, go straight to Status. Answer other questions normally. Opening the repository alone grants no permission to install.

1. Read README.md. From the repo root run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Manage.ps1 -Action Check`. This dispatches to native Windows. Do not run a worker directly. Stop on errors, unsupported systems, policy blocks, old installations or changed files. Never remove existing data, install external dependencies, change policies, access tokens or modify the app to get past a check.
2. If already installed, check Status. If fresh, explain the Start shortcut, local debug port and its access risk, local recording across chats, first-account binding and possible account usage. Ask once for informed consent unless already given with those details. Run the same command with `-Action Install`. Expect installed and shortcut true. Repeat only for the identical package if shortcut creation failed. Never force a quit, send a test message, or change preferences.
3. Guide the person to save work, fully quit including the tray, then open **ChatGPT with Prompt Predictor** from Start. Return here and request verification. If interrupted, resume from Status. If the same version is installed but its shortcut is missing, explain the issue before offering the identical Install action to recreate it. If another team release is installed, keep its shortcut. Run Status from its original folder or the installed app copy under the normal Windows local application data directory. Never run setup over retained data.

## Status

Run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Manage.ps1 -Action Status`. Report installation and shortcut, fresh attachment, active delivery and a current-session 04 receipt separately. Require linked04 for verified delivery. It checks the last three local receipts for a matching request, prompt, model, requested effort, turn and response ID. A receipt can be empty and does not prove display. Ask whether the marked draft actually appeared. If active but awaiting evidence, allow an ordinary exchange and check again. Do not claim that an earlier receipt belongs to this turn. Avoid printing chat contents or local identifiers.

For a missing attachment, confirm a full quit and reopen from the dedicated shortcut. For a preference or account issue, explain the requirement. For changed app bindings, stop and report the build and error. Never weaken checks or turn a previous pilot's Restore into an update. For removal follow README.md after the user's explicit request.

Developers can run `node --no-warnings --test` with Node 24 in an extracted checkout. Tests use isolated data. Never run a real install or remove as a test.
