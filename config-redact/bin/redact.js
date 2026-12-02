#!/usr/bin/env node
'use strict';

const { run } = require('../src/cli');

const io = {
  out: { write: (s) => { process.stdout.write(String(s)); } },
  err: { write: (s) => { process.stderr.write(String(s)); } }
};

run(process.argv.slice(2), io, {}).then(
  (code) => { process.exitCode = code; },
  (error) => {
    process.stderr.write(`${error && error.message ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
);
