# Prompt Predictor for Codex

Get a suggested next message after a reply. Press **Tab** to edit it, type your own, or ignore it. You decide what to send.

## Start here on Windows 11

1. Open this repository as a **local project** in the Windows ChatGPT desktop app with Codex. A downloaded and extracted copy works too.
2. In a new local chat, say **Set this up**. Codex checks the app and installs the shortcut after your approval. If you prefer a button, run **Set up Prompt Predictor** from project actions when available, or double-click **Setup.cmd**.
3. Save your work, **fully quit ChatGPT** including the tray, then open **ChatGPT with Prompt Predictor** from Windows Start. Use that shortcut each time. You can pin it.
4. Return to this project and say **Verify my predictions**. A first draft can take another ordinary exchange. Look for `[AI draft]` and `[End AI draft]`. If you see “No useful next message suggested.”, ignore it.

The repository can be moved after installation. Opening a folder alone does not install software. A new Windows worktree can run a compatibility check. The app may request permission to run local commands.

## Review your predictions

Ask Codex **Review my predictions for the last seven days. Show daily and weekly trends, recurring misses and what might help.** It reads matched cases, judges them in context and saves an offline report. You can request 1–366 calendar days including today. The first review starts your history. Later reviews add to it without double-counting overlapping days.

Already using pilot.5? Open this newer checkout and ask for a review directly. Keep using your existing shortcut and original installer for setup, status and removal. No reinstall or migration is needed.

Reviews save private conversation excerpts, assessments and charts in `%USERPROFILE%\PromptPredictorReviews`. Codex processes the excerpts you authorize it to review in your signed-in session. No shared database, scheduled grading or automatic prompt changes. [Scoring and privacy](review/README.md)

## Before you approve

This is an independent **Windows pilot** for fresh installs. It requires a signed-in account with composer predictions enabled, eligible local chats, access to GPT-6.3 Astra and the default Codex history location. The reviewed app build is **26.1212.5555.0**. App updates can break compatibility. Fresh teammate setup and first visible use still need verification.

- The shortcut starts the installed app with local debugging on **127.0.0.1:19227**. Other programs on your PC could control the open app through that port. Use only on a trusted, permitted machine.
- The recorder stores draft text, interactions, related messages and identifiers under `%LOCALAPPDATA%\GreyPredictionComposer\capture` across local chats. This history stays on your PC. Use a single account on this Windows profile. The first eligible account is bound by hash for custom predictions. Recording can still observe native drafts after an account change.
- The app requests predictions through your signed-in account using the full [04 prompt](delivery/04.txt) at medium effort. Eligible live and return requests can consume usage. No messages are sent automatically. There is no shared tracker.
- Setup uses the app's bundled runtime. It adds one Start shortcut and a local copy under `%LOCALAPPDATA%\GreyPredictionComposer\app`. It leaves the original shortcut, Windows proxy, certificate store and sign-in startup alone.

## If something goes wrong

Ask Codex to **check Prompt Predictor status**. Installation, active recording, a delivered 04 draft and a visible suggestion are separate checks. A compatibility error means stop and report the app version. Keep any existing pilot or custom installation intact. This package has no migration or upgrade action. Previous pilot users should use the instructions in their original release.

To return to ordinary use, fully quit and open ChatGPT normally. To remove the new shortcut and disable this installation, fully quit, wait about a minute for the recorder to stop, then run this from the extracted project in a separate Windows PowerShell window.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Manage.ps1 -Action Remove
```

Removal retains your local files and history. A later fresh install will stop if it finds those files. Keep them until you have reviewed what to preserve. No automatic cleanup or re-enrollment.

[MIT license](LICENSE) · [Installation and verification details](AGENTS.md)
