#!/usr/bin/env node
'use strict';

// M0 骨架：Wave 1 不参与测试，Wave 2 接入 cli.run。
const { run } = require('../src/cli');

run(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (error) => {
    process.stderr.write(`${error && error.message ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
);
