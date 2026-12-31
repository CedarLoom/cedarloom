// A run's state from its events, the one way a run resumes: one pure transition per event, the same on a read and before a write.
import { rankOf, RISKS } from '@cedarloom/shared/ranks';
import {
  type ArtifactState,
  atPlace,
  dismissalReturns,
  type EscalationState,
  type GateState,
  type JournalEvent,
  type JournalProposalState,
  type QuestionState,
  type RunState,
  type ScoreState,
  type StepState,
  type VerdictState,
} from './journal-records.mts';
import { normalizeTaskKeys, validateJournalEvent, validateRunId } from './journal-schema.mts';

export function initialRunState(runId: string): RunState {
  validateRunId(runId);
  return {
    runId,
    status: 'open',
    lastSeq: 0,
    startedAt: null,
    endedAt: null,
    repo: null,
    issue: null,
    pr: null,
    prHead: null,
    branch: null,
    template: null,
    planHash: null,
    entry: null,
    risk: null,
    returned: null,
    taskKeys: [],
    tracker: null,
    key: false,
    queued: false,
    retry: false,
    batch: null,
    jobId: null,
    agent: null,
    model: null,
    effort: null,
    models: null,
    sessionProvider: null,
    trigger: null,
    dedupKey: null,
    triggerEvent: null,
    parentRunId: null,
    chainDepth: 0,
    chainOf: null,
    next: [],
    outcome: null,
    reason: null,
    steps: [],
    claim: { active: false, state: null, holder: null, generation: 0, acquiredAt: null, releasedAt: null, taskKeys: [], stage: null },
    artifacts: [],
    verdicts: [],
    gates: {},
    questions: {},
    proposals: {},
    scores: [],
    escalations: [],
  };
}

