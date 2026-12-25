import { useState, useCallback } from 'react';

export type SupportedLang = 'ko-KR' | 'en-US' | 'ja-JP' | 'zh-CN';

export interface ScriptSegment {
  id: number;
  text: string;
  breakAfter?: boolean;
  paragraphGap?: boolean;
}

const EN_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'else', 'when',
  'at', 'by', 'for', 'with', 'about', 'against', 'between', 'into',
  'through', 'during', 'before', 'after', 'above', 'below', 'to', 'from',
  'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under', 'again',
  'further', 'once', 'here', 'there', 'where', 'why', 'how', 'all', 'any',
  'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no',
  'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very',
  'can', 'will', 'just', 'should', 'now', 'is', 'am', 'are', 'was', 'were',
  'be', 'been', 'being', 'have', 'has', 'had', 'having', 'do', 'does', 'did',
  'doing', 'of', 'it', 'its', 'this', 'that', 'these', 'those', 'i', 'me',
  'my', 'we', 'our', 'you', 'your', 'he', 'him', 'his', 'she', 'her', 'they',
  'them', 'their', 'what', 'which', 'who', 'whom', 'as', 'until', 'while'
]);

export function detectScriptLanguage(segments: { text: string }[]): SupportedLang {
  const sample = segments.slice(0, 15).map((s) => s.text).join(' ');
  const koCount = (sample.match(/[가-힣]/g) || []).length;
  const jaCount = (sample.match(/[\u3040-\u30ff]/g) || []).length;
  const zhCount = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
  const enCount = (sample.match(/[a-zA-Z]/g) || []).length;

  if (jaCount > 2 && jaCount >= koCount) return 'ja-JP';
  if (zhCount > 4 && koCount === 0 && jaCount === 0) return 'zh-CN';
  if (enCount > koCount * 2) return 'en-US';
  return 'ko-KR';
}

function stripUnspokenParentheticals(text: string): string {
  const stripped = text
    .replace(/\([^)]*\)/g, ' ')
    .replace(/（[^）]*）/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return stripped.length >= 2 ? stripped : text;
}

const extractCjkSyllables = (str: string) =>
  str.replace(/[^가-힣\u3040-\u30ff\u4e00-\u9fff0-9]/g, '').toLowerCase();

const tokenizeEnglish = (str: string): string[] =>
  str
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);

const CHOSEONG_CODES = [
  'g', 'g', 'n', 'd', 'd', 'r', 'm', 'b', 'b', 's', 's', '', 'j', 'j', 'ch', 'k', 't', 'p', 'h'
];

function getKoreanChoseongSequence(koStr: string): string {
  let seq = '';
  for (let i = 0; i < koStr.length; i++) {
    const code = koStr.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const choIdx = Math.floor((code - 0xac00) / 588);
      seq += CHOSEONG_CODES[choIdx];
    }
  }
  return seq;
}

function englishWordToChoseong(enWord: string): string {
  const w = enWord.toLowerCase();
  if (EN_STOPWORDS.has(w) || w.length < 2) return '';

  if (w.startsWith('thank')) return 'dk';
  if (w.startsWith('welcome')) return 'km';
  if (w.startsWith('listen')) return 'rsn';
  if (w.startsWith('present')) return 'prjts';
  if (w.startsWith('hello')) return 'hr';
  if (w.startsWith('today')) return 'td';
  if (w.startsWith('hurt')) return 'ht';
  if (w.startsWith('frequent')) return 'prkt';
  if (w.startsWith('bring')) return 'br';
  if (w.startsWith('pain')) return 'pn';
  if (w.startsWith('forward')) return 'pwd';
  if (w.startsWith('build')) return 'brd';
  if (w.startsWith('run')) return 'rn';

  return w
    .replace(/tion|sion/g, 's')
    .replace(/th/g, 's')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'ch')
    .replace(/ph/g, 'p')
    .replace(/ck/g, 'k')
    .replace(/[aeiouwy]/g, '')
    .replace(/l/g, 'r')
    .replace(/v|f/g, 'b')
    .replace(/z/g, 's')
    .replace(/c|q/g, 'k')
    .replace(/(.)\1+/g, '$1')
    .slice(0, 3);
}

/**
 * 순서 일치(LCS) + 연속 일치 길이(maxRun) + 구간 밀도 동시 계산
 * - 띄엄띄엄 우연히 맞는 것보다, 말한 순서대로 연속해서 딱딱 맞아떨어지는 경우(maxRun)에 압도적 고득점 부여
 */
