# Template drift

This file records local differences from the `abuzucom/agents` template.
The template revision is `122dbc77eb2f087285ae5fbed471e8c2a13a8ca0` (v2.92.0).

## Taken

Everything that the sections below do not list. That includes the policy with
its copies, `scripts/`, `hooks/`, `skills/`, `tests/`, `broker/`,
`integrations/pi/`, the client settings, and five policy workflows.

## Declined

- `release.yml`, `policy-size-report.yml`, `scripts/release.py`, and
  `hooks/workflow-scripts.local.txt`. These files serve the source repository.
- `docs/agent-policy/source-orientation.md`, `docs/gate-threat-model.md`,
  `docs/review-read-check-coverage.md`, `docs/codeql-triage.md`,
  `policy-digests.json`, `DRIFT.md`, and `adopters/`.
- `LICENSE`, `SECURITY.md`, `CHANGELOG.md`, `README.md`, and the `.github`
  templates as copies. A license needs its own decision.
- The test modules that read a declined file: `test_release_*`,
  `test_policy_size_report_*`, `test_policy_distribution`,
  `test_policy_marker_names`, `test_head_sha_guard_execution`,
  `test_sha256_head_sha_wiring`, and `test_source_publishing_scripts`.

## Current drift

- `Makefile`, `sync-check.yml`, and `scripts/check_agent_prose_gate.py` name
  the prose files of this repository.
- `.gitattributes`, `.claudeignore`, `.editorconfig`, and `.gitignore` hold
  the local entries after the template entries.
- `scripts/prose_policy.py` holds two bounded whitespace patterns. The
  template patterns take 46 seconds on a line of 60,000 spaces.
- `tests/test_scan_and_hash_wiring.py` counts six checker installs. The
  platform smoke jobs in `ci.yml` add one to the five of the template.
- `hook-coverage-baseline.json` is the template file. The tool refuses to
  write a baseline as root.
- The review callers pin `abuzucom/agents-personas` v1.19.1 at
  `e66cbfd223eecf1172cb9bcefe9e4f8038acb631`.
  The template pins 1.6.2.
- `docs/repository-guide.md` holds the project sections that earlier
  versions of `AGENTS.md` or the orientation carried.
- `.pre-commit-config.yaml` keeps the wider local file patterns of the
  hashing and secret checks.
