import { cp, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

const execFileAsync = promisify(execFile);
const rootDir = join(__dirname, '..');

// Git records the executable bit as mode 100755; a Windows checkout cannot
// report it through the filesystem, so read it back from the index instead.
const GIT_EXECUTABLE_MODE = '100755';

async function gitIndexMode(fileName: string): Promise<string> {
    const { stdout } = await execFileAsync('git', ['ls-files', '--stage', '--', fileName], {
        cwd: rootDir,
    });
    return stdout.trim().split(' ')[0] ?? '';
}

describe.each(['setup.sh', 'run.sh', 'publish-site.sh'])('shell script %s', (fileName) => {
    const path = join(rootDir, fileName);

    it('exists with LF line endings and a POSIX shebang', async () => {
        const stats = await stat(path);
        expect(stats.isFile()).toBe(true);

        const content = await readFile(path, 'utf8');
        expect(content).not.toContain('\r\n');
        expect(content.startsWith('#!/bin/sh')).toBe(true);
    });

    it('has valid POSIX syntax', async () => {
        if (process.platform === 'win32') return;
        await expect(execFileAsync('bash', ['-n', path])).resolves.not.toThrow();
    });

    // The README tells operators to run "./setup.sh"; without the committed
    // executable bit a fresh clone fails with "Permission denied".
    it('is committed as executable', async () => {
        expect(await gitIndexMode(fileName)).toBe(GIT_EXECUTABLE_MODE);
    });

    it('is executable in the working tree', async () => {
        if (process.platform === 'win32') return;
        const stats = await stat(path);
        expect(stats.mode & 0o111).toBeGreaterThan(0);
    });
});

describe('public-site scripts', () => {
    it('exports and validates the public snapshot before publishing', async () => {
        const shellScript = await readFile(join(rootDir, 'publish-site.sh'), 'utf8');
        const batchScript = await readFile(join(rootDir, 'publish-site.bat'), 'utf8');

        expect(shellScript.startsWith('#!/bin/sh')).toBe(true);
        expect(shellScript).not.toContain('\r\n');
        if (process.platform !== 'win32') {
            await expect(
                execFileAsync('bash', ['-n', join(rootDir, 'publish-site.sh')]),
            ).resolves.not.toThrow();
        }
        for (const command of ['npm run export:public', 'npm run lint:site']) {
            expect(shellScript).toContain(command);
            expect(batchScript).toContain(command);
        }
        expect(shellScript).toContain('scripts/check_public_site.py');
        expect(batchScript).toContain('scripts\\check_public_site.py');
    });
});

const PYTHON = process.platform === 'win32' ? 'python' : 'python3';

/** Run check_public_site.py against a copy of site/ whose leaderboard has `rows` entries. */
async function checkSiteWithLeaderboard(rows: number): Promise<void> {
    const workDir = await mkdtemp(join(tmpdir(), 'ghostclauf-site-check-'));
    try {
        await cp(join(rootDir, 'site'), join(workDir, 'site'), { recursive: true });
        const leaderboard = Array.from({ length: rows }, (_, index) => ({
            rank: index + 1,
            displayName: `Viewer${index}`,
            balance: 100,
        }));
        const snapshot = {
            version: 1,
            generatedAt: '2026-08-09T00:00:00.000Z',
            facts: [],
            quotes: [],
            loyalty: {
                currencyName: 'esports dollars',
                participantCount: rows,
                totalBalance: rows * 100,
                leaderboard,
            },
        };
        await writeFile(join(workDir, 'site', 'data', 'public.json'), JSON.stringify(snapshot));
        await execFileAsync(PYTHON, [join(rootDir, 'scripts', 'check_public_site.py')], {
            cwd: workDir,
        });
    } finally {
        await rm(workDir, { recursive: true, force: true });
    }
}

describe('check_public_site.py leaderboard cap', () => {
    it('accepts a 25-row leaderboard', async () => {
        await expect(checkSiteWithLeaderboard(25)).resolves.toBeUndefined();
    });

    it('rejects a leaderboard that publishes more than 25 chatters', async () => {
        await expect(checkSiteWithLeaderboard(26)).rejects.toMatchObject({
            stderr: expect.stringContaining('must not exceed 25 entries'),
        });
    });
});

interface WorkflowJob {
    permissions?: Record<string, string> | string;
    steps?: Array<{ run?: string }>;
    uses?: string;
    with?: Record<string, unknown>;
}

interface Workflow {
    permissions?: Record<string, string> | string;
    jobs: Record<string, WorkflowJob>;
}

async function loadWorkflows(): Promise<Array<[string, Workflow]>> {
    const dir = join(rootDir, '.github', 'workflows');
    const names = (await readdir(dir)).filter((name) => name.endsWith('.yml'));
    return Promise.all(
        names.map(async (name): Promise<[string, Workflow]> => [
            name,
            parseYaml(await readFile(join(dir, name), 'utf8')) as Workflow,
        ]),
    );
}

/** True when a permissions block grants a write scope that can publish or mint tokens. */
function grantsDeployScope(permissions: WorkflowJob['permissions']): boolean {
    if (typeof permissions !== 'object') return false;
    return permissions['id-token'] === 'write' || permissions.pages === 'write';
}

describe('Actions permission policy', () => {
    it('declares a top-level permissions block in every workflow', async () => {
        for (const [name, workflow] of await loadWorkflows()) {
            expect(workflow.permissions, name).toBeDefined();
        }
    });

    it('never installs npm packages in a job that can deploy or mint OIDC tokens', async () => {
        // An install script from a compromised dependency would otherwise run
        // with the job's deploy and id-token permissions.
        for (const [name, workflow] of await loadWorkflows()) {
            for (const [jobName, job] of Object.entries(workflow.jobs)) {
                const permissions = job.permissions ?? workflow.permissions;
                if (!grantsDeployScope(permissions)) continue;
                const installs = (job.steps ?? []).filter((step) =>
                    /\bnpm (ci|install)\b/.test(step.run ?? ''),
                );
                expect(installs, `${name} job ${jobName}`).toEqual([]);
            }
        }
    });
});

describe('Reviewer pin policy', () => {
    const PERSONAS_REPOSITORY = 'abuzucom/agents-personas';
    // The review engine accepts a lowercase 40-character SHA only.
    const PERSONAS_PIN = /^abuzucom\/agents-personas\/[^@]+@([0-9a-f]{40})$/;

    interface DependabotConfig {
        updates: Array<{
            'package-ecosystem': string;
            ignore?: Array<{ 'dependency-name': string }>;
        }>;
    }

    /** True when a job calls the personas repository or passes it a revision. */
    function isReviewerJob(job: WorkflowJob): boolean {
        return (
            (job.uses ?? '').includes(PERSONAS_REPOSITORY) || job.with?.personas_ref !== undefined
        );
    }

    // The engine and the persona load from personas_ref, and the workflow file
    // loads from the uses: pin. A mismatch runs two revisions against each other.
    it('pins uses: and personas_ref to the same full commit SHA', async () => {
        const reviewerJobs: string[] = [];
        for (const [name, workflow] of await loadWorkflows()) {
            for (const [jobName, job] of Object.entries(workflow.jobs)) {
                if (!isReviewerJob(job)) continue;
                const label = `${name} job ${jobName} uses "${job.uses ?? ''}"`;
                reviewerJobs.push(label);
                const pinnedRevision = PERSONAS_PIN.exec(job.uses ?? '')?.[1];
                expect(pinnedRevision, label).toBeDefined();
                expect(job.with?.personas_ref, label).toBe(pinnedRevision);
            }
        }
        // A loop that matched no job would pass without checking a pin.
        expect(reviewerJobs.length).toBeGreaterThan(0);
    });

    // Dependabot rewrites uses: and leaves personas_ref, so it must not bump this pin.
    it('keeps Dependabot from bumping the personas pin', async () => {
        const config = parseYaml(
            await readFile(join(rootDir, '.github', 'dependabot.yml'), 'utf8'),
        ) as DependabotConfig;
        const actions = config.updates.find(
            (update) => update['package-ecosystem'] === 'github-actions',
        );
        const ignoredNames = (actions?.ignore ?? []).map((rule) => rule['dependency-name']);
        expect(ignoredNames).toContain(`${PERSONAS_REPOSITORY}*`);
    });
});

describe('Actions storage policy', () => {
    it('does not create npm caches for platform smoke jobs', async () => {
        const workflow = await readFile(join(rootDir, '.github', 'workflows', 'ci.yml'), 'utf8');
        const smokeStart = workflow.indexOf('    platform-smoke:');
        const smokeEnd = workflow.indexOf('    docker:', smokeStart);
        const smokeJob = workflow.slice(smokeStart, smokeEnd);

        expect(smokeStart).toBeGreaterThanOrEqual(0);
        expect(smokeEnd).toBeGreaterThan(smokeStart);
        expect(smokeJob).not.toContain('cache: npm');
    });

    it('publishes Scorecard SARIF without a redundant Actions artifact', async () => {
        const workflow = await readFile(
            join(rootDir, '.github', 'workflows', 'scorecard.yml'),
            'utf8',
        );

        expect(workflow).toContain('github/codeql-action/upload-sarif@');
        expect(workflow).not.toContain('actions/upload-artifact@');
    });
});

type NodeVersion = [major: number, minor: number, patch: number];

const ENGINES_FLOOR_PATTERN = /^>=(\d+)\.(\d+)\.(\d+)$/;
const NODE_CHECK_HELPER = 'check-node-version.js';
// The helper exits 1 for an unsupported Node.js; any other failure is a broken test setup.
const UNSUPPORTED_EXIT_CODE = 1;
const HIGHEST_PATCH = 99;
// Replaces process.versions so the helper sees FAKE_NODE_VERSION as the running release.
const FAKE_VERSION_PRELOAD =
    "Object.defineProperty(process, 'versions', {\n" +
    '    value: { ...process.versions, node: process.env.FAKE_NODE_VERSION },\n' +
    '});\n';

/** Read the minimum Node.js version that package.json "engines" declares. */
async function readEnginesFloor(): Promise<NodeVersion> {
    const manifest = JSON.parse(await readFile(join(rootDir, 'package.json'), 'utf8')) as {
        engines: { node: string };
    };
    const match = ENGINES_FLOOR_PATTERN.exec(manifest.engines.node);
    if (!match) {
        throw new Error(`engines.node "${manifest.engines.node}" is not a ">=X.Y.Z" floor`);
    }
    return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Resolve true on exit 0 and false on the unsupported exit code; rethrow anything else. */
async function exitsAsSupported(run: Promise<unknown>): Promise<boolean> {
    try {
        await run;
        return true;
    } catch (error) {
        const exitCode = (error as { code?: unknown }).code;
        if (exitCode !== UNSUPPORTED_EXIT_CODE) throw error;
        return false;
    }
}

describe('Node.js floor in the setup and run scripts', () => {
    let workDir = '';
    let preload = '';

    beforeAll(async () => {
        workDir = await mkdtemp(join(tmpdir(), 'ghostclauf-node-floor-'));
        preload = join(workDir, 'preload.cjs');
        await writeFile(preload, FAKE_VERSION_PRELOAD);
        // A stub `node` for the shell test: the real binary plus the preload.
        await writeFile(
            join(workDir, 'node'),
            '#!/bin/sh\nexec "$REAL_NODE" --require "$NODE_PRELOAD" "$@"\n',
            { mode: 0o755 },
        );
    });

    afterAll(async () => {
        await rm(workDir, { recursive: true, force: true });
    });

    /** Run the shared helper as if the running Node.js were `version`. */
    function helperAcceptsNode(version: NodeVersion): Promise<boolean> {
        const helper = join(rootDir, 'scripts', NODE_CHECK_HELPER);
        return exitsAsSupported(
            execFileAsync(process.execPath, ['--require', preload, helper], {
                env: { ...process.env, FAKE_NODE_VERSION: version.join('.') },
            }),
        );
    }

    /** Run node_is_supported from scripts/node-env.sh with the stub `node` first on PATH. */
    function shellAcceptsNode(version: NodeVersion): Promise<boolean> {
        return exitsAsSupported(
            execFileAsync('sh', ['-c', '. ./scripts/node-env.sh && node_is_supported'], {
                cwd: rootDir,
                env: {
                    ...process.env,
                    PATH: `${workDir}:${process.env.PATH ?? ''}`,
                    // An empty HOME keeps a private ~/.ghostclauf/node copy off PATH.
                    HOME: workDir,
                    REAL_NODE: process.execPath,
                    NODE_PRELOAD: preload,
                    FAKE_NODE_VERSION: version.join('.'),
                },
            }),
        );
    }

    // Without this, a preload that failed to apply would read as "version rejected".
    it('fakes the Node.js version the helper sees', async () => {
        const { stdout } = await execFileAsync(
            process.execPath,
            ['--require', preload, '-p', 'process.versions.node'],
            { env: { ...process.env, FAKE_NODE_VERSION: '1.2.3' } },
        );
        expect(stdout.trim()).toBe('1.2.3');
    });

    it('accepts the package.json engines floor and every newer release', async () => {
        const [major, minor, patch] = await readEnginesFloor();
        const supported: NodeVersion[] = [
            [major, minor, patch],
            [major, minor, patch + 1],
            [major, minor + 1, 0],
            [major + 1, 0, 0],
        ];
        for (const version of supported) {
            expect(await helperAcceptsNode(version), version.join('.')).toBe(true);
        }
    });

    it('rejects releases below the package.json engines floor', async () => {
        const [major, minor, patch] = await readEnginesFloor();
        const unsupported: NodeVersion[] = [
            [major, minor - 1, HIGHEST_PATCH],
            [major - 1, HIGHEST_PATCH, HIGHEST_PATCH],
        ];
        if (patch > 0) unsupported.push([major, minor, patch - 1]);
        for (const version of unsupported) {
            expect(await helperAcceptsNode(version), version.join('.')).toBe(false);
        }
    });

    it('applies the helper through node_is_supported in scripts/node-env.sh', async () => {
        if (process.platform === 'win32') return;
        const [major, minor, patch] = await readEnginesFloor();
        expect(await shellAcceptsNode([major, minor, patch])).toBe(true);
        expect(await shellAcceptsNode([major, minor - 1, HIGHEST_PATCH])).toBe(false);
    });

    // Match the whole command: each script also names the helper in a comment.
    it.each([
        ['scripts/node-env.sh', `node ./scripts/${NODE_CHECK_HELPER}`],
        ['setup.bat', `node "scripts\\${NODE_CHECK_HELPER}"`],
        ['run.bat', `node "scripts\\${NODE_CHECK_HELPER}"`],
    ])(
        '%s runs the shared helper and carries no version check of its own',
        async (fileName, command) => {
            const script = await readFile(join(rootDir, fileName), 'utf8');
            expect(script).toContain(command);
            expect(script).not.toContain('process.versions');
        },
    );
});
