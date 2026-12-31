import { useState, type FormEvent } from 'react';
import { Check, X } from 'lucide-react';
import {
  BASIC_TEST_TYPES,
  CASE_ANGLES,
  categoryFor,
  type BasicTestType,
  type RequirementItem,
  type TestCase,
  type TestPriority,
  type TestTechnique,
} from '../types/qa';

interface AddTestCaseModalProps {
  nextId: string;
  requirements: RequirementItem[];
  onAdd: (testCase: TestCase) => void;
  onClose: () => void;
}

export function AddTestCaseModal({
  nextId,
  requirements,
  onAdd,
  onClose,
}: AddTestCaseModalProps) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<BasicTestType>('functional');
  const [technique, setTechnique] = useState<TestTechnique>('positive');
  const [priority, setPriority] = useState<TestPriority>('P1');
  const [selectedReqIds, setSelectedReqIds] = useState<string[]>(
    [],
  );
  const [preconditions, setPreconditions] = useState('');
  const [testData, setTestData] = useState('');
  const [steps, setSteps] = useState('');
  const [expectedResults, setExpectedResults] = useState('');
  const [apiMethod, setApiMethod] = useState('');
  const [apiEndpoint, setApiEndpoint] = useState('');
  const [apiExpectedStatus, setApiExpectedStatus] = useState('');
  const [error, setError] = useState<string | null>(null);

  const toggleReq = (id: string) => {
    setSelectedReqIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Enter a clear test case title.');
      return;
    }

    const parsedSteps = steps
      .split('\n')
      .map((line) => line.replace(/^\d+\.\s*/, '').trim())
      .filter(Boolean);

    const parsedExpected = expectedResults
      .split('\n')
      .map((line) => line.replace(/^[-*]\s*/, '').trim())
      .filter(Boolean);

    if (parsedSteps.length === 0 || parsedExpected.length === 0) {
      setError('Include at least one test step and one expected result.');
      return;
    }

    const newCase: TestCase = {
      id: nextId,
      title: title.trim(),
      category: categoryFor(type, technique),
      testType: type,
      technique,
      priority,
      severity: ({ P0: 'Critical', P1: 'High', P2: 'Medium', P3: 'Low' } as const)[priority],
      requirementIds: selectedReqIds,
      preconditions: preconditions
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
      testData: testData.trim(),
      steps: parsedSteps,
      expectedResults: parsedExpected,
      apiDetails:
        type === 'api' && (apiEndpoint.trim() || apiMethod.trim())
          ? {
              method: apiMethod.trim().toUpperCase() || 'GET',
              endpoint: apiEndpoint.trim(),
              expectedStatus: apiExpectedStatus.trim() || undefined,
            }
          : undefined,
      isCustom: true,
    };

    onAdd(newCase);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-test-case-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2
              id="add-test-case-title"
              className="font-display text-base font-bold text-slate-900"
            >
              Add Test Case
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 font-mono">{nextId}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto px-6 py-5 space-y-4">
          {error && (
            <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}

          <div>
            <label htmlFor="manual-title" className="block text-xs font-semibold text-slate-700">
              Test Case Title
            </label>
            <input
              id="manual-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Login with a wrong password shows an error"
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="manual-type" className="block text-xs font-semibold text-slate-700">
                Type
              </label>
              <select
                id="manual-type"
                value={type}
                onChange={(e) => setType(e.target.value as BasicTestType)}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {BASIC_TEST_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="manual-prio" className="block text-xs font-semibold text-slate-700">
                Priority
              </label>
              <select
                id="manual-prio"
                value={priority}
                onChange={(e) => setPriority(e.target.value as TestPriority)}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value="P0">P0</option>
                <option value="P1">P1</option>
                <option value="P2">P2</option>
                <option value="P3">P3</option>
              </select>
            </div>

            <div>
              <label htmlFor="manual-checks" className="block text-xs font-semibold text-slate-700">
                Checks
              </label>
              <select
                id="manual-checks"
                value={technique}
                onChange={(e) => setTechnique(e.target.value as TestTechnique)}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {CASE_ANGLES.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {requirements.length > 0 && (
            <div>
              <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                Test scenarios this case proves
              </span>
              <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                {requirements.map((req) => {
                  const checked = selectedReqIds.includes(req.id);
                  return (
                    <button
                      key={req.id}
                      type="button"
                      onClick={() => toggleReq(req.id)}
                      className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors ${
                        checked
                          ? 'border-blue-600 bg-blue-50/40 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      <span
                        className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                          checked
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {checked && <Check className="h-2.5 w-2.5" />}
                      </span>
                      <span className="font-mono font-medium shrink-0">{req.id}</span>
                      <span className="truncate">{req.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="manual-pre" className="block text-xs font-semibold text-slate-700">
                Preconditions (one per line)
              </label>
              <textarea
                id="manual-pre"
                rows={2}
                value={preconditions}
                onChange={(e) => setPreconditions(e.target.value)}
                placeholder="Authenticated user session exists"
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="manual-data" className="block text-xs font-semibold text-slate-700">
                Test Data
              </label>
              <textarea
                id="manual-data"
                rows={2}
                value={testData}
                onChange={(e) => setTestData(e.target.value)}
                placeholder="email: user@domain.com, amount: 0.00"
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="manual-steps" className="block text-xs font-semibold text-slate-700">
              Test Steps (one step per line)
            </label>
            <textarea
              id="manual-steps"
              rows={3}
              value={steps}
              onChange={(e) => setSteps(e.target.value)}
              placeholder="Open the login page&#10;Enter a valid email and a wrong password&#10;Press Log in"
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="manual-expected" className="block text-xs font-semibold text-slate-700">
              Expected Results (one per line)
            </label>
            <textarea
              id="manual-expected"
              rows={3}
              value={expectedResults}
              onChange={(e) => setExpectedResults(e.target.value)}
              placeholder="The message &quot;Wrong email or password&quot; appears&#10;The user stays on the login page"
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {type === 'api' && (
          <div className="pt-2 border-t border-slate-200">
            <span className="block text-xs font-semibold text-slate-700 mb-2">
              API request (optional)
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
              <input
                type="text"
                value={apiMethod}
                onChange={(e) => setApiMethod(e.target.value)}
                placeholder="POST"
                aria-label="HTTP Method"
                className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
              />
              <input
                type="text"
                value={apiEndpoint}
                onChange={(e) => setApiEndpoint(e.target.value)}
                placeholder="/api/v1/resource"
                aria-label="API Endpoint"
                className="sm:col-span-2 rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
              />
              <input
                type="text"
                value={apiExpectedStatus}
                onChange={(e) => setApiExpectedStatus(e.target.value)}
                placeholder="200 OK"
                aria-label="Expected HTTP Status"
                className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
              />
            </div>
          </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              Save Test Case
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