function computeSequenceMetrics<T>(a: T[], b: T[]): {
  lcs: number;
  maxRun: number;
  firstIdx: number;
  lastIdx: number;
} {
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) return { lcs: 0, maxRun: 0, firstIdx: -1, lastIdx: -1 };

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  const runDp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  let maxRun = 0;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
        runDp[i][j] = runDp[i - 1][j - 1] + 1;
        if (runDp[i][j] > maxRun) maxRun = runDp[i][j];
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
        runDp[i][j] = 0;
      }
    }
  }

  let i = m;
  let j = n;
  let firstIdx = -1;
  let lastIdx = -1;

  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1]) {
      if (lastIdx === -1) lastIdx = j - 1;
      firstIdx = j - 1;
      i--;
      j--;
    } else if (dp[i - 1][j] >= dp[i][j - 1]) {
      i--;
    } else {
      j--;
    }
  }

  return { lcs: dp[m][n], maxRun, firstIdx, lastIdx };
}

interface MatchRatioResult {
  ratio: number;          // 기본 일치율 (0.0 ~ 1.0)
  sequenceScore: number;  // 연속 순서 일치 가중 점수 (연속성이 높을수록 1.0 이상으로 상승하여 우선순위 확보)
  progress: number;       // 문장 내 진행률
  reachedEnd: boolean;    // 문장 끝부분 도달 여부
}

function evaluateCjkMatch(fifoSlice: string, targetText: string): MatchRatioResult {
  const sCjk = extractCjkSyllables(fifoSlice);
  const tCjk = extractCjkSyllables(targetText);

  if (sCjk.length < 3 || tCjk.length < 2) {
    return { ratio: 0, sequenceScore: 0, progress: 0, reachedEnd: false };
  }

  const tailKey = tCjk.slice(-Math.min(5, tCjk.length));
  const reachedEnd = tailKey.length >= 3 && sCjk.includes(tailKey);

  // 연속 부분 문자열 직접 일치: 100% 순서 일치가 확인된 경우 최고 우선순위 점수 부여
  const directInTarget = tCjk.indexOf(sCjk);
  if (directInTarget !== -1) {
    const prog = Math.min(1, (directInTarget + sCjk.length) / tCjk.length);
    return {
      ratio: 1.0,
      sequenceScore: 1.25 + sCjk.length * 0.02,
      progress: prog,
      reachedEnd: reachedEnd || prog >= 0.90,
    };
  }
  if (sCjk.includes(tCjk) && tCjk.length >= 3) {
    return { ratio: 1.0, sequenceScore: 1.3, progress: 1.0, reachedEnd: true };
  }

  const sArr = sCjk.split('');
  const tArr = tCjk.split('');
  const { lcs, maxRun, firstIdx, lastIdx } = computeSequenceMetrics(sArr, tArr);

  if (lcs < 3) return { ratio: 0, sequenceScore: 0, progress: 0, reachedEnd: false };

  const span = lastIdx !== -1 && firstIdx !== -1 ? lastIdx - firstIdx + 1 : tArr.length;
  const rawRatio = lcs / Math.min(sArr.length, tArr.length);
  const density = lcs / Math.max(span, 1);
  // 연속 순서 일치 비율(maxRun / sArr.length)을 핵심 지표로 반영
  const continuity = maxRun / Math.max(sArr.length, 1);

  const ratio = rawRatio * 0.5 + continuity * 0.3 + density * 0.2;
  const sequenceScore = ratio + continuity * 0.35;
  const progress = lastIdx !== -1 ? Math.min(1, (lastIdx + 1) / tArr.length) : Math.min(1, lcs / tArr.length);

  return {
    ratio,
    sequenceScore,
    progress,
    reachedEnd: reachedEnd || (ratio >= 0.80 && progress >= 0.90),
  };
}

