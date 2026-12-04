## Full-suite baseline (all workspace projects)

Measured at HEAD `1f6661c7566a665cf576d03e0729037486fb1c28` with all M02 changes applied, before the M02 commits:

- Test Files: 280 passed / 6 failed (286 total)
- Tests: 1,995 passed / 20 failed (2,015 total)

Accepted failures (reproduced on clean HEAD with the same titles and assertions; not M02 regressions):

- `architecture.compliance`: Rule 26 and Rule 25 (2 tests).
- `contracts x-p06-p07` missing-scope: 2 tests; expected 403, received 201 in both workspace runs. The comparison establishes these are pre-existing, but does not establish why scope enforcement is inactive in this test setup.
- Gateway mixplan and sets tests: 16 tests; clean HEAD returned 404 for mixplan requests and 400 for sets requests (including the five mixplan unit cases and three sets cases). The comparison establishes these are pre-existing, but does not establish the underlying infrastructure cause.

All other tests must pass.
