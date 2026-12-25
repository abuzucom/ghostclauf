#!/usr/bin/env node
/**
 * Exit 0 when the running Node.js meets the "engines" floor in package.json,
 * and 1 when it does not.
 *
 * scripts/node-env.sh, setup.bat, and run.bat all call this file, so the floor
 * is stated once, in package.json. The floor covers the bot's own code. A
 * development tool can support a narrower set of releases above it. npm reports
 * that as an engine warning during install.
 *
 * A Node.js too old to parse this file also exits non-zero, which the callers
 * read as unsupported.
 */
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';

const ENGINES_FLOOR_PATTERN = /^>=(\d+)\.(\d+)\.(\d+)$/;
const UNSUPPORTED_EXIT_CODE = 1;

/** Return the [major, minor, patch] floor from package.json "engines.node". */
function readEnginesFloor() {
    const manifestUrl = new URL('../package.json', import.meta.url);
    const manifest = JSON.parse(readFileSync(manifestUrl, 'utf8'));
    const match = ENGINES_FLOOR_PATTERN.exec(manifest.engines.node);
    if (!match) {
        throw new Error(
            `engines.node "${manifest.engines.node}" is not a ">=X.Y.Z" floor. ` +
                'Update scripts/check-node-version.js to parse the new range.',
        );
    }
    return match.slice(1).map(Number);
}

/** Return true when `version` is at or above `floor`, comparing major, then minor, then patch. */
function meetsFloor(version, floor) {
    for (let i = 0; i < floor.length; i += 1) {
        if (version[i] !== floor[i]) return version[i] > floor[i];
    }
    return true;
}

const runningVersion = process.versions.node.split('.').map(Number);
process.exit(meetsFloor(runningVersion, readEnginesFloor()) ? 0 : UNSUPPORTED_EXIT_CODE);
