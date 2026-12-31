/** Loaded by Playwright inside someone's own test project. Writes its tests and results to the file in TESTWEAVE_REPORT. */
const fs = require('fs');

const plain = (text) => String(text ?? '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');

class TestWeaveReporter {
  constructor() {
    this.out = { projects: [], tests: [], results: [], errors: [] };
    this.byTest = new Map();
  }

  printsToStdio() { return false; }

  describe(test) {
    const [, project, , ...titles] = test.titlePath();
    return {
      id: test.id, project, file: test.location.file, line: test.location.line, titles,
      tags: test.tags ?? [], skipped: test.expectedStatus === 'skipped',
    };
  }

  onBegin(config, suite) {
    this.out.projects = config.projects.map((p) => ({ name: p.name, before: p.dependencies ?? [], after: p.teardown ?? '', baseUrl: p.use?.baseURL ?? '', testDir: p.testDir }));
    this.out.tests = suite.allTests().map((t) => this.describe(t));
    this.save();
  }

  onTestEnd(test, result) {
    const steps = [];
    const walk = (list) => {
      for (const s of list) {
        // Steps without a place in the code are Playwright's own, such as opening the browser
        if ((s.category === 'pw:api' || s.category === 'expect') && s.location) steps.push({ title: s.title, category: s.category, file: s.location.file, line: s.location.line, column: s.location.column });
        else walk(s.steps);
      }
    };
    walk(result.steps);
    const outcome = test.outcome();
    // With retries this is called again, and the last call counts
    this.byTest.set(test.id, {
      ...this.describe(test), steps,
      status: outcome === 'skipped' ? 'Skipped' : outcome === 'unexpected' ? 'Fail' : 'Pass',
      durationMs: result.duration,
      error: outcome === 'unexpected' ? plain(result.error?.message ?? result.error?.value).slice(0, 1500) : '',
      screenshot: outcome === 'unexpected' ? result.attachments.find((a) => a.name === 'screenshot' && a.path)?.path ?? '' : '',
    });
  }

  onError(error) {
    this.out.errors.push(plain(error.message ?? error.value).slice(0, 1500));
  }

  onEnd() {
    this.out.results = [...this.byTest.values()];
    this.save();
  }

  save() { fs.writeFileSync(process.env.TESTWEAVE_REPORT, JSON.stringify(this.out), { mode: 0o600 }); }
}

module.exports = TestWeaveReporter;
