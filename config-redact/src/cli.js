'use strict';

function notImplemented(name) {
  throw new Error(`[NOT_IMPLEMENTED] ${name}`);
}

async function run() { notImplemented('cli.run'); }

module.exports = { run };
