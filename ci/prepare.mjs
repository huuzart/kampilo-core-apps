import { cpSync } from 'node:fs';

// Core composition already generated the Vite pages and contact registry.
cpSync('tools/frontend-tests', 'base/tools/frontend-tests', { recursive: true, errorOnExist: true, force: false });
