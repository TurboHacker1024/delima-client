# Project instructions

- Whenever the user asks you to remember something, add it to AGENTS.md. Whenever a problem is difficult or the user is confused and we finally find the answer, add the useful resolution to AGENTS.md. This instruction applies recursively to future instructions and discoveries.

## Project workflow

- Delima is modeled after Microsoft Teams. Keep the Teams theme reminiscent of classic Teams, including its purple top bar. The Teams-style chat layout applies to every theme: other people's messages appear on the left; the current user's messages appear on the right without their name or avatar.
- When a branch has been merged, delete it if it is no longer needed, unless the user has decided to keep it. Check for open pull requests, including pull requests targeting Billy's fork, and preserve branches they still use. Never delete unmerged work.
- After merging into GitHub's `main`, also update the local `main` checkout when safe so the user's live development server sees the merged changes. Check the active checkout and working tree first, and use a fast-forward update; do not overwrite unrelated changes or switch a checkout that is actively being used for other work.
- When the user asks to send changes to Billy, create a pull request targeting `jbrgilbrech/delima-client` from a branch in `TurboHacker1024/delima-client`. Keep that source branch until the pull request is merged or closed. If the GitHub integration cannot create the cross-fork pull request, the user has authorized using `gh` for it. Do not add Billy as a collaborator unless the user asks.
- T3 Code threads can share the current checkout or use separate worktrees. Before switching branches or updating files, check which checkout is in use, since changes in the shared checkout can affect the live Delima development server.
