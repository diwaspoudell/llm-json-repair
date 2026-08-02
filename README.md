# llm-json-repair

Fix broken JSON from an LLM response — as a CLI or a library. Also
available as a web tool at
[diwas.ai/tools/llm-json-repair](https://diwas.ai/tools/llm-json-repair)
for humans; this package is the same logic for scripts, pipelines, and
agents that need it programmatically instead of pasting into a browser.

LLMs write JSON-*like* text, not guaranteed-valid JSON. The common ways it
breaks:
- Wrapped in a markdown code fence, with explanatory prose before/after
- Trailing commas before a closing bracket
- Single-quoted strings or unquoted keys (JS-object-literal style)
- Python's `True` / `False` / `None` instead of `true` / `false` / `null`
- Cut off mid-token because generation hit a token limit, leaving a
  dangling string, key, or unclosed bracket

`JSON.parse()` rejects all of these outright. This repairs them.

## Install

```bash
npx github:diwaspoudell/llm-json-repair
```

Or clone and link locally:

```bash
git clone https://github.com/diwaspoudell/llm-json-repair.git
cd llm-json-repair
npm link
```

## CLI usage

```bash
llm-json-repair response.txt
cat response.txt | llm-json-repair --pretty
```

Exit code is `0` if every JSON block in the input repaired successfully,
`1` if any block couldn't be repaired — safe to use in a pipeline. Repaired
JSON goes to stdout; which fixes were applied (and any errors) go to
stderr, so stdout stays clean JSON for piping into `jq` or another program.

## Library usage

```js
const { repairAll, repairJson } = require('llm-json-repair');

const { results, noneFound } = repairAll(rawLlmOutput);
// results: [{ ok: true, value: {...}, fixes: [...] }, ...]
// one entry per JSON-like block found in the input (there can be more than one)

// Or repair a single already-extracted candidate string directly:
const { ok, value, fixes } = repairJson('{name: \'Widget\', active: True,}');
```

No dependencies. Everything is a pure function over a string — nothing
reads the network or the filesystem except the CLI's own file/stdin read.

## What it does and doesn't do

It repairs syntax-level breakage (the list above). It does not validate
against a schema, doesn't guess missing values, and if a block still can't
be parsed after repair, it reports the original parse error rather than
guessing — `results[i].ok` will be `false` with `results[i].error` set.
