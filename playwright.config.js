const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({ testDir: './tests', timeout: 120000, use: { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH || undefined } } });
