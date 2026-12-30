import {
  computeApprovalState,
  DEFAULT_CONFIG,
  evaluateGatePolicy,
  evaluateWorkflowGates,
  parseReviewComments,
  runStructural,
  validateGatePolicy,
} from '../../src/core/index.js';

describe('F-51.2: review workflow (approval) и DoR/DoD', () => {
  const md = [
    '- [APPROVE] @alice: требования ясны',
    '- [CHANGES] @bob: уточнить порог',
    '<!-- review: @bob [approve] -->',
    '- [BLOCK] @carol: конфликт с SLA',
  ].join('\n');

  it('парсит markdown-комментарии и строит статусную машину approval', () => {
    const comments = parseReviewComments(md);
    expect(comments).toHaveLength(4);
    expect(comments[1]).toMatchObject({
      reviewer: 'bob',
      decision: 'changes',
      text: 'уточнить порог',
    });
    const state = computeApprovalState(comments, 2);
    expect(state.status).toBe('blocked'); // block > changes > approve
    expect(state.approvals).toEqual(['alice', 'bob']); // последнее решение bob — approve
    expect(state.blockers).toEqual(['carol']);

    const approved = computeApprovalState(
      parseReviewComments('- [APPROVE] @alice: ok\n- [APPROVE] @bob: ok'),
      2,
    );
    expect(approved.status).toBe('approved');
    expect(computeApprovalState(parseReviewComments('- [APPROVE] @alice: ok'), 2).status).toBe(
      'pending',
    );
  });

  it('DoR/DoD поверх отчёта lint и approval', () => {
    const goodDoc = `---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\nbusinessGoal: рост конверсии\n---\n\n# T\n\nКак пользователь, я хочу вход, чтобы видеть заказы.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const report = runStructural(
      [{ path: 'a.md', source: goodDoc }],
      structuredClone(DEFAULT_CONFIG),
    );
    const approved = computeApprovalState(
      parseReviewComments('- [APPROVE] @alice: ok\n- [APPROVE] @bob: ok'),
      2,
    );
    const gates = evaluateWorkflowGates(report, approved, {
      requiredApprovals: 2,
      hasBusinessGoal: true,
    });
    expect(gates.definitionOfReady).toBe(true);
    expect(gates.definitionOfDone).toBe(true);
    expect(
      evaluateWorkflowGates(report, computeApprovalState(parseReviewComments(''), 2))
        .definitionOfDone,
    ).toBe(false);
  });

  it('gate-политика поддерживает minApprovals/requireReady/requireDone', () => {
    const policy = validateGatePolicy({ minApprovals: 2, requireReady: true, requireDone: true });
    expect(policy.minApprovals).toBe(2);
    expect(() => validateGatePolicy({ minApprovals: -1 })).toThrow(/minApprovals/);
    expect(() => validateGatePolicy({ requireReady: 'yes' })).toThrow(/requireReady/);
    const report = runStructural([], structuredClone(DEFAULT_CONFIG));
    const evalPass = evaluateGatePolicy(report, policy, {
      approval: { approvals: ['alice', 'bob'], status: 'approved' },
      workflowGates: { definitionOfReady: true, definitionOfDone: true },
    });
    expect(evalPass.passed).toBe(true);
    const evalFail = evaluateGatePolicy(report, policy, {
      approval: { approvals: ['alice'], status: 'pending' },
      workflowGates: { definitionOfReady: true, definitionOfDone: false },
    });
    expect(evalFail.violations.map((v) => v.field)).toEqual(['minApprovals', 'definitionOfDone']);
  });
});