// Single pure transition function enforced identically by both reduceRun() and appendEventLocked().
export function applyEvent(state: RunState, event: JournalEvent): RunState {
  if (event.seq !== state.lastSeq + 1) {
    throw new Error(`non-monotonic seq: expected ${state.lastSeq + 1}, got ${event.seq}`);
  }
  if (state.status === 'ended') {
    throw new Error(`run ${state.runId}: already ended; cannot apply ${event.event}`);
  }
  if (event.event === 'run.started') {
    if (state.lastSeq !== 0 || state.startedAt !== null) {
      throw new Error(`run ${state.runId}: run.started must be the first and only start event`);
    }
    const taskKeys = event.taskKeys ? normalizeTaskKeys(event.taskKeys, 'run.started.taskKeys') : [];
    return {
      ...state,
      lastSeq: event.seq,
      startedAt: event.at,
      repo: event.repo,
      issue: event.issue ?? null,
      pr: event.pr ?? null,
      branch: event.branch ?? null,
      template: event.template,
      planHash: event.planHash ?? null,
      entry: event.entry ?? null,
      risk: event.risk,
      taskKeys,
      tracker: event.tracker ?? null,
      key: event.key === true,
      queued: event.queued === true,
      retry: event.retry === true,
      batch: event.batch ?? null,
      jobId: event.jobId ?? null,
      agent: event.agent ?? null,
      model: event.model ?? null,
      effort: event.effort ?? null,
      models: event.models ?? null,
      sessionProvider: event.sessionProvider ?? null,
      trigger: event.trigger ?? null,
      dedupKey: event.dedupKey ?? null,
      triggerEvent: event.triggerEvent ?? null,
      parentRunId: event.parentRunId ?? null,
      chainDepth: event.chainDepth ?? 0,
      chainOf: event.chainOf ?? null,
      next: event.next ?? [],
    };
  }
  if (state.startedAt === null) {
    throw new Error(`run ${state.runId}: ${event.event} requires run.started first`);
  }

  switch (event.event) {
    case 'step.started': {
      const nextStep: StepState = {
        step: event.step,
        kind: event.kind,
        ...(event.round !== undefined ? { round: event.round } : {}),
        status: 'running',
        startedAt: event.at,
        endedAt: null,
        ...(event.agent !== undefined ? { agent: event.agent } : {}),
        ...(event.model !== undefined ? { model: event.model } : {}),
        ...(event.effort !== undefined ? { effort: event.effort } : {}),
        ...(event.skill !== undefined ? { skill: event.skill } : {}),
        ...(event.branchPath !== undefined ? { branchPath: [...event.branchPath] } : {}),
        ...(event.target !== undefined ? { target: event.target } : {}),
      };
      return { ...state, lastSeq: event.seq, steps: [...state.steps, nextStep] };
    }
    case 'step.ended': {
      let idx = -1;
      for (let i = state.steps.length - 1; i >= 0; i--) {
        const s = state.steps[i];
        if (s && s.step === event.step && s.status === 'running' && atPlace(s, event)) {
          idx = i;
          break;
        }
      }
      if (idx === -1) throw new Error(`run ${state.runId}: step.ended for ${event.step} with no running step`);
      const prev = state.steps[idx]!;
      const updated: StepState = {
        ...prev,
        status: event.outcome,
        endedAt: event.at,
        ...(event.reason !== undefined ? { reason: event.reason } : {}),
        ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
        ...(event.transition !== undefined ? { transition: event.transition } : {}),
        ...(event.selectedIndex !== undefined ? { selectedIndex: event.selectedIndex } : {}),
        ...(event.failure !== undefined ? { failure: event.failure } : {}),
        ...(event.textRefused !== undefined ? { textRefused: event.textRefused } : {}),
        ...(event.summary !== undefined ? { summary: event.summary } : {}),
        ...(event.filed !== undefined ? { filed: event.filed } : {}),
      };
      const steps = [...state.steps.slice(0, idx), updated, ...state.steps.slice(idx + 1)];
      return { ...state, lastSeq: event.seq, steps };
    }
    case 'claim.acquired': {
      if (state.claim.active) throw new Error(`run ${state.runId}: claim already active at generation ${state.claim.generation}`);
      if (event.generation !== state.claim.generation + 1) {
        throw new Error(`run ${state.runId}: claim generation must be ${state.claim.generation + 1}, got ${event.generation}`);
      }
      const claimKeys = event.taskKeys ? normalizeTaskKeys(event.taskKeys, 'claim.acquired.taskKeys') : [];
      const mergedTaskKeys = [...new Set([...state.taskKeys, ...claimKeys])];
      return {
        ...state,
        lastSeq: event.seq,
        taskKeys: mergedTaskKeys,
        claim: {
          active: true,
          state: 'taking',
          holder: event.holder,
          generation: event.generation,
          acquiredAt: event.at,
          releasedAt: null,
          taskKeys: claimKeys,
          stage: null,
        },
      };
    }
    case 'claim.taken': {
      if (!state.claim.active || state.claim.state !== 'taking') throw new Error(`run ${state.runId}: no claim taking to record taken`);
      if (event.generation !== state.claim.generation) {
        throw new Error(`run ${state.runId}: stale claim taken generation ${event.generation}, current is ${state.claim.generation}`);
      }
      return { ...state, lastSeq: event.seq, claim: { ...state.claim, state: 'taken' } };
    }
    case 'claim.released': {
      if (!state.claim.active) throw new Error(`run ${state.runId}: no active claim to release`);
      if (event.generation !== state.claim.generation) {
        throw new Error(`run ${state.runId}: stale claim release generation ${event.generation}, current is ${state.claim.generation}`);
      }
      return {
        ...state,
        lastSeq: event.seq,
        claim: {
          ...state.claim,
          active: false,
          releasedAt: event.at,
          stage: event.stage ?? null,
        },
      };
    }
    case 'artifact.recorded': {
      const artifact: ArtifactState = {
        id: event.id,
        name: event.name,
        kind: event.kind,
        sha256: event.sha256,
        bytes: event.bytes,
        path: event.path,
        recordedAt: event.at,
        ...(event.step !== undefined ? { step: event.step } : {}),
      };
      return { ...state, lastSeq: event.seq, artifacts: [...state.artifacts, artifact] };
    }
    case 'verdict.recorded': {
      const verdict: VerdictState = {
        step: event.step,
        ...(event.branchPath !== undefined ? { branchPath: [...event.branchPath] } : {}),
        reviewer: event.reviewer,
        verdict: event.verdict,
        ...(event.reason ? { reason: event.reason } : {}),
        treeSha: event.treeSha,
        baseSha: event.baseSha,
        ...(event.headSha !== undefined ? { headSha: event.headSha } : {}),
        ruleHash: event.ruleHash,
        recordedAt: event.at,
        ...(event.vendor !== undefined ? { vendor: event.vendor } : {}),
        ...(event.findings !== undefined ? { findings: { ...event.findings } } : {}),
        ...(event.raised !== undefined ? { raised: { ...event.raised } } : {}),
        ...(event.items !== undefined ? { items: event.items.map((f) => ({ ...f })) } : {}),
        ...(event.cut !== undefined ? { cut: event.cut } : {}),
        ...(event.surface !== undefined ? { surface: [...event.surface] } : {}),
        ...(event.artifactId !== undefined ? { artifactId: event.artifactId } : {}),
        ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
      };
      return { ...state, lastSeq: event.seq, verdicts: [...state.verdicts, verdict] };
    }
    case 'gate.opened': {
      if (Object.hasOwn(state.gates, event.gateId)) {
        throw new Error(`run ${state.runId}: gate ${event.gateId} already exists`);
      }
      const gate: GateState = {
        gateId: event.gateId,
        kind: event.kind,
        status: 'open',
        headSha: event.headSha,
        openedAt: event.at,
        resolvedAt: null,
        ...(event.summary !== undefined ? { summary: event.summary } : {}),
        ...(event.step !== undefined ? { step: event.step } : {}),
      };
      return { ...state, lastSeq: event.seq, gates: { ...state.gates, [event.gateId]: gate } };
    }
    case 'gate.resolved': {
      const existing = Object.hasOwn(state.gates, event.gateId) ? state.gates[event.gateId] : undefined;
      if (!existing) throw new Error(`run ${state.runId}: gate ${event.gateId} not found`);
      if (existing.status !== 'open') throw new Error(`run ${state.runId}: gate ${event.gateId} is already resolved`);
      if (!event.authenticated) throw new Error(`run ${state.runId}: gate ${event.gateId} requires authenticated owner`);
      if (event.headSha !== existing.headSha) {
        throw new Error(`run ${state.runId}: gate ${event.gateId} headSha mismatch (${event.headSha} !== ${existing.headSha})`);
      }
      const resolved: GateState = {
        ...existing,
        status: 'resolved',
        resolvedAt: event.at,
        decision: event.decision,
        actor: event.actor,
        authenticated: true,
        ...(event.reason !== undefined ? { reason: event.reason } : {}),
      };
      return { ...state, lastSeq: event.seq, gates: { ...state.gates, [event.gateId]: resolved } };
    }
    case 'question.asked': {
      if (Object.hasOwn(state.questions, event.questionId)) {
        throw new Error(`run ${state.runId}: question ${event.questionId} already exists`);
      }
      const q: QuestionState = {
        questionId: event.questionId,
        prompt: event.prompt,
        status: 'open',
        askedAt: event.at,
        answeredAt: null,
        ...(event.options !== undefined ? { options: [...event.options] } : {}),
        ...(event.step !== undefined ? { step: event.step } : {}),
      };
      return { ...state, lastSeq: event.seq, questions: { ...state.questions, [event.questionId]: q } };
    }
    case 'question.answered': {
      const existing = Object.hasOwn(state.questions, event.questionId) ? state.questions[event.questionId] : undefined;
      if (!existing) throw new Error(`run ${state.runId}: question ${event.questionId} not found`);
      if (existing.status !== 'open') throw new Error(`run ${state.runId}: question ${event.questionId} is already answered`);
      const answered: QuestionState = {
        ...existing,
        status: 'answered',
        answeredAt: event.at,
        answer: event.answer,
        ...(event.actor !== undefined ? { actor: event.actor } : {}),
        ...(event.text !== undefined ? { text: event.text } : {}),
      };
      return { ...state, lastSeq: event.seq, questions: { ...state.questions, [event.questionId]: answered } };
    }
    case 'proposal.created': {
      // A known fingerprint opens again only as a recurrence of its proposal dismissed as fixed or wrong.
      const before = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : undefined;
      if (before && !(before.status === 'dismissed' && dismissalReturns(before.dismissType) && event.recurrenceOf === before.id)) {
        return { ...state, lastSeq: event.seq };
      }
      const proposal: JournalProposalState = {
        id: event.id,
        fingerprint: event.fingerprint,
        origin: event.origin,
        repo: event.repo,
        key: event.key,
        ...(event.issues !== undefined ? { issues: [...event.issues] } : {}),
        title: event.title,
        why: event.why,
        impact: event.impact,
        evidence: event.evidence,
        removal: event.removal,
        body: event.body,
        ...(event.recurrenceOf !== undefined ? { recurrenceOf: event.recurrenceOf } : {}),
        status: 'open',
        createdAt: event.at,
        updatedAt: event.at,
      };
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: proposal } };
    }
    case 'proposal.filed': {
      const existing = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : undefined;
      const filed: JournalProposalState = existing
        ? { ...existing, status: 'filed', filedAt: event.at, updatedAt: event.at, issue: event.issue, url: event.url }
        : { id: event.id, fingerprint: event.fingerprint, repo: event.repo, status: 'filed', createdAt: event.at, updatedAt: event.at, filedAt: event.at, issue: event.issue, url: event.url };
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: filed } };
    }
    case 'proposal.dismissed': {
      const existing = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : undefined;
      const dismissed: JournalProposalState = existing
        ? {
            ...existing,
            status: 'dismissed',
            dismissedAt: event.at,
            updatedAt: event.at,
            dismissType: event.type ?? 'wontfix',
            ...(event.reason !== undefined ? { dismissReason: event.reason } : {}),
          }
        : {
            id: event.id,
            fingerprint: event.fingerprint,
            status: 'dismissed',
            createdAt: event.at,
            updatedAt: event.at,
            dismissedAt: event.at,
            ...(event.type !== undefined ? { dismissType: event.type } : {}),
            ...(event.reason !== undefined ? { dismissReason: event.reason } : {}),
          };
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: dismissed } };
    }
    case 'proposal.undismissed': {
      const existing = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : undefined;
      if (!existing || existing.status !== 'dismissed') {
        return { ...state, lastSeq: event.seq };
      }
      const reopened: JournalProposalState = { ...existing, status: 'open', updatedAt: event.at };
      delete reopened.dismissedAt;
      delete reopened.dismissType;
      delete reopened.dismissReason;
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: reopened } };
    }
    case 'proposal.linked': {
      const existing = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : undefined;
      const linked: JournalProposalState = existing
        ? {
            ...existing,
            issue: event.issue,
            updatedAt: event.at,
            ...(event.url !== undefined ? { url: event.url } : {}),
          }
        : {
            id: event.id,
            fingerprint: event.fingerprint,
            repo: event.repo,
            status: 'open',
            createdAt: event.at,
            updatedAt: event.at,
            issue: event.issue,
            ...(event.url !== undefined ? { url: event.url } : {}),
          };
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: linked } };
    }
    case 'score.recorded': {
      const score: ScoreState = {
        at: event.at,
        scorer: event.scorer,
        label: event.label,
        score: event.score,
        passed: event.passed,
        reason: event.reason,
        repo: event.repo,
        issue: event.issue,
        pr: event.pr,
        job: event.job,
        sessions: [...event.sessions],
        judge: { ...event.judge },
        tokens: event.tokens ? { ...event.tokens } : null,
      };
      return { ...state, lastSeq: event.seq, scores: [...state.scores, score] };
    }
    case 'run.classified': {
      if (state.risk !== null) throw new Error(`run ${state.runId}: its class is ${state.risk} already, which only an escalation changes`);
      return { ...state, lastSeq: event.seq, risk: event.risk };
    }
    case 'run.returned':
      return { ...state, lastSeq: event.seq, returned: event.reason };
    case 'run.escalated': {
      if (event.fromRisk !== state.risk) {
        throw new Error(`run ${state.runId}: escalation fromRisk ${event.fromRisk} does not match current risk ${String(state.risk)}`);
      }
      if (rankOf(event.toRisk, RISKS) < rankOf(event.fromRisk, RISKS) || (event.toRisk === event.fromRisk && (event.template === undefined || event.template === state.template))) {
        throw new Error(`run ${state.runId}: escalation cannot downgrade ${event.fromRisk} -> ${event.toRisk}, or keep both its risk and its template`);
      }
      const esc: EscalationState = {
        fromRisk: event.fromRisk,
        toRisk: event.toRisk,
        reason: event.reason,
        at: event.at,
        ...(event.changedPaths !== undefined ? { changedPaths: [...event.changedPaths] } : {}),
        ...(event.template !== undefined ? { template: event.template } : {}),
        ...(event.planHash !== undefined ? { planHash: event.planHash } : {}),
      };
      return {
        ...state,
        lastSeq: event.seq,
        risk: event.toRisk,
        template: event.template ?? state.template,
        planHash: event.planHash ?? state.planHash,
        escalations: [...state.escalations, esc],
      };
    }
    case 'pr.pushed': {
      if (state.pr !== null && state.pr !== event.pr) throw new Error(`run ${state.runId}: pull request ${event.pr} is not the run's, ${state.pr}`);
      return { ...state, lastSeq: event.seq, pr: event.pr, prHead: event.headSha };
    }
    // A review loop's posts and answers stay in the events, which the loop reads them from (packages/watcher/src/runs/review-loop.mts).
    case 'review.posted':
    case 'finding.answered':
      return { ...state, lastSeq: event.seq };
    case 'run.ended': {
      return {
        ...state,
        lastSeq: event.seq,
        status: 'ended',
        endedAt: event.at,
        outcome: event.outcome,
        reason: event.reason ?? null,
      };
    }
  }
}

export function reduceRun(runId: string, events: readonly JournalEvent[]): RunState {
  let state = initialRunState(runId);
  for (const event of events) {
    validateJournalEvent(event);
    state = applyEvent(state, event);
  }
  return state;
}

// Returns the normalized task keys governed by a run's active claim, falling back to run.taskKeys when claim.taskKeys is empty.
export function effectiveClaimKeys(run: Pick<RunState, 'claim' | 'taskKeys'>): string[] {
  return run.claim.taskKeys.length > 0 ? run.claim.taskKeys : run.taskKeys;
}

// The claim generation of a task, by any of its keys: the sum of the claim generations of the runs whose claims cover one, released
// ones too, so each new claim of the task, in its own run or another, raises it.
export function taskGeneration(runs: readonly Pick<RunState, 'claim' | 'taskKeys'>[], keys: readonly string[]): number {
  return runs.filter((r) => effectiveClaimKeys(r).some((k) => keys.includes(k))).reduce((n, r) => n + r.claim.generation, 0);
}
