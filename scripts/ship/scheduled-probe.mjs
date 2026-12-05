import { spawn } from 'node:child_process';

// A job for scheduled-dies: it leaves a process that nothing but the runner's sweep would stop (its own session, an
// environment built from scratch but for the mark), says nothing, and either ends or stays.
spawn('sleep', ['600'], { detached: true, stdio: 'ignore', env: { PATH: process.env.PATH, ZL_RUN: process.env.ZL_RUN || '' } }).unref();
if (process.env.PROBE_STAYS) setInterval(() => {}, 1000);
else console.log('SCHEDULED_PROBE_OK');
