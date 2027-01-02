import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        // The pi extension test from abuzucom/agents runs under `node --test` in sync-check.yml.
        exclude: [...configDefaults.exclude, 'integrations/pi/**'],
    },
});
