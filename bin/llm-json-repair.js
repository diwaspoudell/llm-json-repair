#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { repairAll } = require('../lib/repair.js');

function printHelp() {
  console.log(`llm-json-repair — fix broken JSON from an LLM response

Usage:
  llm-json-repair [file]           Repair JSON from a file
  cat response.txt | llm-json-repair   Repair JSON from stdin

Options:
  --pretty       Pretty-print output (default: compact, one line per result)
  -h, --help     Show this help

Fixes: markdown code fences, surrounding prose, trailing commas, unquoted
keys, single-quoted strings, Python-style True/False/None/NaN, and output
truncated mid-token by a token limit. Multiple JSON blocks in one input are
all extracted and repaired independently.

Exit code is 0 if every block repaired successfully, 1 if any block
couldn't be repaired (errors are printed to stderr, valid results still
print to stdout) — safe to use in a pipeline.
`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('-h') || args.includes('--help')) {
    printHelp();
    process.exit(0);
  }
  const pretty = args.includes('--pretty');
  const fileArg = args.find((a) => !a.startsWith('-'));

  const input = fileArg
    ? fs.readFileSync(path.resolve(fileArg), 'utf8')
    : fs.readFileSync(0, 'utf8');

  const { results, noneFound } = repairAll(input);

  if (noneFound) {
    console.error('No JSON-like structure found in input.');
    process.exit(1);
  }

  let hadError = false;
  for (const r of results) {
    if (r.ok) {
      console.log(pretty ? JSON.stringify(r.value, null, 2) : JSON.stringify(r.value));
      if (r.fixes.length) {
        console.error('fixes: ' + r.fixes.join('; '));
      }
    } else {
      hadError = true;
      console.error(`error: ${r.error}`);
    }
  }

  process.exit(hadError ? 1 : 0);
}

main();
