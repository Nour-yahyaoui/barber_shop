import { spawn } from 'node:child_process';
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' };
const children = [
  spawn('node', ['apps/api/dist/main.js'], { stdio: 'inherit', env }),
  spawn('npm', ['run', 'start', '-w', '@barber/web'], { stdio: 'inherit', env }),
];
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    children.forEach((c) => c.kill(signal));
    process.exit();
  });
children.forEach((child) =>
  child.on('exit', (code) => {
    children.forEach((c) => c.kill());
    process.exit(code || 0);
  }),
);
