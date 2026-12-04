import { loadTestEnv } from "./load-test-env";

// Runs in each test worker before test files import app modules (which read env at import time).
loadTestEnv();
