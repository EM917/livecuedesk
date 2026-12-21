# Development notes

*Moved from the README (For developers). The Chinese README's version of this section has the same three points.*

- In the code, `tlt` and `fsa` are short for the earlier names of the two parts; they are kept inside the code.
- Tests: `pytest tests/ -q` and `node --test tests/*.test.mjs`, as in `.github/workflows/ci.yml`. The flash-sale quick check (syntax and one test file, macOS, Node 22+): `bash tools/flash/run_checks.sh`.
- The other flash-sale tests in `tests/flash_helper/` start headless Chrome and a background program on local ports; see the comments at the top of each file before you run them.
