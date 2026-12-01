#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { run } = require(path.join(__dirname, '..', 'src', 'cli.js'));

process.exitCode = run(process.argv.slice(2));
