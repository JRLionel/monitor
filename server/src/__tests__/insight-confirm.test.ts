import { describe, expect, it } from 'vitest';
import {
  EVENT_CONFIRM_MIN_CONFIDENCE,
  hasDistinctiveSharedToken,
  shouldAcceptSameDecision,
} from '../services/insight/heuristics.js';

describe('AI 同题复核的置信度与证据守门', () => {
  const amazonA = 'Amazon releases its first open-weight model, Ergo, to protect enterprise data';
  const amazonB = 'Amazon pitches open-weight model Ergo against China’s top AI, but restricts commercial use';
  const googlePolicy = 'Google backtracks on controversial AI training policy';
  const googleTraffic = 'Google is finally showing website owners how much traffic AI-powered search sends';
  const valveA = "February's Steam Next Fest is canceled as Valve is swamped by AI slop";
  const valveB = 'Valve cancels Steam Next Fest amid a deluge of AI slop';

  it('共享有辨识度专名（ergo / steam）→ 有证据', () => {
    expect(hasDistinctiveSharedToken(amazonA, amazonB, null, null)).toBe(true);
    expect(hasDistinctiveSharedToken(valveA, valveB, null, null)).toBe(true);
  });

  it('仅共享公司名 + 泛化缩写（Google + AI）→ 无证据（回归：曾误合并）', () => {
    expect(hasDistinctiveSharedToken(googlePolicy, googleTraffic, null, null)).toBe(false);
  });

  it('版本号算有辨识度证据', () => {
    expect(hasDistinctiveSharedToken('OpenAI releases GPT-5.5', 'OpenAI 发布 GPT-5.5', null, null)).toBe(true);
  });

  it('高置信度（≥0.85）即使无词法证据也接受', () => {
    expect(shouldAcceptSameDecision(EVENT_CONFIRM_MIN_CONFIDENCE, false)).toBe(true);
    expect(shouldAcceptSameDecision(0.9, false)).toBe(true);
  });

  it('低置信度且无证据 → 拒绝（实际的误合并场景：confidence=0.8、仅共享 Google/AI）', () => {
    expect(shouldAcceptSameDecision(0.8, false)).toBe(false);
  });

  it('低置信度但有证据 → 接受', () => {
    expect(shouldAcceptSameDecision(0.8, true)).toBe(true);
    expect(shouldAcceptSameDecision(0.6, true)).toBe(true);
  });

  it('置信度非法时按证据判定', () => {
    expect(shouldAcceptSameDecision(Number.NaN, true)).toBe(true);
    expect(shouldAcceptSameDecision(Number.NaN, false)).toBe(false);
  });
});
