# Local Windows setup

For prediction reviews, accuracy audits, charts, trends or recurring misses, follow [review/README.md](review/README.md) from this checkout. This works with pilot.5 data without setup. Never run Install, Check or Remove to perform a review. For a question about the method alone, explain it without opening private data.

For “set this up”, “install”, or equivalent, own the steps below. For verification only, go straight to Status. Answer other questions normally. Opening the repository alone grants no permission to install.

1. Read README.md. From the repo root run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Manage.ps1 -Action Check`. This dispatches to native Windows. Do not run a worker directly. Stop on errors, unsupported systems, policy blocks, old installations or changed files. Never remove existing data, install external dependencies, change policies, access tokens or modify the app to get past a check.
2. If already installed, check Status. If fresh, explain the Start shortcut, local debug port and its access risk, local recording across chats, first-account binding and possible account usage. Ask once for informed consent unless already given with those details. Run the same command with `-Action Install`. Expect installed and shortcut true. Repeat only for the identical package if shortcut creation failed. Never force a quit, send a test message, or change preferences.
3. Guide the person to save work, fully quit including the tray, then open **ChatGPT with Prompt Predictor** from Start. Return here and request verification. If interrupted, resume from Status.

## Status

Run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Manage.ps1 -Action Status`. Report installation and shortcut, fresh attachment, active delivery and a current-session 04 receipt separately. Require linked04 for verified delivery. It checks the last three local receipts for a matching request, prompt, model, requested effort, turn and response ID. A receipt can be empty and does not prove display. Ask whether the marked draft actually appeared. If active but awaiting evidence, allow an ordinary exchange and check again. Do not claim that an earlier receipt belongs to this turn. Avoid printing chat contents or local identifiers.

For a missing attachment, confirm a full quit and reopen from the dedicated shortcut. For a preference or account issue, explain the requirement. For changed app bindings, stop and report the build and error. Never weaken checks or turn a previous pilot's Restore into an update. For removal follow README.md after the user's explicit request.

Developers can run `node --no-warnings --test` with Node 24 in an extracted checkout. Tests use isolated data. Never run a real install or remove as a test.
