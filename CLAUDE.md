@AGENTS.md

Git workflow: after finishing a task, and only once typecheck, lint and the web export pass, stage only the files you changed, make one commit with a clear message, and run a normal git push to origin main. Never use --force. If any check fails, do not commit or push; stop and tell me what failed.

Deploys: never deploy to Vercel yourself and never use the vercel CLI. Pushing to GitHub triggers the Vercel deploy automatically (Hobby plan).

Code style: no comments in code files.

After every push, report the commit hash and what to test on https://casarentpay.app once Vercel shows Ready.
