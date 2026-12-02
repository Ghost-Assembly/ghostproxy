import { defineConfig, devices } from '@playwright/test';

// The documentation site in docs/, served as GitHub Pages serves it: static files only.
const port = 8417;

export default defineConfig({
    testDir: 'tests/docs',
    fullyParallel: true,
    forbidOnly: Boolean(process.env.CI),
    reporter: process.env.CI ? 'github' : 'list',
    use: { baseURL: `http://127.0.0.1:${port}/`, trace: 'off' },
    projects: [
        { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
        { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    ],
    webServer: {
        command: `python3 -m http.server ${port} --bind 127.0.0.1 --directory docs`,
        url: `http://127.0.0.1:${port}/`,
        reuseExistingServer: false,
        stderr: 'ignore',
    },
});
