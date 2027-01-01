.PHONY: docs-lint sync check lint test identity changelog

# Overridable so a platform without this name can supply its own:
#   make test PYTHON=py
PYTHON ?= python3

PROSE_FILES = AGENTS.md \
	CHANGELOG.md \
	docs/template-drift.md \
	docs/project-orientation.md \
	docs/repository-guide.md \
	docs/pr-security-review.md \
	plan/HANDOFF.md.example \
	SECURITY.md.example \
	CONTRIBUTING.md.example

sync:
	$(PYTHON) scripts/sync.py

check:
	$(PYTHON) scripts/sync.py --check

changelog:
	$(PYTHON) scripts/check_changelog.py

lint:
	$(PYTHON) scripts/lint_style.py
	$(PYTHON) scripts/check_us_spelling.py $(PROSE_FILES)
	$(PYTHON) scripts/check_english_only.py $(PROSE_FILES)
	$(PYTHON) scripts/check_hedging.py $(PROSE_FILES)
	$(PYTHON) scripts/check_anti_delegation.py $(PROSE_FILES)
	$(PYTHON) scripts/check_conflict_markers.py
	$(PYTHON) scripts/check_test_names.py --all

test:
	$(PYTHON) scripts/run_tests.py

identity:
	$(PYTHON) scripts/check_git_identity.py --advise

docs-lint:
	$(PYTHON) scripts/check_ascii.py README.md CHANGELOG.md security.md
	$(PYTHON) scripts/check_us_spelling.py README.md CHANGELOG.md security.md
	$(PYTHON) scripts/check_english_only.py README.md CHANGELOG.md security.md