function evaluateEnglishHybridMatch(fifoSlice: string, targetText: string): MatchRatioResult {
  const tWords = tokenizeEnglish(targetText);
  if (tWords.length === 0) return { ratio: 0, sequenceScore: 0, progress: 0, reachedEnd: false };

  let bestRatio = 0;
  let bestSeqScore = 0;
  let bestProgress = 0;
  let reachedEnd = false;

  // A. 영문 단어 직접 순서 일치 비교
  const sEnWords = tokenizeEnglish(fifoSlice);
  if (sEnWords.length >= 2) {
    if (tWords.length >= 2) {
      const lastTwo = tWords.slice(-2).join(' ');
      if (sEnWords.join(' ').includes(lastTwo)) reachedEnd = true;
    }

    const { lcs: lcsWords, maxRun, firstIdx, lastIdx } = computeSequenceMetrics(sEnWords, tWords);
    if (lcsWords >= 2) {
      const span = lastIdx !== -1 && firstIdx !== -1 ? lastIdx - firstIdx + 1 : tWords.length;
      const rawRatio = lcsWords / Math.min(sEnWords.length, tWords.length);
      const density = lcsWords / Math.max(span, 1);
      const continuity = maxRun / Math.max(sEnWords.length, 1);

      const wordRatio = rawRatio * 0.5 + continuity * 0.3 + density * 0.2;
      const seqScore = wordRatio + continuity * 0.35;
      const progress = lastIdx !== -1 ? Math.min(1, (lastIdx + 1) / tWords.length) : Math.min(1, lcsWords / tWords.length);

      if (seqScore > bestSeqScore) {
        bestRatio = wordRatio;
        bestSeqScore = seqScore;
        bestProgress = progress;
      }
      if (wordRatio >= 0.80 && progress >= 0.90) reachedEnd = true;
    }
  }

  // B. 한글 발음 초성 시퀀스 비교: 최소 6자음 이상 연속/순서 일치 시에만 허용
  const sCjk = extractCjkSyllables(fifoSlice);
  const spokenChoArr = getKoreanChoseongSequence(sCjk).split('');
  const targetChoStr = tWords
    .map((w) => englishWordToChoseong(w))
    .filter((c) => c.length > 0)
    .join('');
  const targetChoArr = targetChoStr.split('');

  if (spokenChoArr.length >= 6 && targetChoArr.length >= 6) {
    const tailCho = targetChoStr.slice(-Math.min(5, targetChoStr.length));
    if (tailCho.length >= 5 && spokenChoArr.join('').slice(-8).includes(tailCho)) {
      reachedEnd = true;
    }

    const { lcs: lcsCho, maxRun, firstIdx, lastIdx } = computeSequenceMetrics(spokenChoArr, targetChoArr);
    // 영어 초성 매칭은 최소 6자음 이상 일치할 때만 허용
    if (lcsCho >= 6) {
      const span = lastIdx !== -1 && firstIdx !== -1 ? lastIdx - firstIdx + 1 : targetChoArr.length;
      const rawRatio = lcsCho / Math.min(spokenChoArr.length, targetChoArr.length);
      const density = lcsCho / Math.max(span, 1);
      const continuity = maxRun / Math.max(spokenChoArr.length, 1);

      const choRatio = rawRatio * 0.5 + continuity * 0.25 + density * 0.25;
      const seqScore = choRatio + continuity * 0.2;
      const progress = lastIdx !== -1 ? Math.min(1, (lastIdx + 1) / targetChoArr.length) : Math.min(1, lcsCho / targetChoArr.length);

      if (seqScore > bestSeqScore) {
        bestRatio = choRatio;
        bestSeqScore = seqScore;
        bestProgress = progress;
      }
      if (choRatio >= 0.80 && progress >= 0.90) reachedEnd = true;
    }
  }

  return { ratio: bestRatio, sequenceScore: bestSeqScore, progress: bestProgress, reachedEnd };
}

