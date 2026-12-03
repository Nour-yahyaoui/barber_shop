import { spawn } from 'node:child_process';
const children = ['dev:api', 'dev:web'].map((script) =>
  spawn('npm', ['run', script], {
    stdio: 'inherit',
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
  }),
);
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    children.forEach((child) => child.kill(signal));
    process.exit();
  });
children.forEach((child) =>
  child.on('exit', (code) => {
    if (code) {
      children.forEach((c) => c.kill());
      process.exit(code);
    }
  }),
);
