# Prompt Predictor for Codex

Get a suggested next message after a reply. Press **Tab** to edit it, type your own, or ignore it. You decide what to send.

## Start here on Windows 11

1. In the Windows ChatGPT desktop app, open a **local Codex chat** in an empty local folder. Paste the request below. If this project is already open locally, just say **Set this up**.

   > Install https://github.com/tjmills111/prompt-predictor on this Windows PC. Download v0.2.0-pilot.9 into its own local folder, read README.md and AGENTS.md, and follow them. Check compatibility, explain what gets recorded and ask before installing. Handle the technical steps and tell me how to reopen and verify it.

2. Allow the download and local checks if prompted. Review what the installer changes before saying yes. If downloads are blocked in Codex, [download the Windows ZIP](https://github.com/tjmills111/prompt-predictor/releases/download/v0.2.0-pilot.9/prompt-predictor-v0.2.0-pilot.9.zip), choose **Extract All**, open the extracted folder containing AGENTS.md as a local Codex project and say **Set this up**. You can also double-click **Setup.cmd** there if permitted.
3. Save your work, **fully quit ChatGPT** including the tray, then open **ChatGPT with Prompt Predictor** from Windows Start. Use that shortcut each time. You can pin it.
4. Return to this project and say **Verify my predictions**. A first draft can take another ordinary exchange. Look for `[AI draft]` at the start. The closing note begins with `[End Prompt Predictor draft` and explains how to interpret the draft. If you see “No useful next message suggested.”, ignore it.

Keep the folder for verification, reviews and removal. If you started in another project, return to the same chat or open the downloaded folder directly. A browser, phone, remote session or cloud task cannot install into your local Windows account. Opening a folder alone does not install software.

If the app opens without predictions, save work and quit it from the tray by the Windows clock, then search Start for the full shortcut name above. Closing only the window can leave it running. Ask Codex to check status. If your organization blocks local scripts or debugging, stop and contact IT. Never send anyone your local review folder or chat database to diagnose a problem.

## When you come back

Open the folder you kept as a local Codex project. Ask **Help me improve Predictor** to try [personal preferences](PREFERENCES.md), or **What’s changed since my version?** to check public releases. Pilot.9 uses a generalized v35 prompt. Your optional preferences are included in eligible requests through your signed-in account. You can reset them without reinstalling. No automatic upgrade or background notification.

## Review your predictions

Ask Codex **Review my predictions for the last seven days. Show daily and weekly trends, recurring misses and what might help.** It reads matched cases, judges them in context and saves an offline report. You can request 1–366 calendar days including today. The first review starts your history. Later reviews add to it without double-counting overlapping days.

Already using pilot.5, .6 or .8? Open this newer folder for reviews only. Keep using your existing shortcut and original installer for setup, status and removal. Personal preferences require a fresh pilot.9 installation. Do not uninstall to try to upgrade.

Reviews save private conversation excerpts, assessments and charts in `%USERPROFILE%\PromptPredictorReviews`. Codex processes the excerpts you authorize it to review in your signed-in session. No shared database, scheduled grading or automatic prompt changes. [Scoring and privacy](review/README.md)

## Before you approve

This is an independent **Windows pilot** for fresh installs. It requires a signed-in account with composer predictions enabled, eligible local chats, access to GPT-6.3 Astra and the default Codex history location. The reviewed app build is **26.1218.6710.0**. App updates can break compatibility. Fresh teammate setup and first visible use still need verification.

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
