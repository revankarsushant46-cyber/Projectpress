# ProjectPress deterministic plan quality gate

The module checks a structured report/poster content proposal against an ordered, user-confirmed section contract and supplied source excerpts. This does not fine-tune a model, execute an editor, or prove a document is factually accurate or fitted to the original template.

## Run the synthetic tests

```sh
node --test tests/plan-quality.test.cjs
```

The fixtures are made up for this suite and contain no personal/student data. They cover reports, a tight poster, malformed/malicious or oversized input, missing facts, section order and coverage, word/character budgets, evidence reference integrity, unresolved template placeholders, literal unsupported numbers and repeatable evaluation of a 50-section plan. These are local software tests, **not** model benchmark scores or evidence of live API/editor behavior.

## Browser API

```html
<script src="plan-quality.js"></script>
```

```js
const contract = {
  sections: [
    { id: 'objective', title: 'Objective', minWords: 3, maxWords: 35, maxChars: 210 },
    { id: 'result', title: 'Result', required: true, maxWords: 20, maxChars: 120 }
  ]
};
const evidence = [{ id: 'brief', text: 'Fictional CedarLab monitors soil humidity locally.' }];
const proposal = {
  schemaVersion: ProjectPressQuality.VERSION,
  sections: [
    { id: 'objective', content: 'CedarLab monitors soil humidity locally.', evidenceIds: ['brief'], missingFacts: [] },
    { id: 'result', content: '', evidenceIds: [], missingFacts: ['Supply actual test results.'] }
  ]
};
const check = ProjectPressQuality.validatePlan(proposal, contract, evidence);
// check.ok === true, check.status === 'needs_review'. Missing facts are not an error
// if explicitly disclosed; they prevent a claim of finished content.
```

CommonJS `require('../client/plan-quality.js')` exposes the same API. In ESM/Worker environments the module can be loaded as a side-effect import and accessed through `globalThis.ProjectPressQuality` if the bundler preserves that UMD path.

`buildPromptInput(contract, evidence)` validates and normalizes the section contract before preparing prompt data, with explicit instructions that evidence text is untrusted data. It throws an Error carrying `.issues` if the input contract is invalid. `RESPONSE_SCHEMA` is a plain JSON schema for parser/structured-output configuration; provider-specific schema syntax or supported keywords may differ and need adaptation. `SYSTEM_INSTRUCTION` provides the grounding constraints. All model output still needs to run through `validatePlan` independently of the model's structured-output mode.

### Contract

- Ordered `sections` array of 1–50 entries. Each section needs unique ASCII `id` and nonempty `title`; `required` defaults to true. `minWords` defaults to 0, `maxWords` to 250 and `maxChars` to 3000. Set concrete budgets from a confirmed template, not guesses passed off as exact measured layout.
- Evidence is an array of `{id,text}` excerpts from actual supplied sources. Empty evidence is permitted only for missing-fact-only plans. Do not substitute a file's name, unknown link, model hallucination, or unavailable image transcription for source text.
- Plan schema is exactly `{schemaVersion:'projectpress.plan.v1',sections:[{id,content,evidenceIds,missingFacts}]}`. Preserve every section in the exact contract order, even optional empty layout slots. Required empty sections must list specific missing facts; nonempty content must cite known unique evidence references.
- `ok` says there are no structural gate errors; `status` is `invalid`, `needs_review`, or `structural_pass`. `semanticVerified` and `renderVerified` are always false. Only eligible structural plans should reach the next, independently authorized editing stage; missing facts require review first.
- Numbers are checked as literal tokens in cited text, with basic punctuation/sign/decimal normalization and some attached-unit handling. This does not verify units, scientific meaning, dates, numeric words, relationships or arithmetic. Unsupported literal numbers are blocked for review rather than automatically invented/corrected.
- Return issue objects contain `code`, `path`, and `message`. Render as text, not executable markup. Preserve explicit missing facts in any output/review UI. No external writes occur here.

## Further validation

After an LLM API has actually been configured, build a consented, factual example dataset from the user's real college templates plus reviewed source packs. Compare template section coverage, exact source attribution, unsupported claims, missing-fact behavior, output latency, and actual editor layout. Run model-independent regression tests on every change; evaluate multiple real runs separately before changing prompts/model choices. Do not call the local test pass rate model accuracy or fine-tuning, and do not claim exact format until the completed output has been checked in the destination editor.
