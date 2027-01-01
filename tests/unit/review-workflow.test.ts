import {
  computeApprovalState,
  DEFAULT_CONFIG,
  effectiveReviewComments,
  evaluateApprovalFreshness,
  evaluateGatePolicy,
  evaluateWorkflowGates,
  extractReviewBinding,
  normalizeReviewPath,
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

describe('F-76.1: approval привязывается к docHash (свежесть версии)', () => {
  const H1 = 'a'.repeat(64);
  const H2 = 'b'.repeat(64);

  it('extractReviewBinding читает path/hash из маркера и голых атрибутов, нормализует путь', () => {
    const marker = `- [APPROVE] @alice: ок <!-- sa-kit:review path="spec\\a.md" hash="${H1}" -->`;
    expect(extractReviewBinding(marker)).toEqual({ targetPath: 'spec/a.md', docHash: H1 });
    const bare = `<!-- review: @bob [approve] hash=sha256:${H2} path=spec/b.md -->`;
    expect(extractReviewBinding(bare)).toEqual({ targetPath: 'spec/b.md', docHash: H2 });
    expect(normalizeReviewPath('.\\spec\\c.md')).toBe('spec/c.md');
  });

  it('parseReviewComments сохраняет привязку и убирает служебный маркер из текста', () => {
    const md = `- [APPROVE] @alice: готово <!-- sa-kit:review path="spec/a.md" hash="${H1}" -->`;
    const [c] = parseReviewComments(md);
    expect(c?.reviewer).toBe('alice');
    expect(c?.targetPath).toBe('spec/a.md');
    expect(c?.docHash).toBe(H1);
    expect(c?.text).toBe('готово');
  });

  it('approval с совпавшим hash — approved; правка файла (другой hash) → pending и пометка', () => {
    const line = `- [APPROVE] @alice: ок <!-- sa-kit:review path="spec/a.md" hash="${H1}" -->`;
    const comments = parseReviewComments(line);
    const matching = evaluateApprovalFreshness(comments, new Map([['spec/a.md', H1]]), 1);
    expect(matching.approval.status).toBe('approved');
    expect(matching.stale).toHaveLength(0);

    const changed = evaluateApprovalFreshness(comments, new Map([['spec/a.md', H2]]), 1);
    expect(changed.approval.status).toBe('pending');
    expect(changed.approval.approvals).toEqual([]);
    expect(changed.stale).toHaveLength(1);
    expect(changed.notes.join(' ')).toContain('одобрена другая версия');
  });

  it('legacy-approval без hash всегда учитывается (обратная совместимость)', () => {
    const comments = parseReviewComments('- [APPROVE] @alice: ок');
    const result = evaluateApprovalFreshness(comments, new Map(), 1);
    expect(result.approval.status).toBe('approved');
    expect(result.fresh).toHaveLength(1);
    expect(result.stale).toHaveLength(0);
  });

  it('повторный approve с новым hash перекрывает устаревшее решение (last-wins)', () => {
    const md = [
      `- [APPROVE] @alice: первая <!-- sa-kit:review path="spec/a.md" hash="${H1}" -->`,
      `- [APPROVE] @alice: повторная <!-- sa-kit:review path="spec/a.md" hash="${H2}" -->`,
    ].join('\n');
    const comments = parseReviewComments(md);
    expect(effectiveReviewComments(comments)).toHaveLength(1);
    // Текущий hash — вторая версия: последнее решение свежо, старое не проверяется.
    const result = evaluateApprovalFreshness(comments, new Map([['spec/a.md', H2]]), 1);
    expect(result.approval.status).toBe('approved');
    expect(result.stale).toHaveLength(0);
  });

  it('исчезнувший файл и один из двух ревьюеров → stale и pending при требуемых 2', () => {
    const md = [
      `- [APPROVE] @alice: ок <!-- sa-kit:review path="spec/a.md" hash="${H1}" -->`,
      `- [APPROVE] @bob: ок <!-- sa-kit:review path="spec/b.md" hash="${H2}" -->`,
    ].join('\n');
    const comments = parseReviewComments(md);
    // spec/a.md удалён; spec/b.md не менялся.
    const result = evaluateApprovalFreshness(comments, new Map([['spec/b.md', H2]]), 2);
    expect(result.stale.map((c) => c.reviewer)).toEqual(['alice']);
    expect(result.fresh.map((c) => c.reviewer)).toEqual(['bob']);
    expect(result.approval.status).toBe('pending');
    expect(result.approval.approvals).toEqual(['bob']);
  });

  it('hash без пути считается свежим при совпадении с любым документом', () => {
    const comments = parseReviewComments(`- [APPROVE] @alice: ок hash=${H2}`);
    const ok = evaluateApprovalFreshness(
      comments,
      new Map([
        ['spec/a.md', H1],
        ['spec/b.md', H2],
      ]),
      1,
    );
    expect(ok.approval.status).toBe('approved');
    const stale = evaluateApprovalFreshness(comments, new Map([['spec/a.md', H1]]), 1);
    expect(stale.approval.status).toBe('pending');
  });
});
