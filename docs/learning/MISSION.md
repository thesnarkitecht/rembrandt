# Mission: Fast, good photo editing, cross-platform

## Why
Make Rembrandt feel instant and look right on every computer it runs on (macOS, Windows, Linux, a browser), and add features people want, by understanding the engineering well enough to make and judge those calls yourself.

## Success looks like
- Explain where the time goes when a RAW opens and while a slider drags, and read Rembrandt's performance report (Ctrl/⌘ + Alt/⌥ + Shift + P) to find the slow step.
- Predict how a change (bigger working size, a new GPU pass, a CPU readback) affects frame time before making it.
- Know which parts of the pipeline decide how a photo *looks* (RAW develop, scene-referred colour, tone mapping), and what each costs.
- Know what differs between the three web views Tauri runs on, and test for it.
- Judge a new feature's cost: GPU, memory, download size, and how it degrades on an old laptop.

## Constraints
- Learn through Rembrandt's own code: every lesson ties to a file in this repository.
- Short lessons: one idea and one exercise each.
- Prior knowledge not yet stated: start from the product level, and adjust once lessons show what's already known.

## Out of scope
- Writing shaders from scratch (until the mission asks for it).
- Server, cloud sync and account work.