export function useScriptMatcher(segments: ScriptSegment[], _lang: SupportedLang) {
  const [activeId, setActiveId] = useState<number>(0);
  const [subProgress, setSubProgress] = useState<number>(0);
  const [status, setStatus] = useState<'listening' | 'paused_offscript'>('listening');

  const matchSpokenText = useCallback(
    (
      fifoSliceText: string,
      visibleStart?: number,
      visibleEnd?: number,
      isManualMode?: boolean,
      onRelocated?: () => void
    ) => {
      if (!segments.length || !fifoSliceText.trim()) return;

      const safeVisStart = Math.max(0, visibleStart ?? activeId);
      const safeVisEnd = Math.min(
        segments.length - 1,
        visibleEnd ?? Math.min(activeId + 6, segments.length - 1)
      );

      const evaluateSegment = (rawSegText: string): MatchRatioResult => {
        const spokenTarget = stripUnspokenParentheticals(rawSegText);

        const koSyllables = extractCjkSyllables(spokenTarget);
        const enWords = tokenizeEnglish(spokenTarget);

        const hasKo = koSyllables.length > 0;
        const hasEn = enWords.length > 0;

        if (hasKo && !hasEn) {
          return evaluateCjkMatch(fifoSliceText, spokenTarget);
        }
        if (!hasKo && hasEn) {
          return evaluateEnglishHybridMatch(fifoSliceText, spokenTarget);
        }

        const cjkRes = evaluateCjkMatch(fifoSliceText, spokenTarget);
        const enRes = evaluateEnglishHybridMatch(fifoSliceText, spokenTarget);

        const endsWithEnglish = /[a-zA-Z]{2,}[^가-힣a-zA-Z]*$/.test(spokenTarget);
        const reachedEnd = endsWithEnglish ? enRes.reachedEnd : cjkRes.reachedEnd;

        const best = cjkRes.sequenceScore >= enRes.sequenceScore ? cjkRes : enRes;
        const progress = endsWithEnglish
          ? Math.max(cjkRes.progress * 0.4, enRes.progress)
          : Math.max(enRes.progress * 0.4, cjkRes.progress);

        return { ratio: best.ratio, sequenceScore: best.sequenceScore, progress, reachedEnd };
      };

      // 1. 현재 문장(activeId) 평가
      const currentRes = evaluateSegment(segments[activeId].text);
      if (currentRes.ratio >= 0.40) {
        setSubProgress((prev) => Math.max(prev, currentRes.progress));
      }

      // 2. 자동 추적 모드일 때: 연속 단어/음절 순서 일치 및 가까운 거리 우선순위 엄격 적용
      if (!isManualMode) {
        // 2-A. 현재 문장 끝부분까지 다 읽었으면 바로 다음 1줄(activeId + 1)로 전진
        if (currentRes.reachedEnd && currentRes.ratio >= 0.78 && activeId + 1 < segments.length) {
          setActiveId(activeId + 1);
          setSubProgress(0);
          setStatus('listening');
          return;
        }

        // 2-B. 바로 다음 줄(activeId + 1)에서 단어 순서가 80% 이상 일치하면 바로 전진
        if (activeId + 1 <= safeVisEnd) {
          const nextRes = evaluateSegment(segments[activeId + 1].text);
          if (nextRes.ratio >= 0.80 && nextRes.sequenceScore >= currentRes.sequenceScore) {
            setActiveId(activeId + 1);
            setSubProgress(nextRes.progress);
            setStatus('listening');
            return;
          }
        }

        // 2-C. 현재 문장(activeId)에서 단어 순서가 일치하며 읽히고 있다면(ratio >= 0.45)
        // 뒤쪽 문장으로의 건너뛰기 탐색을 완전히 잠가서 멀리 튀는 현상을 원천 차단
        if (currentRes.ratio >= 0.45) {
          setStatus('listening');
          return;
        }
      }

      // 3. 건너뛰기 탐색: 현재 문장이 맞지 않거나 수동 스크롤일 때만 화면 내 후보 탐색
      // 가까운 문장일수록 우선순위를 높이고, 80% 이상 + 연속 순서 일치 점수가 가장 높은 문장 선택
      const searchStart = isManualMode ? safeVisStart : activeId + 2;
      const searchEnd = safeVisEnd;

      let bestId = -1;
      let bestWeightedScore = 0;
      let bestProgress = 0;

      for (let i = searchStart; i <= searchEnd; i++) {
        if (i === activeId) continue;
        const res = evaluateSegment(segments[i].text);
        if (res.ratio >= 0.80) {
          // 거리가 멀어질수록 미세 감쇠를 적용해 가까운 순서 일치 문장이 항상 우선 선택되도록 보장
          const distancePenalty = Math.max(0, i - activeId) * 0.02;
          const weightedScore = res.sequenceScore - distancePenalty;
          if (weightedScore > bestWeightedScore) {
            bestWeightedScore = weightedScore;
            bestId = i;
            bestProgress = res.progress;
          }
        }
      }

      if (bestId !== -1) {
        setActiveId(bestId);
        setSubProgress(bestProgress);
        setStatus('listening');
        if (isManualMode) onRelocated?.();
        return;
      }

      if (currentRes.ratio >= 0.40) {
        setStatus('listening');
        return;
      }

      setStatus('paused_offscript');
    },
    [activeId, segments]
  );

  const jumpToSegment = useCallback((id: number) => {
    setActiveId(id);
    setSubProgress(0);
  }, []);

  return { activeId, subProgress, jumpToSegment, status, matchSpokenText };
}
