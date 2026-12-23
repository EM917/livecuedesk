# Development notes

*Moved from the README (For developers). The Chinese README's version of this section has the same three points.*

- In the code, `tlt` and `fsa` are short for the earlier names of the two parts; they are kept inside the code.
- Tests: `pytest tests/ -q` and `node --test tests/*.test.mjs`, as in `.github/workflows/ci.yml`. The flash-sale quick check (syntax and one test file, macOS, Node 22+): `bash tools/flash/run_checks.sh`.
- The other flash-sale tests in `tests/flash_helper/` start headless Chrome and a background program on local ports; see the comments at the top of each file before you run them.

## The folder under the earlier name (macOS)

The app folder is `LiveCueDesk.app`. The repository still tracks one link under the earlier name, `TikTok Live Translator.app/Contents/MacOS/python`. An older git install that clicks "Update Now" is running from that path and restarts from it; without the link the restart fails. The new code then moves into `LiveCueDesk.app` and hides the old folder in Finder. Release ZIPs don't include it (`export-ignore` in `.gitattributes`).

Keep the link at least until the next major version. Remove it in a commit, never from the program at run time: deleting a tracked file leaves the working tree dirty, and that blocks one-click updates.
